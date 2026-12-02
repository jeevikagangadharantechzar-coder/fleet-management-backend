import Trip from '../models/Trip.js';
import Vehicle from '../models/Vehicle.js';
import Driver from '../models/Driver.js';
import User from '../models/User.js';
import AppError from '../utils/AppError.js';
import { VEHICLE_STATUS, DRIVER_STATUS } from '../utils/constants.js';

const TERMINAL_STATUSES = ['Completed', 'Closed', 'Cancelled', 'Rejected']; // these trips no longer occupy a vehicle or driver
const RUNNING_STATUSES = ['In Progress', 'Paused']; // physically on the road

/*
 * Trips that block a vehicle/driver for the window [start, end):
 *  - not finished, and starting before the window ends, and
 *  - ending after the window starts – OR still running. A trip that runs past
 *    its expected end keeps its vehicle and driver until it is completed.
 */
function occupyingTrips(start, end) {
  return {
    status: { $nin: TERMINAL_STATUSES },
    scheduledStartTime: { $lt: end },
    $or: [{ expectedEndTime: { $gt: start } }, { status: { $in: RUNNING_STATUSES } }],
  };
}

function conflictMessage(label, trip) {
  if (RUNNING_STATUSES.includes(trip.status) && new Date(trip.expectedEndTime) <= new Date()) {
    return `${label} is still on trip ${trip.tripNumber} (${trip.status.toLowerCase()}, due back ${new Date(trip.expectedEndTime).toLocaleString()}). Complete that trip first.`;
  }
  return `${label} is already assigned to trip ${trip.tripNumber} between ${new Date(trip.scheduledStartTime).toLocaleString()} and ${new Date(trip.expectedEndTime).toLocaleString()}.`;
}

/**
 * Checks whether a vehicle is genuinely available for the scheduled time window.
 */
export async function validateVehicleAvailability(vehicleId, startTime, endTime, excludeTripId = null) {
  const vehicle = await Vehicle.findById(vehicleId);
  if (!vehicle) {
    throw new AppError('Vehicle not found.', 404);
  }

  if (!vehicle.isActive) {
    throw new AppError(`Vehicle ${vehicle.registrationNumber || vehicle.licensePlate} is deactivated.`, 400);
  }

  if (vehicle.status === VEHICLE_STATUS.UNDER_MAINTENANCE) {
    throw new AppError(`Vehicle ${vehicle.registrationNumber || vehicle.licensePlate} is currently under maintenance.`, 400);
  }

  if (vehicle.status === VEHICLE_STATUS.INACTIVE) {
    throw new AppError(`Vehicle ${vehicle.registrationNumber || vehicle.licensePlate} is inactive.`, 400);
  }

  // Service readiness: a vehicle past its next-service reading must be serviced first
  if (vehicle.nextServiceKm != null && vehicle.currentOdometer >= vehicle.nextServiceKm) {
    throw new AppError(
      `Vehicle ${vehicle.registrationNumber} is overdue for service (${vehicle.currentOdometer} km, service was due at ${vehicle.nextServiceKm} km).`,
      400
    );
  }

  // Validate document expiry if any
  const now = new Date();
  if (vehicle.documents && vehicle.documents.length > 0) {
    const expiredDoc = vehicle.documents.find(
      (doc) => (doc.expiryDate && new Date(doc.expiryDate) < now) || doc.isValid === false
    );
    if (expiredDoc) {
      throw new AppError(
        `Vehicle ${vehicle.registrationNumber || vehicle.licensePlate} has an invalid or expired document (${expiredDoc.documentType}).`,
        400
      );
    }
  }

  // Check actual overlapping trips in MongoDB
  const start = startTime ? new Date(startTime) : new Date();
  const end = endTime ? new Date(endTime) : new Date(start.getTime() + 4 * 3600 * 1000);

  const query = { vehicle: vehicleId, ...occupyingTrips(start, end) };

  if (excludeTripId) {
    query._id = { $ne: excludeTripId };
  }

  const conflictingTrip = await Trip.findOne(query).lean();
  if (conflictingTrip) {
    throw new AppError(conflictMessage(`Vehicle ${vehicle.registrationNumber || vehicle.licensePlate}`, conflictingTrip), 409);
  }

  return vehicle;
}

/**
 * Checks whether a driver is genuinely available for the scheduled time window.
 */
export async function validateDriverAvailability(driverId, startTime, endTime, excludeTripId = null) {
  const driver = await Driver.findById(driverId);
  if (!driver) {
    throw new AppError('Driver not found.', 404);
  }

  if (!driver.isActive) {
    throw new AppError(`Driver ${driver.fullName || 'Driver'} is deactivated.`, 400);
  }

  if (driver.status === DRIVER_STATUS.ON_LEAVE) {
    throw new AppError(`Driver ${driver.fullName || 'Driver'} is on leave.`, 400);
  }

  if (driver.status === DRIVER_STATUS.INACTIVE) {
    throw new AppError(`Driver ${driver.fullName || 'Driver'} is inactive.`, 400);
  }

  // The driver must be able to sign in to accept and drive the trip.
  const account = driver.user ? await User.findById(driver.user).select('isActive').lean() : null;
  if (!account) {
    throw new AppError(`Driver ${driver.fullName || 'Driver'} has no app account linked, so they could not accept the trip.`, 400);
  }
  if (!account.isActive) {
    throw new AppError(`Driver ${driver.fullName || 'Driver'}'s app account is deactivated.`, 400);
  }

  // Check driving licence validity
  const now = new Date();
  const expiry = driver.licenseExpiryDate || driver.licenseExpiry;
  if (expiry && new Date(expiry) < now) {
    throw new AppError(
      `Driver ${driver.fullName || 'Driver'} has an expired driving licence (expired on ${new Date(
        expiry
      ).toLocaleDateString()}). Assignment blocked.`,
      400
    );
  }

  // Check actual overlapping trips in MongoDB
  const start = startTime ? new Date(startTime) : new Date();
  const end = endTime ? new Date(endTime) : new Date(start.getTime() + 4 * 3600 * 1000);

  const query = { driver: driverId, ...occupyingTrips(start, end) };

  if (excludeTripId) {
    query._id = { $ne: excludeTripId };
  }

  const conflictingTrip = await Trip.findOne(query).lean();
  if (conflictingTrip) {
    throw new AppError(conflictMessage(`Driver ${driver.fullName || 'Driver'}`, conflictingTrip), 409);
  }

  return driver;
}

/**
 * Returns available vehicles for a given time window.
 */
export async function getAvailableVehicles(startTime, endTime, excludeTripId = null) {
  const start = startTime && !isNaN(new Date(startTime).getTime()) ? new Date(startTime) : new Date();
  const end = endTime && !isNaN(new Date(endTime).getTime()) ? new Date(endTime) : new Date(start.getTime() + 4 * 3600 * 1000);

  const query = { ...occupyingTrips(start, end), vehicle: { $ne: null } };

  if (excludeTripId && excludeTripId !== 'undefined' && excludeTripId !== 'null') {
    query._id = { $ne: excludeTripId };
  }

  const bookedVehicleIds = await Trip.find(query).distinct('vehicle');

  const now = new Date();
  return Vehicle.find({
    _id: { $nin: bookedVehicleIds },
    isActive: true,
    status: { $nin: [VEHICLE_STATUS.UNDER_MAINTENANCE, VEHICLE_STATUS.INACTIVE] },
    // every document still valid (a single expired document disqualifies the vehicle)
    documents: { $not: { $elemMatch: { $or: [{ expiryDate: { $lt: now } }, { isValid: false }] } } },
    // not overdue for service
    $expr: { $not: { $and: [{ $ne: [{ $ifNull: ['$nextServiceKm', null] }, null] }, { $gte: ['$currentOdometer', '$nextServiceKm'] }] } },
  })
    .select('-attachments')
    .lean();
}

/**
 * Returns available drivers for a given time window.
 */
export async function getAvailableDrivers(startTime, endTime, excludeTripId = null) {
  const start = startTime && !isNaN(new Date(startTime).getTime()) ? new Date(startTime) : new Date();
  const end = endTime && !isNaN(new Date(endTime).getTime()) ? new Date(endTime) : new Date(start.getTime() + 4 * 3600 * 1000);

  const query = { ...occupyingTrips(start, end), driver: { $ne: null } };

  if (excludeTripId && excludeTripId !== 'undefined' && excludeTripId !== 'null') {
    query._id = { $ne: excludeTripId };
  }

  const bookedDriverIds = await Trip.find(query).distinct('driver');

  const now = new Date();
  const drivers = await Driver.find({
    _id: { $nin: bookedDriverIds },
    isActive: true,
    status: { $nin: [DRIVER_STATUS.INACTIVE, DRIVER_STATUS.ON_LEAVE] },
    $or: [
      { licenseExpiryDate: { $gt: now } },
      { licenseExpiry: { $gt: now } },
      { licenseExpiryDate: { $exists: false } },
    ],
  })
    .select('-attachments')
    .populate('user', 'name email isActive')
    .lean();
  // Only drivers who can sign in to accept the trip (linked, active app account)
  return drivers.filter((d) => d.user && d.user.isActive);
}

export async function checkAvailability(vehicleId, driverId, startTime, endTime, excludeTripId = null) {
  let vehicle = null;
  let driver = null;
  if (vehicleId) {
    vehicle = await validateVehicleAvailability(vehicleId, startTime, endTime, excludeTripId);
  }
  if (driverId) {
    driver = await validateDriverAvailability(driverId, startTime, endTime, excludeTripId);
  }
  assertDriverQualified(vehicle, driver);
  return { available: true, vehicle, driver };
}

/**
 * Licence class check: a vehicle type can require a licence class (Settings →
 * Vehicle types). The driver must hold it.
 */
export function assertDriverQualified(vehicle, driver) {
  if (!vehicle || !driver || !vehicle.requiredLicenceClass) return;
  if (!(driver.licenseClass || []).includes(vehicle.requiredLicenceClass)) {
    throw new AppError(
      `Driver ${driver.fullName} does not hold a ${vehicle.requiredLicenceClass} licence required for ${vehicle.registrationNumber} (${vehicle.type}).`,
      400
    );
  }
}
