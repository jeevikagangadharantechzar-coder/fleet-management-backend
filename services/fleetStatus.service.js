import Trip from '../models/Trip.js';
import WorkOrder, { OFF_ROAD_STATUSES } from '../models/WorkOrder.js';
import { TRIP_STATUS } from '../utils/constants.js';
import { getSettings } from './settings.service.js';

/*
 * LIVE status for vehicles and drivers, derived from real trip and work-order
 * records on every request – never from a value typed into a form.
 *
 * Vehicle: inactive > under_maintenance > on_trip > assigned > available
 *          + serviceDue / document flags
 * Driver:  inactive > on_leave (manual) > on_trip > assigned > available
 *          + licence state
 */
const ON_ROAD = [TRIP_STATUS.IN_PROGRESS, TRIP_STATUS.PAUSED];
const BOOKED = [TRIP_STATUS.ASSIGNED, TRIP_STATUS.ACCEPTED];
const DAY = 24 * 3600 * 1000;

function expiryState(date, windows) {
  if (!date) return 'none';
  const days = Math.ceil((new Date(date) - Date.now()) / DAY);
  if (days < 0) return 'expired';
  if (days <= Math.max(...windows)) return 'expiring';
  return 'valid';
}

export async function withVehicleStatus(vehicles) {
  if (!vehicles.length) return [];
  const ids = vehicles.map((v) => v._id);
  const now = new Date();
  const [settings, onRoad, booked, workshop] = await Promise.all([
    getSettings(),
    Trip.find({ vehicle: { $in: ids }, status: { $in: ON_ROAD } }).select('vehicle tripNumber').lean(),
    Trip.find({ vehicle: { $in: ids }, status: { $in: BOOKED }, expectedEndTime: { $gt: now } }).select('vehicle tripNumber').lean(),
    WorkOrder.find({ vehicle: { $in: ids }, status: { $in: OFF_ROAD_STATUSES } }).select('vehicle woNumber').lean(),
  ]);
  const by = (list, key = 'vehicle') => new Map(list.map((x) => [String(x[key]), x]));
  const onRoadBy = by(onRoad);
  const bookedBy = by(booked);
  const workshopBy = by(workshop);
  const warnKm = settings.maintenance.serviceDueWarningKm;

  return vehicles.map((v) => {
    const id = String(v._id);
    let liveStatus = 'available';
    let statusRef = null;
    if (!v.isActive) liveStatus = 'inactive';
    else if (workshopBy.has(id)) [liveStatus, statusRef] = ['under_maintenance', workshopBy.get(id).woNumber];
    else if (onRoadBy.has(id)) [liveStatus, statusRef] = ['on_trip', onRoadBy.get(id).tripNumber];
    else if (bookedBy.has(id)) [liveStatus, statusRef] = ['assigned', bookedBy.get(id).tripNumber];

    const docs = (v.documents || []).map((d) => ({ ...d, state: expiryState(d.expiryDate, settings.alertWindows) }));
    const serviceDue = v.nextServiceKm != null && v.currentOdometer >= v.nextServiceKm - warnKm;
    return {
      ...v,
      documents: docs,
      liveStatus,
      statusRef,
      serviceDue,
      serviceOverdue: v.nextServiceKm != null && v.currentOdometer >= v.nextServiceKm,
      documentsExpired: docs.filter((d) => d.state === 'expired').length,
      documentsExpiring: docs.filter((d) => d.state === 'expiring').length,
    };
  });
}

export async function withDriverStatus(drivers) {
  if (!drivers.length) return [];
  const ids = drivers.map((d) => d._id);
  const now = new Date();
  const [settings, onRoad, booked] = await Promise.all([
    getSettings(),
    Trip.find({ driver: { $in: ids }, status: { $in: ON_ROAD } }).select('driver tripNumber').lean(),
    Trip.find({ driver: { $in: ids }, status: { $in: BOOKED }, expectedEndTime: { $gt: now } }).select('driver tripNumber').lean(),
  ]);
  const onRoadBy = new Map(onRoad.map((t) => [String(t.driver), t]));
  const bookedBy = new Map(booked.map((t) => [String(t.driver), t]));

  return drivers.map((d) => {
    const id = String(d._id);
    let liveStatus = 'available';
    let statusRef = null;
    if (!d.isActive || d.status === 'inactive') liveStatus = 'inactive';
    else if (d.status === 'on_leave') liveStatus = 'on_leave';
    else if (onRoadBy.has(id)) [liveStatus, statusRef] = ['on_trip', onRoadBy.get(id).tripNumber];
    else if (bookedBy.has(id)) [liveStatus, statusRef] = ['assigned', bookedBy.get(id).tripNumber];
    return { ...d, liveStatus, statusRef, licenceState: expiryState(d.licenseExpiryDate, settings.alertWindows) };
  });
}
