import Trip, { TRIP_APPROVAL_STATUS } from '../models/Trip.js';
import Vehicle from '../models/Vehicle.js';
import Driver from '../models/Driver.js';
import User from '../models/User.js';
import { getNextTripNumber } from '../models/TripCounter.js';
import AppError from '../utils/AppError.js';
import { lockKeys, withLocks } from '../utils/resourceLock.js';
import { checkServiceDue } from './alerts.service.js';
import { escapeRegex } from '../utils/pagination.js';
import { TRIP_STATUS, VEHICLE_STATUS, DRIVER_STATUS, ROLES } from '../utils/constants.js';
import {
  assertDriverQualified,
  validateVehicleAvailability,
  validateDriverAvailability,
} from './availability.service.js';
import { createNotification, notifyPermission, removeNotificationsFor } from './notification.service.js';
import { dateRange } from '../utils/dateRange.js';
import { userCan } from '../middleware/permission.js';
import { getSettings } from './settings.service.js';
import { parseGeo } from '../utils/geo.js';
import { refreshTripFlagsSafe } from './fraud.service.js';
import { nameTripPlaces } from './places.service.js';
import { toAttachments } from './attachment.service.js';
import { ODOMETER_DIR, removeFiles } from '../middleware/upload.js';

// Vehicle/driver are locked while availability is checked and the trip saved,
// so two simultaneous requests can never book the same vehicle or driver.
// Stored odometer-photo file names never leave the server (lean lists skip the toJSON transform)
const HIDDEN_FILES = '-startOdometerPhoto.fileName -endOdometerPhoto.fileName -startOdometerPhoto.sha256 -endOdometerPhoto.sha256';

export function createTrip(actor, data) {
  return withLocks(lockKeys(data), () => createTripUnlocked(actor, data));
}

async function createTripUnlocked(actor, data) {
  const {
    tripTitle,
    customerName,
    customerPhone,
    pickupLocation,
    destination,
    stops = [],
    tripDate,
    scheduledStartTime,
    expectedEndTime,
    vehicle: vehicleId,
    driver: driverId,
    tripType,
    purpose,
    passengerCount = 1,
    cargoDescription,
    tripNotes,
  } = data;

  // "Assign now": giving a vehicle/driver while creating needs the same right as assigning later.
  if ((vehicleId || driverId) && !userCan(actor, 'trips.assign')) {
    throw new AppError('You can create trip requests but not assign vehicles or drivers.', 403);
  }

  // Company setting "New trips need manager approval" (Settings → Trips) applies to every new trip.
  const settings = await getSettings();
  const requiresApproval = Boolean(data.requiresApproval) || Boolean(settings.trips?.requireApproval);

  const start = new Date(scheduledStartTime);
  const end = new Date(expectedEndTime);
  if (start >= end) {
    throw new AppError('Scheduled start time must be before expected end time.', 400);
  }

  // Availability checks if vehicle or driver selected
  let vehicle = null;
  let driver = null;

  if (vehicleId) {
    vehicle = await validateVehicleAvailability(vehicleId, start, end);
  }

  if (driverId) {
    driver = await validateDriverAvailability(driverId, start, end);
  }
  assertDriverQualified(vehicle, driver);

  const tripNumber = await getNextTripNumber();

  // Status computation
  let status = 'Requested';
  let approvalStatus = TRIP_APPROVAL_STATUS.NOT_REQUIRED;

  if (requiresApproval) {
    status = 'Pending Approval';
    approvalStatus = TRIP_APPROVAL_STATUS.PENDING;
  } else if (vehicleId && driverId) {
    status = 'Assigned';
  }

  const newTrip = await Trip.create({
    tripNumber,
    tripTitle,
    customerName,
    customerPhone,
    pickupLocation,
    destination,
    stops,
    tripDate: tripDate ? new Date(tripDate) : start,
    scheduledStartTime: start,
    expectedEndTime: end,
    vehicle: vehicleId || null,
    driver: driverId || null,
    createdBy: actor._id,
    assignedBy: vehicleId || driverId ? actor._id : null,
    tripType: tripType || 'Passenger',
    purpose,
    passengerCount,
    cargoDescription,
    tripNotes,
    status,
    approvalStatus,
    statusHistory: [
      {
        action: 'CREATED',
        performedBy: actor._id,
        details: `Trip created with status ${status}`,
        newState: { status, approvalStatus },
      },
    ],
    assignmentHistory:
      vehicleId || driverId
        ? [
            {
              action: 'INITIAL_ASSIGNMENT',
              performedBy: actor._id,
              details: `Vehicle: ${vehicle?.registrationNumber || 'None'}, Driver: ${driver?.fullName || 'None'}`,
              newState: { vehicle: vehicleId, driver: driverId },
            },
          ]
        : [],
  });

  // Notifications
  if (requiresApproval) {
    await notifyPermission('trips.approve', {
      title: 'New Trip Awaiting Approval',
      message: `Trip ${tripNumber} (${pickupLocation} → ${destination}) requires authorization.`,
      type: 'trip_request',
      entityType: 'trip',
      entityId: newTrip._id,
    });
  }

  if (!requiresApproval && !(vehicleId && driverId)) {
    await notifyPermission(
      'trips.assign',
      {
        title: 'New Trip Request',
        message: `Trip ${tripNumber} (${pickupLocation} → ${destination}) needs a vehicle and driver.`,
        type: 'trip_request',
        entityType: 'trip',
        entityId: newTrip._id,
      },
      { exclude: actor._id },
    );
  }

  // The driver hears about it once the trip is really theirs: now, or after approval (see approveTrip).
  if (driver?.user && !requiresApproval) {
    await createNotification({
      recipient: driver.user._id || driver.user,
      link: '/trips/driver',
      title: 'New Trip Assigned',
      message: `You have been assigned to trip ${tripNumber} (${pickupLocation} → ${destination}).`,
      type: 'trip_assigned',
      entityType: 'trip',
      entityId: newTrip._id,
    });
  }

  return getTripById(newTrip._id);
}

export async function getTripById(id) {
  const trip = await Trip.findById(id)
    .populate('vehicle', '-attachments')
    .populate({
      path: 'driver',
      select: '-attachments',
      populate: { path: 'user', select: 'name email phone' },
    })
    .populate('createdBy', 'name email role')
    .populate('assignedBy', 'name email role')
    .populate('approvedBy', 'name email role')
    .populate('assignmentHistory.performedBy', 'name email')
    .populate('approvalHistory.performedBy', 'name email')
    .populate('statusHistory.performedBy', 'name email');

  if (!trip) throw new AppError('Trip not found.', 404);
  return trip;
}

export async function listTrips({ page = 1, limit = 10, search, status, approvalStatus, vehicle, driver, fromDate, toDate, from, to }) {
  const query = {};

  if (search) {
    query.$or = [
      { tripNumber: { $regex: escapeRegex(search), $options: 'i' } },
      { customerName: { $regex: escapeRegex(search), $options: 'i' } },
      { tripTitle: { $regex: escapeRegex(search), $options: 'i' } },
      { destination: { $regex: escapeRegex(search), $options: 'i' } },
      { pickupLocation: { $regex: escapeRegex(search), $options: 'i' } },
    ];
  }

  if (status) query.status = status;
  if (approvalStatus) query.approvalStatus = approvalStatus;
  if (vehicle) query.vehicle = vehicle;
  if (driver) query.driver = driver;

  // Scheduled start within the range (?from=&to=; fromDate/toDate kept as aliases)
  const scheduled = dateRange(from || fromDate, to || toDate);
  if (scheduled) query.scheduledStartTime = scheduled;

  const skip = (page - 1) * limit;

  const [trips, total] = await Promise.all([
    Trip.find(query)
      .select(HIDDEN_FILES)
      .populate('vehicle', 'registrationNumber name type')
      .populate('driver', 'fullName phone licenseNumber')
      .populate('createdBy', 'name role')
      .populate('assignedBy', 'name role')
      .sort({ createdAt: -1 }) // newest requests first, so a trip just created is on page 1
      .skip(skip)
      .limit(Number(limit))
      .lean(),
    Trip.countDocuments(query),
  ]);

  return {
    trips,
    pagination: {
      page: Number(page),
      limit: Number(limit),
      total,
      pages: Math.ceil(total / limit) || 1,
    },
  };
}

export async function updateTrip(actor, id, data) {
  const trip = await Trip.findById(id);
  if (!trip) throw new AppError('Trip not found.', 404);

  if (['Completed', 'Cancelled', 'Rejected'].includes(trip.status)) {
    throw new AppError(`Cannot edit trip in ${trip.status} status.`, 400);
  }

  const updatable = [
    'tripTitle',
    'customerName',
    'customerPhone',
    'pickupLocation',
    'destination',
    'stops',
    'purpose',
    'passengerCount',
    'cargoDescription',
    'tripNotes',
  ];

  updatable.forEach((field) => {
    if (data[field] !== undefined) trip[field] = data[field];
  });

  // If rescheduling times
  if (data.scheduledStartTime || data.expectedEndTime) {
    const start = new Date(data.scheduledStartTime || trip.scheduledStartTime);
    const end = new Date(data.expectedEndTime || trip.expectedEndTime);

    if (start >= end) throw new AppError('Scheduled start time must be before expected end time.', 400);

    if (trip.vehicle) {
      await validateVehicleAvailability(trip.vehicle, start, end, trip._id);
    }
    if (trip.driver) {
      await validateDriverAvailability(trip.driver, start, end, trip._id);
    }

    trip.scheduledStartTime = start;
    trip.expectedEndTime = end;
  }

  trip.statusHistory.push({
    action: 'EDITED',
    performedBy: actor._id,
    details: 'Trip updated',
    newState: { title: trip.tripTitle, destination: trip.destination },
  });

  await trip.save();
  return getTripById(trip._id);
}

export async function deleteTrip(actor, id) {
  const trip = await Trip.findById(id);
  if (!trip) throw new AppError('Trip not found.', 404);

  if (['In Progress', 'Accepted'].includes(trip.status)) {
    throw new AppError('Cannot delete a trip that is currently active or accepted.', 400);
  }

  await trip.deleteOne();
  await removeNotificationsFor(trip._id); // no notification may link to a trip that is gone
  return { message: 'Trip deleted successfully.' };
}

export function assignTrip(actor, id, body) {
  return withLocks(lockKeys(body), () => assignTripUnlocked(actor, id, body));
}

async function assignTripUnlocked(actor, id, { vehicle: vehicleId, driver: driverId }) {
  const trip = await Trip.findById(id);
  if (!trip) throw new AppError('Trip not found.', 404);

  if (['Completed', 'Cancelled', 'Rejected'].includes(trip.status)) {
    throw new AppError(`Cannot assign a trip in ${trip.status} status.`, 400);
  }

  const now = new Date();
  const startTime = trip.scheduledStartTime || trip.tripDate || now;
  const endTime = trip.expectedEndTime || new Date(startTime.getTime() + 4 * 3600 * 1000);

  let vehicle = null;
  let driver = null;

  if (vehicleId) {
    vehicle = await validateVehicleAvailability(vehicleId, startTime, endTime, trip._id);
  }
  if (driverId) {
    driver = await validateDriverAvailability(driverId, startTime, endTime, trip._id);
  }
  // Licence class must match the (new or existing) vehicle/driver pairing
  assertDriverQualified(
    vehicle || (trip.vehicle ? await Vehicle.findById(trip.vehicle) : null),
    driver || (trip.driver ? await Driver.findById(trip.driver) : null)
  );

  const prevVehicle = trip.vehicle;
  const prevDriver = trip.driver;

  if (vehicleId) trip.vehicle = vehicleId;
  if (driverId) trip.driver = driverId;

  trip.assignedBy = actor._id;
  if (trip.status === 'Requested' && trip.vehicle && trip.driver) {
    trip.status = 'Assigned';
  }

  trip.assignmentHistory.push({
    action: prevVehicle || prevDriver ? 'REASSIGNMENT' : 'ASSIGNMENT',
    performedBy: actor._id,
    details: `Assigned vehicle: ${vehicle?.registrationNumber || 'Unchanged'}, driver: ${driver?.fullName || 'Unchanged'}`,
    previousState: { vehicle: prevVehicle, driver: prevDriver },
    newState: { vehicle: trip.vehicle, driver: trip.driver },
  });

  await trip.save();

  // Notify driver
  if (driver?.user) {
    await createNotification({
      recipient: driver.user._id || driver.user,
      link: '/trips/driver',
      title: 'Trip Assigned',
      message: `You have been assigned to trip ${trip.tripNumber}.`,
      type: 'trip_assigned',
      entityType: 'trip',
    entityId: trip._id,
    });
  }

  return getTripById(trip._id);
}

export async function approveTrip(actor, id) {
  const trip = await Trip.findById(id);
  if (!trip) throw new AppError('Trip not found.', 404);

  if (trip.approvalStatus === TRIP_APPROVAL_STATUS.APPROVED) {
    throw new AppError('Trip is already approved.', 400);
  }

  trip.approvalStatus = TRIP_APPROVAL_STATUS.APPROVED;
  trip.approvedBy = actor._id;
  if (trip.status === 'Pending Approval') {
    trip.status = trip.vehicle && trip.driver ? 'Assigned' : 'Requested';
  }

  trip.approvalHistory.push({
    action: 'APPROVED',
    performedBy: actor._id,
    details: 'Trip approved by manager',
  });

  await trip.save();

  // Notify creator & dispatchers
  await createNotification({
    recipient: trip.createdBy,
    title: 'Trip Approved',
    message: `Trip ${trip.tripNumber} has been approved.`,
    type: 'trip_approved',
    entityType: 'trip',
    entityId: trip._id,
  });

  const alreadyAssigned = Boolean(trip.vehicle && trip.driver);
  await notifyPermission('trips.assign', {
    title: alreadyAssigned ? 'Trip Approved – Assigned' : 'Trip Approved – Ready For Dispatch',
    message: alreadyAssigned
      ? `Trip ${trip.tripNumber} has been approved and its vehicle and driver are confirmed.`
      : `Trip ${trip.tripNumber} has been approved and is ready for vehicle/driver assignment.`,
    type: 'trip_approved',
    entityType: 'trip',
    entityId: trip._id,
  });

  // A driver chosen when the trip was created ("Assign now") is told only now that it is approved.
  if (alreadyAssigned) {
    const driver = await Driver.findById(trip.driver).select('user');
    if (driver?.user) {
      await createNotification({
        recipient: driver.user,
        link: '/trips/driver',
        title: 'New Trip Assigned',
        message: `You have been assigned to trip ${trip.tripNumber} (${trip.pickupLocation} → ${trip.destination}).`,
        type: 'trip_assigned',
        entityType: 'trip',
        entityId: trip._id,
      });
    }
  }

  return getTripById(trip._id);
}

export async function rejectTrip(actor, id, reason) {
  if (!reason || !reason.trim()) {
    throw new AppError('Rejection reason is required.', 400);
  }

  const trip = await Trip.findById(id);
  if (!trip) throw new AppError('Trip not found.', 404);

  trip.approvalStatus = TRIP_APPROVAL_STATUS.REJECTED;
  trip.status = 'Rejected';
  trip.rejectionReason = reason.trim();

  trip.approvalHistory.push({
    action: 'REJECTED',
    performedBy: actor._id,
    reason: reason.trim(),
    details: `Trip rejected: ${reason.trim()}`,
  });

  await trip.save();

  await createNotification({
    recipient: trip.createdBy,
    title: 'Trip Rejected',
    message: `Trip ${trip.tripNumber} was rejected: ${reason.trim()}`,
    type: 'trip_rejected',
    entityType: 'trip',
    entityId: trip._id,
  });

  return getTripById(trip._id);
}

export async function cancelTrip(actor, id, reason) {
  if (!reason || !reason.trim()) {
    throw new AppError('Cancellation reason is required.', 400);
  }

  const trip = await Trip.findById(id);
  if (!trip) throw new AppError('Trip not found.', 404);

  if (['Completed', 'Cancelled'].includes(trip.status)) {
    throw new AppError(`Trip is already ${trip.status.toLowerCase()}.`, 400);
  }

  trip.status = 'Cancelled';
  trip.cancellationReason = reason.trim();

  trip.statusHistory.push({
    action: 'CANCELLED',
    performedBy: actor._id,
    reason: reason.trim(),
    details: `Trip cancelled: ${reason.trim()}`,
  });

  await trip.save();

  // If driver assigned, notify driver
  if (trip.driver) {
    const driver = await Driver.findById(trip.driver);
    if (driver?.user) {
      await createNotification({
        recipient: driver.user,
        link: '/trips/driver',
        title: 'Trip Cancelled',
        message: `Trip ${trip.tripNumber} has been cancelled.`,
        type: 'trip_cancelled',
        entityType: 'trip',
    entityId: trip._id,
      });
    }
  }

  return getTripById(trip._id);
}

// ---------------------------------------------------------------------------
// DRIVER ACTIONS
// ---------------------------------------------------------------------------

async function getDriverForUser(userId) {
  const driver = await Driver.findOne({ user: userId });
  if (!driver) throw new AppError('No driver profile associated with this user account.', 403);
  return driver;
}

export async function getDriverTrips(actor, { status }) {
  // A user without a driver profile (e.g. an admin opening the driver cockpit)
  // simply has no trips – that is not a permission error.
  const driver = await Driver.findOne({ user: actor._id }).select('_id').lean();
  if (!driver) return [];
  const query = { driver: driver._id };
  if (status) query.status = status;

  return Trip.find(query)
    .select(HIDDEN_FILES)
    .populate('vehicle', '-attachments')
    .sort({ scheduledStartTime: -1 })
    .lean();
}

export async function driverAcceptTrip(actor, id) {
  const driver = await getDriverForUser(actor._id);
  const trip = await Trip.findById(id);
  if (!trip) throw new AppError('Trip not found.', 404);

  if (String(trip.driver) !== String(driver._id)) {
    throw new AppError('You are not assigned to this trip.', 403);
  }

  if (trip.status !== 'Assigned') {
    throw new AppError(`Cannot accept trip with status ${trip.status}.`, 400);
  }

  trip.status = 'Accepted';
  trip.acceptedAt = new Date();

  trip.statusHistory.push({
    action: 'DRIVER_ACCEPTED',
    performedBy: actor._id,
    details: 'Trip accepted by assigned driver',
  });

  await trip.save();

  await createNotification({
    recipient: trip.createdBy,
    title: 'Trip Accepted',
    message: `Driver ${driver.fullName} accepted trip ${trip.tripNumber}.`,
    type: 'trip_accepted',
    entityType: 'trip',
    entityId: trip._id,
  });

  return getTripById(trip._id);
}

export async function driverRejectTrip(actor, id, reason) {
  if (!reason || !reason.trim()) {
    throw new AppError('Rejection reason is required.', 400);
  }

  const driver = await getDriverForUser(actor._id);
  const trip = await Trip.findById(id);
  if (!trip) throw new AppError('Trip not found.', 404);

  if (String(trip.driver) !== String(driver._id)) {
    throw new AppError('You are not assigned to this trip.', 403);
  }

  if (!['Assigned', 'Accepted'].includes(trip.status)) {
    throw new AppError(`Cannot reject trip with status ${trip.status}.`, 400);
  }

  const prevDriver = trip.driver;
  trip.driver = null;
  trip.status = 'Requested';
  trip.rejectionReason = reason.trim();

  trip.assignmentHistory.push({
    action: 'DRIVER_DECLINED',
    performedBy: actor._id,
    reason: reason.trim(),
    details: `Driver ${driver.fullName} declined assignment: ${reason.trim()}`,
    previousState: { driver: prevDriver },
    newState: { driver: null },
  });

  await trip.save();

  await createNotification({
    recipient: trip.createdBy,
    title: 'Trip Assignment Rejected by Driver',
    message: `Driver ${driver.fullName} declined trip ${trip.tripNumber}: ${reason.trim()}`,
    type: 'trip_driver_rejected',
    entityType: 'trip',
    entityId: trip._id,
  });

  return getTripById(trip._id);
}

/*
 * Proof for start / complete: the odometer photo and the phone's GPS.
 * Which ones are mandatory comes from Settings → Fraud checks.
 * Returns { photo, geo }; throws (after deleting the upload) when something required is missing.
 */
async function odometerProof(actor, body, files) {
  const [photoFile, ...extra] = files || [];
  removeFiles(ODOMETER_DIR, extra.map((f) => f.filename));
  const drop = () => photoFile && removeFiles(ODOMETER_DIR, [photoFile.filename]);
  const { fraudChecks } = await getSettings();
  const geo = parseGeo(body);
  if (fraudChecks.requireOdometerPhoto && !photoFile) {
    throw new AppError('Take a photo of the odometer showing the reading.', 400);
  }
  if (fraudChecks.requireLocation && !geo) {
    drop();
    throw new AppError('Turn on location on your phone and allow this app to use it, then try again.', 400);
  }
  return { photo: photoFile ? toAttachments([photoFile], actor._id)[0] : undefined, geo, drop };
}

export async function driverStartTrip(actor, id, body, files = []) {
  let proof;
  try {
    proof = await odometerProof(actor, body, files);
    return await startTripWithProof(actor, id, body, proof);
  } catch (err) {
    if (!proof) removeFiles(ODOMETER_DIR, (files || []).map((f) => f.filename));
    else if (!proof.saved) proof.drop();
    throw err;
  }
}

async function startTripWithProof(actor, id, { startingOdometer }, proof) {
  const driver = await getDriverForUser(actor._id);
  const trip = await Trip.findById(id);
  if (!trip) throw new AppError('Trip not found.', 404);

  if (String(trip.driver) !== String(driver._id)) {
    throw new AppError('You are not assigned to this trip.', 403);
  }

  // The driver must accept the assignment before driving it.
  if (trip.status === 'Assigned') {
    throw new AppError('Accept this trip first. A trip must be accepted before it can be started.', 400);
  }
  if (trip.status !== 'Accepted') {
    throw new AppError(`Trip cannot be started from status: ${trip.status}.`, 400);
  }

  const odo = Number(startingOdometer);
  if (startingOdometer === undefined || startingOdometer === '' || isNaN(odo) || odo < 0) {
    throw new AppError('A valid non-negative starting odometer is required.', 400);
  }
  // Odometers only move forward: the start reading can't be below the vehicle's last reading
  if (trip.vehicle) {
    const v = await Vehicle.findById(trip.vehicle).select('currentOdometer registrationNumber');
    if (v && odo < (v.currentOdometer || 0)) {
      throw new AppError(`Starting odometer (${odo} km) cannot be lower than ${v.registrationNumber}'s last reading (${v.currentOdometer} km).`, 400);
    }
  }

  trip.status = 'In Progress';
  trip.actualStartTime = new Date();
  trip.startingOdometer = odo;
  if (proof.geo) trip.startGeo = proof.geo;
  if (proof.photo) trip.startOdometerPhoto = proof.photo;

  trip.statusHistory.push({
    action: 'STARTED',
    performedBy: actor._id,
    details: `Trip started with starting odometer ${odo} km${proof.photo ? ' (photo)' : ''}${proof.geo ? '' : ' – no phone location'}`,
  });

  await trip.save();
  proof.saved = true; // the photo now belongs to the trip
  if (proof.geo) nameTripPlaces(trip._id);

  // Update vehicle status & current odometer
  if (trip.vehicle) {
    await Vehicle.findByIdAndUpdate(trip.vehicle, {
      status: VEHICLE_STATUS.ON_TRIP,
      currentOdometer: odo,
    });
  }

  // Update driver status
  await Driver.findByIdAndUpdate(driver._id, { status: DRIVER_STATUS.ON_TRIP });

  await createNotification({
    recipient: trip.createdBy,
    title: 'Trip Started',
    message: `Trip ${trip.tripNumber} is now in progress.`,
    type: 'trip_started',
    entityType: 'trip',
    entityId: trip._id,
  });

  return getTripById(trip._id);
}

export async function driverPauseTrip(actor, id) {
  const driver = await getDriverForUser(actor._id);
  const trip = await Trip.findById(id);
  if (!trip) throw new AppError('Trip not found.', 404);

  if (String(trip.driver) !== String(driver._id)) {
    throw new AppError('You are not assigned to this trip.', 403);
  }

  if (trip.status !== 'In Progress') {
    throw new AppError('Only in-progress trips can be paused.', 400);
  }

  trip.status = 'Paused';

  trip.statusHistory.push({
    action: 'PAUSED',
    performedBy: actor._id,
    details: 'Trip paused by driver',
  });

  await trip.save();

  return getTripById(trip._id);
}

export async function driverResumeTrip(actor, id) {
  const driver = await getDriverForUser(actor._id);
  const trip = await Trip.findById(id);
  if (!trip) throw new AppError('Trip not found.', 404);

  if (String(trip.driver) !== String(driver._id)) {
    throw new AppError('You are not assigned to this trip.', 403);
  }

  if (trip.status !== 'Paused') {
    throw new AppError('Only paused trips can be resumed.', 400);
  }

  trip.status = 'In Progress';

  trip.statusHistory.push({
    action: 'RESUMED',
    performedBy: actor._id,
    details: 'Trip resumed by driver',
  });

  await trip.save();

  return getTripById(trip._id);
}

export async function driverCompleteTrip(actor, id, body, files = []) {
  let proof;
  try {
    proof = await odometerProof(actor, body, files);
    return await completeTripWithProof(actor, id, body, proof);
  } catch (err) {
    if (!proof) removeFiles(ODOMETER_DIR, (files || []).map((f) => f.filename));
    else if (!proof.saved) proof.drop();
    throw err;
  }
}

async function completeTripWithProof(actor, id, { endingOdometer }, proof) {
  const driver = await getDriverForUser(actor._id);
  const trip = await Trip.findById(id);
  if (!trip) throw new AppError('Trip not found.', 404);

  if (String(trip.driver) !== String(driver._id)) {
    throw new AppError('You are not assigned to this trip.', 403);
  }

  if (!['In Progress', 'Paused'].includes(trip.status)) {
    throw new AppError('Only active or paused trips can be completed.', 400);
  }

  const endOdo = Number(endingOdometer);
  if (endingOdometer === undefined || endingOdometer === '' || isNaN(endOdo) || endOdo < 0) {
    throw new AppError('A valid ending odometer reading is required.', 400);
  }

  if (trip.startingOdometer !== undefined && endOdo < trip.startingOdometer) {
    throw new AppError(
      `Ending odometer (${endOdo} km) cannot be less than starting odometer (${trip.startingOdometer} km).`,
      400
    );
  }

  const totalDist = trip.startingOdometer !== undefined ? Math.max(0, endOdo - trip.startingOdometer) : 0;

  trip.status = 'Completed';
  trip.actualEndTime = new Date();
  trip.completedAt = new Date();
  trip.endingOdometer = endOdo;
  trip.totalDistance = totalDist;
  if (proof.geo) trip.endGeo = proof.geo;
  if (proof.photo) trip.endOdometerPhoto = proof.photo;

  trip.statusHistory.push({
    action: 'COMPLETED',
    performedBy: actor._id,
    details: `Trip completed. Ending odometer ${endOdo} km${proof.photo ? ' (photo)' : ''}. Total distance: ${totalDist} km.${proof.geo ? '' : ' No phone location.'}`,
  });

  await trip.save();
  proof.saved = true; // the photo now belongs to the trip
  if (proof.geo) nameTripPlaces(trip._id);
  // Distance and end location are now known: re-run the fuel and route checks on the trip's expenses
  await refreshTripFlagsSafe(trip._id);

  // Reset vehicle status & update odometer
  if (trip.vehicle) {
    await Vehicle.findByIdAndUpdate(trip.vehicle, {
      status: VEHICLE_STATUS.AVAILABLE,
      currentOdometer: endOdo,
    });
  }

  // Reset driver status
  await Driver.findByIdAndUpdate(driver._id, { status: DRIVER_STATUS.AVAILABLE });
  if (trip.vehicle) await checkServiceDue(trip.vehicle);

  await createNotification({
    recipient: trip.createdBy,
    title: 'Trip Completed',
    message: `Trip ${trip.tripNumber} completed. Total distance: ${totalDist} km.`,
    type: 'trip_completed',
    entityType: 'trip',
    entityId: trip._id,
  });

  await notifyPermission('trips.approve', {
    title: 'Trip Completed – Ready For Review',
    message: `Trip ${trip.tripNumber} has been completed by driver. Distance: ${totalDist} km.`,
    type: 'trip_completed',
    entityType: 'trip',
    entityId: trip._id,
  });

  return getTripById(trip._id);
}

// ---------------------------------------------------------------------------
// TRIP EXPENSES
// ---------------------------------------------------------------------------

export async function addTripExpense(actor, id, { expenseType, amount, description, date }) {
  const trip = await Trip.findById(id);
  if (!trip) throw new AppError('Trip not found.', 404);

  const numAmount = Number(amount);
  if (isNaN(numAmount) || numAmount <= 0) {
    throw new AppError('Expense amount must be a positive number.', 400);
  }

  const newExpense = {
    expenseType: expenseType || 'Fuel',
    amount: numAmount,
    description: description ? description.trim() : '',
    date: date ? new Date(date) : new Date(),
    submittedBy: actor._id,
  };

  trip.expenses.push(newExpense);
  await trip.save();

  return getTripById(trip._id);
}

export async function getTripAuditHistory(id) {
  const trip = await Trip.findById(id)
    .populate('assignmentHistory.performedBy', 'name email role')
    .populate('approvalHistory.performedBy', 'name email role')
    .populate('statusHistory.performedBy', 'name email role')
    .select('tripNumber status assignmentHistory approvalHistory statusHistory');

  if (!trip) throw new AppError('Trip not found.', 404);

  return {
    tripNumber: trip.tripNumber,
    currentStatus: trip.status,
    assignmentHistory: trip.assignmentHistory,
    approvalHistory: trip.approvalHistory,
    statusHistory: trip.statusHistory,
  };
}

// ---------------------------------------------------------------------------
// DASHBOARD & CALENDAR METRICS
// ---------------------------------------------------------------------------

export async function getTripStats() {
  const [
    total,
    requested,
    pendingApproval,
    assigned,
    inProgress,
    completed,
    cancelled,
  ] = await Promise.all([
    Trip.countDocuments(),
    Trip.countDocuments({ status: { $in: ['Requested', 'requested'] } }),
    Trip.countDocuments({ status: { $in: ['Pending Approval', 'pending_approval'] } }),
    Trip.countDocuments({ status: { $in: ['Assigned', 'assigned', 'Accepted', 'accepted'] } }),
    Trip.countDocuments({ status: { $in: ['In Progress', 'in_progress', 'Paused', 'paused'] } }),
    Trip.countDocuments({ status: { $in: ['Completed', 'completed'] } }),
    Trip.countDocuments({ status: { $in: ['Cancelled', 'cancelled', 'Rejected', 'rejected'] } }),
  ]);

  return {
    total,
    requested,
    pendingApproval,
    assigned,
    inProgress,
    completed,
    cancelled,
  };
}

export async function getTripSchedule({ startDate, endDate }) {
  const start = startDate ? new Date(startDate) : new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const end = endDate ? new Date(endDate) : new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    throw new AppError('Invalid schedule date range', 400);
  }

  return Trip.find({
    scheduledStartTime: { $gte: start, $lte: end },
  })
    .select(HIDDEN_FILES)
    .populate('vehicle', 'registrationNumber name type')
    .populate('driver', 'fullName phone')
    .sort({ scheduledStartTime: 1 })
    .lean();
}


// ---------------------------------------------------------------------------
// ACCESS: drivers (trips.viewOwn only) may open only their own trips
// ---------------------------------------------------------------------------
export async function assertCanViewTrip(user, trip, canViewAll) {
  if (canViewAll) return;
  const driver = await Driver.findOne({ user: user._id }).select('_id').lean();
  const tripDriver = trip.driver?._id || trip.driver;
  if (!driver || String(tripDriver) !== String(driver._id)) {
    throw new AppError('Trip not found.', 404); // don't reveal other drivers' trips
  }
}

// ---------------------------------------------------------------------------
// DRIVER JOURNEY UPDATES (location / notes / delays / fuel / issues)
// ---------------------------------------------------------------------------
export async function addTripEvent(actor, id, body = {}) {
  const { eventType = 'note', message, location, fuelLitres } = body;
  const geo = parseGeo(body);
  const driver = await getDriverForUser(actor._id);
  const trip = await Trip.findById(id);
  if (!trip) throw new AppError('Trip not found.', 404);
  if (String(trip.driver) !== String(driver._id)) throw new AppError('You are not assigned to this trip.', 403);
  if (!['In Progress', 'Paused'].includes(trip.status)) {
    throw new AppError('Journey updates can only be added while the trip is in progress or paused.', 400);
  }
  if (!message && !location && !geo) throw new AppError('Add a note or a location.', 400);

  trip.events.push({ eventType, message, location, fuelLitres, geo, by: actor._id });
  await trip.save();
  // A new route point can confirm or contradict where earlier expenses were submitted
  if (geo) {
    await refreshTripFlagsSafe(trip._id);
    nameTripPlaces(trip._id);
  }

  if (['delay', 'issue'].includes(eventType)) {
    await notifyPermission('trips.approve', {
      title: eventType === 'delay' ? 'Trip Delayed' : 'Trip Issue Reported',
      message: `${trip.tripNumber}: ${message || location}`,
      type: `trip_${eventType}`,
      entityType: 'trip',
      entityId: trip._id,
    });
  }
  return getTripById(trip._id);
}

// ---------------------------------------------------------------------------
// MANAGER REVIEW: Completed -> Closed
// ---------------------------------------------------------------------------
export async function reviewTrip(actor, id, { notes }) {
  const trip = await Trip.findById(id).populate('driver', 'user');
  if (!trip) throw new AppError('Trip not found.', 404);
  if (trip.status !== TRIP_STATUS.COMPLETED) {
    throw new AppError(`Only completed trips can be reviewed (this trip is ${trip.status}).`, 400);
  }

  trip.status = TRIP_STATUS.CLOSED;
  trip.reviewedBy = actor._id;
  trip.reviewedAt = new Date();
  trip.reviewNotes = notes?.trim() || '';
  trip.statusHistory.push({
    action: 'REVIEWED',
    performedBy: actor._id,
    details: `Trip reviewed and closed${notes ? `: ${notes.trim()}` : ''}`,
    previousState: { status: TRIP_STATUS.COMPLETED },
    newState: { status: TRIP_STATUS.CLOSED },
  });
  await trip.save();

  const payload = {
    title: 'Trip Reviewed',
    message: `Trip ${trip.tripNumber} was reviewed and closed.`,
    type: 'trip_closed',
    entityType: 'trip',
    entityId: trip._id,
  };
  await createNotification({ recipient: trip.createdBy, ...payload });
  if (trip.driver?.user) await createNotification({ recipient: trip.driver.user, link: '/trips/driver', ...payload });
  return getTripById(trip._id);
}

// ---------------------------------------------------------------------------
// ODOMETER PHOTOS (start | end) – caller has already checked the user may view the trip
// ---------------------------------------------------------------------------
export async function getOdometerPhoto(id, which) {
  const key = { start: 'startOdometerPhoto', end: 'endOdometerPhoto' }[which];
  if (!key) throw new AppError('Photo must be "start" or "end".', 400);
  const trip = await Trip.findById(id).select(key).lean();
  if (!trip) throw new AppError('Trip not found.', 404);
  if (!trip[key]?.fileName) throw new AppError('No odometer photo for this trip.', 404);
  return trip[key];
}
