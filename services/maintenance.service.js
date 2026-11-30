import WorkOrder, { OFF_ROAD_STATUSES, OPEN_STATUSES, PRIORITIES, WORK_ORDER_STATUS as WO } from '../models/WorkOrder.js';
import Vehicle from '../models/Vehicle.js';
import Trip from '../models/Trip.js';
import { nextCode } from '../models/Counter.js';
import AppError from '../utils/AppError.js';
import { buildPageMeta, escapeRegex, getPagination } from '../utils/pagination.js';
import { VEHICLE_STATUS } from '../utils/constants.js';
import { getSettings } from './settings.service.js';
import { createNotification, notifyPermission } from './notification.service.js';
import { dateRange } from '../utils/dateRange.js';

/*
 * Maintenance work orders.
 *   Requested --inspect--> Inspecting --start--> In Progress --complete--> Completed
 *   any open state --cancel--> Cancelled
 * While Inspecting / In Progress the vehicle is off the road (under maintenance),
 * so it cannot be assigned to trips. Completing releases it with a new
 * next-service threshold.
 */
const POPULATE = [
  { path: 'vehicle', select: 'registrationNumber name type currentOdometer nextServiceKm' },
  { path: 'requestedBy', select: 'name' },
  { path: 'assignedTo', select: 'name' },
  { path: 'completedBy', select: 'name' },
  { path: 'progress.by', select: 'name' },
];

async function load(id) {
  const wo = await WorkOrder.findById(id);
  if (!wo) throw new AppError('Work order not found.', 404);
  return wo;
}

function assertStatus(wo, allowed, action) {
  if (!allowed.includes(wo.status)) throw new AppError(`Cannot ${action} a work order that is ${wo.status}.`, 400);
}

function lines(data, wo) {
  if (data.labour !== undefined) {
    wo.labour = (data.labour || []).filter((l) => l?.description).map((l) => ({ description: l.description, hours: Number(l.hours) || 0, rate: Number(l.rate) || 0 }));
  }
  if (data.parts !== undefined) {
    wo.parts = (data.parts || []).filter((p) => p?.name).map((p) => ({ name: p.name, quantity: Number(p.quantity) || 0, unitCost: Number(p.unitCost) || 0 }));
  }
}

async function setVehicleState(vehicleId) {
  // Off the road while any off-road work order exists for it; otherwise back to available
  const offRoad = await WorkOrder.exists({ vehicle: vehicleId, status: { $in: OFF_ROAD_STATUSES } });
  const v = await Vehicle.findById(vehicleId);
  if (!v || !v.isActive) return;
  if (offRoad) v.status = VEHICLE_STATUS.UNDER_MAINTENANCE;
  else if (v.status === VEHICLE_STATUS.UNDER_MAINTENANCE) v.status = VEHICLE_STATUS.AVAILABLE;
  await v.save();
}

// ------------------------------------------------------------------ actions
export async function createWorkOrder(actor, data) {
  const settings = await getSettings();
  const vehicle = await Vehicle.findById(data.vehicle);
  if (!vehicle) throw new AppError('Vehicle not found.', 404);
  const type = settings.maintenanceTypes.find((t) => t.toLowerCase() === String(data.maintenanceType || '').toLowerCase());
  if (!type) throw new AppError(`Choose a maintenance type from: ${settings.maintenanceTypes.join(', ')}.`, 400);
  if (data.priority && !PRIORITIES.includes(data.priority)) throw new AppError(`Priority must be one of ${PRIORITIES.join(', ')}.`, 400);

  const wo = await WorkOrder.create({
    woNumber: await nextCode('WO'),
    vehicle: vehicle._id,
    requestType: data.requestType === 'Scheduled' ? 'Scheduled' : 'Reported issue',
    maintenanceType: type,
    priority: data.priority || 'Medium',
    title: data.title,
    symptoms: data.symptoms,
    scheduledDate: data.scheduledDate ? new Date(data.scheduledDate) : undefined,
    requestedBy: actor._id,
    progress: [{ note: 'Work request created', by: actor._id }],
  });
  await notifyPermission(
    'maintenance.work',
    { title: `New ${wo.priority} Work Request`, message: `${wo.woNumber} · ${vehicle.registrationNumber}: ${wo.title}`, type: 'work_order_requested', entityType: 'work_order', entityId: wo._id },
    { exclude: actor._id },
  );
  return wo;
}

export async function inspectWorkOrder(actor, id, data) {
  const wo = await load(id);
  assertStatus(wo, [WO.REQUESTED, WO.INSPECTING], 'inspect');
  const vehicle = await Vehicle.findById(wo.vehicle);
  const onTrip = await Trip.findOne({ vehicle: wo.vehicle, status: { $in: ['In Progress', 'Paused'] } }).select('tripNumber');
  if (onTrip) throw new AppError(`${vehicle.registrationNumber} is on trip ${onTrip.tripNumber}. Inspect it after the trip ends.`, 409);

  const odometer = Number(data.odometer);
  if (!Number.isFinite(odometer) || odometer < 0) throw new AppError('Enter the current odometer reading.', 400);
  if (odometer < vehicle.currentOdometer) throw new AppError(`Odometer can't be lower than the last reading (${vehicle.currentOdometer} km).`, 400);

  wo.odometer = odometer;
  if (data.symptoms !== undefined) wo.symptoms = data.symptoms;
  if (data.diagnosis !== undefined) wo.diagnosis = data.diagnosis;
  lines(data, wo);
  if (wo.status === WO.REQUESTED) wo.progress.push({ note: 'Inspection started – vehicle taken off the road', by: actor._id });
  wo.status = WO.INSPECTING;
  wo.assignedTo = wo.assignedTo || actor._id;
  await wo.save();

  vehicle.currentOdometer = odometer;
  await vehicle.save();
  await setVehicleState(wo.vehicle);
  return wo;
}

export async function updateEstimate(actor, id, data) {
  const wo = await load(id);
  assertStatus(wo, [WO.INSPECTING, WO.IN_PROGRESS], 'update the estimate of');
  lines(data, wo);
  if (data.diagnosis !== undefined) wo.diagnosis = data.diagnosis;
  wo.progress.push({ note: `Estimate updated`, by: actor._id });
  await wo.save();
  return wo;
}

export async function startWorkOrder(actor, id) {
  const wo = await load(id);
  assertStatus(wo, [WO.INSPECTING], 'start');
  if (!wo.diagnosis) throw new AppError('Record a diagnosis before starting the work.', 400);
  wo.status = WO.IN_PROGRESS;
  wo.startedAt = new Date();
  wo.progress.push({ note: 'Work started', by: actor._id });
  await wo.save();
  return wo;
}

export async function addProgress(actor, id, { note, parts }) {
  const wo = await load(id);
  assertStatus(wo, [WO.IN_PROGRESS], 'add progress to');
  if (!note?.trim()) throw new AppError('Progress note is required.', 400);
  if (parts) lines({ parts: [...wo.parts.map((p) => p.toObject()), ...parts] }, wo);
  wo.progress.push({ note: note.trim(), by: actor._id });
  await wo.save();
  return wo;
}

export async function completeWorkOrder(actor, id, data) {
  const wo = await load(id);
  assertStatus(wo, [WO.IN_PROGRESS], 'complete');
  const settings = await getSettings();
  const actualCost = Number(data.actualCost);
  if (!Number.isFinite(actualCost) || actualCost < 0) throw new AppError('Enter the actual cost.', 400);
  if (!data.serviceDetails?.trim()) throw new AppError('Describe the work that was done.', 400);

  const vehicle = await Vehicle.findById(wo.vehicle);
  const odo = Math.max(wo.odometer || 0, vehicle.currentOdometer || 0);
  const nextServiceKm = data.nextServiceKm != null && data.nextServiceKm !== '' ? Number(data.nextServiceKm) : odo + settings.maintenance.serviceIntervalKm;
  if (!Number.isFinite(nextServiceKm) || nextServiceKm <= odo) throw new AppError(`Next service must be above the current reading (${odo} km).`, 400);

  wo.actualCost = Math.round(actualCost * 100) / 100;
  wo.serviceDetails = data.serviceDetails.trim();
  wo.nextServiceKm = nextServiceKm;
  wo.status = WO.COMPLETED;
  wo.completedAt = new Date();
  wo.completedBy = actor._id;
  wo.progress.push({ note: `Completed – vehicle released. Next service at ${nextServiceKm} km`, by: actor._id });
  await wo.save();

  // Service history + next-due threshold, and release the vehicle
  vehicle.lastServiceDate = wo.completedAt;
  vehicle.lastServiceKm = odo;
  vehicle.nextServiceKm = nextServiceKm;
  vehicle.currentOdometer = odo;
  await vehicle.save();
  await setVehicleState(wo.vehicle);

  const payload = { title: 'Vehicle Ready', message: `${vehicle.registrationNumber} is back in service after ${wo.woNumber}.`, type: 'work_order_completed', entityType: 'work_order', entityId: wo._id };
  await notifyPermission('trips.assign', payload, { exclude: actor._id });
  await createNotification({ recipient: wo.requestedBy, ...payload });
  return wo;
}

export async function cancelWorkOrder(actor, id, { reason }) {
  const wo = await load(id);
  assertStatus(wo, OPEN_STATUSES, 'cancel');
  if (!reason?.trim()) throw new AppError('A cancellation reason is required.', 400);
  wo.status = WO.CANCELLED;
  wo.cancelReason = reason.trim();
  wo.progress.push({ note: `Cancelled: ${reason.trim()}`, by: actor._id });
  await wo.save();
  await setVehicleState(wo.vehicle);
  return wo;
}

// ------------------------------------------------------------------ queries
export async function listWorkOrders(query) {
  const { page, limit, skip } = getPagination(query);
  const filter = {};
  if (query.status === 'open') filter.status = { $in: OPEN_STATUSES };
  else if (query.status) filter.status = String(query.status);
  if (query.vehicle) filter.vehicle = query.vehicle;
  if (query.priority) filter.priority = String(query.priority);
  const requested = dateRange(query.from, query.to); // when the work was requested
  if (requested) filter.createdAt = requested;
  if (query.search) filter.$or = [{ woNumber: new RegExp(escapeRegex(String(query.search)), 'i') }, { title: new RegExp(escapeRegex(String(query.search)), 'i') }];

  const [items, total, byStatus] = await Promise.all([
    WorkOrder.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate(POPULATE).lean(),
    WorkOrder.countDocuments(filter),
    WorkOrder.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
  ]);
  return { items, meta: { ...buildPageMeta(total, page, limit), summary: Object.fromEntries(byStatus.map((s) => [s._id, s.count])) } };
}

export async function getWorkOrder(id) {
  const wo = await WorkOrder.findById(id).populate(POPULATE).lean();
  if (!wo) throw new AppError('Work order not found.', 404);
  return wo;
}

export { PRIORITIES };
