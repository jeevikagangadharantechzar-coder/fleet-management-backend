import { sendAttachment } from '../services/attachment.service.js';
import { ODOMETER_DIR } from '../middleware/upload.js';
import * as tripService from '../services/trip.service.js';
import { userCan } from '../middleware/permission.js';

const canViewAll = (user) => userCan(user, 'trips.view') || userCan(user, 'trips.viewAll');
import * as availabilityService from '../services/availability.service.js';

export async function createTrip(req, res, next) {
  try {
    const trip = await tripService.createTrip(req.user, req.body);
    res.status(201).json({ success: true, trip });
  } catch (err) {
    next(err);
  }
}

export async function listTrips(req, res, next) {
  try {
    const result = await tripService.listTrips(req.query);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function getTripById(req, res, next) {
  try {
    const trip = await tripService.getTripById(req.params.id);
    await tripService.assertCanViewTrip(req.user, trip, canViewAll(req.user));
    res.json({ success: true, trip });
  } catch (err) {
    next(err);
  }
}

export async function updateTrip(req, res, next) {
  try {
    const trip = await tripService.updateTrip(req.user, req.params.id, req.body);
    res.json({ success: true, trip });
  } catch (err) {
    next(err);
  }
}

export async function deleteTrip(req, res, next) {
  try {
    const result = await tripService.deleteTrip(req.user, req.params.id);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function assignTrip(req, res, next) {
  try {
    const trip = await tripService.assignTrip(req.user, req.params.id, req.body);
    res.json({ success: true, trip });
  } catch (err) {
    next(err);
  }
}

export async function approveTrip(req, res, next) {
  try {
    const trip = await tripService.approveTrip(req.user, req.params.id);
    res.json({ success: true, trip });
  } catch (err) {
    next(err);
  }
}

export async function rejectTrip(req, res, next) {
  try {
    const trip = await tripService.rejectTrip(req.user, req.params.id, req.body.reason);
    res.json({ success: true, trip });
  } catch (err) {
    next(err);
  }
}

export async function cancelTrip(req, res, next) {
  try {
    const trip = await tripService.cancelTrip(req.user, req.params.id, req.body.reason);
    res.json({ success: true, trip });
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// DRIVER CONTROLLERS
// ---------------------------------------------------------------------------

export async function getDriverTrips(req, res, next) {
  try {
    const trips = await tripService.getDriverTrips(req.user, req.query);
    res.json({ success: true, trips });
  } catch (err) {
    next(err);
  }
}

export async function driverAcceptTrip(req, res, next) {
  try {
    const trip = await tripService.driverAcceptTrip(req.user, req.params.id);
    res.json({ success: true, trip });
  } catch (err) {
    next(err);
  }
}

export async function driverRejectTrip(req, res, next) {
  try {
    const trip = await tripService.driverRejectTrip(req.user, req.params.id, req.body.reason);
    res.json({ success: true, trip });
  } catch (err) {
    next(err);
  }
}

export async function driverStartTrip(req, res, next) {
  try {
    const trip = await tripService.driverStartTrip(req.user, req.params.id, req.body, req.uploadedFiles);
    res.json({ success: true, trip });
  } catch (err) {
    next(err);
  }
}

export async function driverPauseTrip(req, res, next) {
  try {
    const trip = await tripService.driverPauseTrip(req.user, req.params.id);
    res.json({ success: true, trip });
  } catch (err) {
    next(err);
  }
}

export async function driverResumeTrip(req, res, next) {
  try {
    const trip = await tripService.driverResumeTrip(req.user, req.params.id);
    res.json({ success: true, trip });
  } catch (err) {
    next(err);
  }
}

export async function driverCompleteTrip(req, res, next) {
  try {
    const trip = await tripService.driverCompleteTrip(req.user, req.params.id, req.body, req.uploadedFiles);
    res.json({ success: true, trip });
  } catch (err) {
    next(err);
  }
}

export async function addTripExpense(req, res, next) {
  try {
    const trip = await tripService.addTripExpense(req.user, req.params.id, req.body);
    res.status(201).json({ success: true, trip });
  } catch (err) {
    next(err);
  }
}

export async function getTripAuditHistory(req, res, next) {
  try {
    await tripService.assertCanViewTrip(req.user, await tripService.getTripById(req.params.id), canViewAll(req.user));
    const history = await tripService.getTripAuditHistory(req.params.id);
    res.json({ success: true, history });
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// AVAILABILITY CONTROLLERS
// ---------------------------------------------------------------------------

export async function getAvailableVehicles(req, res, next) {
  try {
    const { startTime, endTime, excludeTripId } = req.query;
    const vehicles = await availabilityService.getAvailableVehicles(startTime, endTime, excludeTripId);
    res.json({ success: true, vehicles });
  } catch (err) {
    next(err);
  }
}

export async function getAvailableDrivers(req, res, next) {
  try {
    const { startTime, endTime, excludeTripId } = req.query;
    const drivers = await availabilityService.getAvailableDrivers(startTime, endTime, excludeTripId);
    res.json({ success: true, drivers });
  } catch (err) {
    next(err);
  }
}

export async function checkAvailability(req, res, next) {
  try {
    const { vehicleId, driverId, startTime, endTime, excludeTripId } = req.query;
    let vehicle = null;
    let driver = null;

    if (vehicleId) {
      vehicle = await availabilityService.validateVehicleAvailability(vehicleId, startTime, endTime, excludeTripId);
    }
    if (driverId) {
      driver = await availabilityService.validateDriverAvailability(driverId, startTime, endTime, excludeTripId);
    }

    // file lists are not needed here (and stored file names stay private)
    const noFiles = (d) => d && { ...(d.toObject ? d.toObject() : d), attachments: undefined };
    res.json({ success: true, available: true, vehicle: noFiles(vehicle), driver: noFiles(driver) });
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// STATS & SCHEDULE
// ---------------------------------------------------------------------------

export async function getTripStats(_req, res, next) {
  try {
    const stats = await tripService.getTripStats();
    res.json({ success: true, stats });
  } catch (err) {
    next(err);
  }
}

export async function getTripSchedule(req, res, next) {
  try {
    const trips = await tripService.getTripSchedule(req.query);
    res.json({ success: true, trips });
  } catch (err) {
    next(err);
  }
}

// PATCH /api/trips/:id/events   (driver journey update)
export async function addTripEvent(req, res) {
  const trip = await tripService.addTripEvent(req.user, req.params.id, req.body);
  res.json({ success: true, message: 'Journey update added', trip });
}

// PATCH /api/trips/:id/review   (manager review: Completed -> Closed)
export async function reviewTrip(req, res) {
  const trip = await tripService.reviewTrip(req.user, req.params.id, req.body);
  res.json({ success: true, message: 'Trip reviewed and closed', trip });
}

// GET /api/trips/:id/odometer-photo/:which   (start | end) – anyone who may view the trip
export async function getOdometerPhoto(req, res) {
  await tripService.assertCanViewTrip(req.user, await tripService.getTripById(req.params.id), canViewAll(req.user));
  await sendAttachment(res, await tripService.getOdometerPhoto(req.params.id, req.params.which), ODOMETER_DIR);
}
