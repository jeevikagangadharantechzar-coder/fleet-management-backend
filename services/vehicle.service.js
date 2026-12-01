import Vehicle from '../models/Vehicle.js';
import Trip from '../models/Trip.js';
import WorkOrder from '../models/WorkOrder.js';
import Expense from '../models/Expense.js';
import AppError from '../utils/AppError.js';
import { buildPageMeta, escapeRegex, getPagination } from '../utils/pagination.js';
import { getSettings } from './settings.service.js';
import { withVehicleStatus } from './fleetStatus.service.js';
import { publicAttachments } from '../models/attachment.js';
import { ATTACHMENT_DIR, removeFiles } from '../middleware/upload.js';

// Plain object for API responses / audit (stored file names stay private)
const out = (v) => ({ ...v, attachments: publicAttachments(v.attachments) });

const FIELDS = ['registrationNumber', 'name', 'type', 'capacity', 'cargoCapacityKg', 'currentOdometer', 'nextServiceKm', 'notes', 'fuelEfficiencyKmpl'];

async function normalise(data, existing) {
  const settings = await getSettings();
  const out = {};
  for (const f of FIELDS) if (data[f] !== undefined) out[f] = data[f];

  if (out.type !== undefined) {
    const type = settings.vehicleTypes.find((t) => t.name.toLowerCase() === String(out.type).trim().toLowerCase());
    if (!type) throw new AppError(`Unknown vehicle type "${out.type}". Choose one from Settings → Vehicle types.`, 400);
    out.type = type.name;
    out.requiredLicenceClass = type.licenceClass || '';
  }
  if (out.currentOdometer !== undefined && existing && Number(out.currentOdometer) < existing.currentOdometer) {
    throw new AppError(`Odometer cannot go backwards (currently ${existing.currentOdometer} km).`, 400);
  }
  if (data.documents !== undefined) {
    out.documents = (data.documents || []).map((d) => {
      if (!settings.vehicleDocumentTypes.includes(d.documentType)) {
        throw new AppError(`Unknown document type "${d.documentType}". Configure it in Settings.`, 400);
      }
      if (!d.documentNumber || !d.expiryDate) throw new AppError('Each document needs a number and an expiry date.', 400);
      return { documentType: d.documentType, documentNumber: String(d.documentNumber).trim(), expiryDate: new Date(d.expiryDate) };
    });
  }
  // First service due one interval after the current reading, unless set explicitly
  if (!existing && out.nextServiceKm === undefined) {
    out.nextServiceKm = Number(out.currentOdometer || 0) + settings.maintenance.serviceIntervalKm;
  }
  return out;
}

export async function listVehicles(query) {
  const { page, limit, skip } = getPagination(query);
  const filter = {};
  if (query.search) {
    const rx = new RegExp(escapeRegex(String(query.search)), 'i');
    filter.$or = [{ registrationNumber: rx }, { name: rx }, { type: rx }];
  }
  if (query.type) filter.type = String(query.type);
  if (query.active === 'true') filter.isActive = true;
  if (query.active === 'false') filter.isActive = false;

  // Live status is derived, so status filtering happens after it is computed.
  let rows = await withVehicleStatus(await Vehicle.find(filter).select('-attachments.fileName').sort({ createdAt: -1, _id: -1 }) /* newest first */.lean());
  if (query.status) rows = rows.filter((v) => v.liveStatus === query.status);
  if (query.serviceDue === 'true') rows = rows.filter((v) => v.serviceDue);

  const summary = rows.reduce((acc, v) => ({ ...acc, [v.liveStatus]: (acc[v.liveStatus] || 0) + 1 }), {});
  return { items: rows.slice(skip, skip + limit), meta: { ...buildPageMeta(rows.length, page, limit), summary } };
}

export async function getVehicle(id) {
  const v = await Vehicle.findById(id).select('-attachments.fileName').lean();
  if (!v) throw new AppError('Vehicle not found.', 404);
  const [[withStatus], trips, workOrders, cost] = await Promise.all([
    withVehicleStatus([v]),
    Trip.find({ vehicle: id }).sort({ scheduledStartTime: -1 }).limit(10).select('tripNumber tripTitle status scheduledStartTime totalDistance').lean(),
    WorkOrder.find({ vehicle: id }).sort({ createdAt: -1 }).limit(10).select('woNumber title status maintenanceType actualCost estimate completedAt createdAt').lean(),
    Expense.aggregate([{ $match: { vehicle: v._id, status: { $in: ['Approved', 'Paid'] } } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
  ]);
  return { ...withStatus, recentTrips: trips, workOrders, approvedExpenses: cost[0]?.total || 0 };
}

export async function createVehicle(actor, data) {
  const doc = await normalise(data, null);
  try {
    const v = await Vehicle.create({ ...doc, status: 'available', isActive: true, createdBy: actor._id, updatedBy: actor._id });
    return v.toObject();
  } catch (err) {
    if (err.code === 11000) throw new AppError('A vehicle with this registration number already exists.', 409);
    throw err;
  }
}

export async function updateVehicle(actor, id, data) {
  const v = await Vehicle.findById(id);
  if (!v) throw new AppError('Vehicle not found.', 404);
  const before = out(v.toObject());
  Object.assign(v, await normalise(data, v));
  v.updatedBy = actor._id;
  try {
    await v.save();
  } catch (err) {
    if (err.code === 11000) throw new AppError('A vehicle with this registration number already exists.', 409);
    throw err;
  }
  return { before, after: out(v.toObject()) };
}

export async function setVehicleActive(actor, id, isActive) {
  const v = await Vehicle.findById(id);
  if (!v) throw new AppError('Vehicle not found.', 404);
  if (!isActive) {
    const active = await Trip.findOne({ vehicle: id, status: { $in: ['Assigned', 'Accepted', 'In Progress', 'Paused'] } }).select('tripNumber');
    if (active) throw new AppError(`Vehicle is on trip ${active.tripNumber}. Reassign or finish it first.`, 409);
  }
  v.isActive = isActive;
  v.status = isActive ? 'available' : 'inactive';
  v.updatedBy = actor._id;
  await v.save();
  return out(v.toObject());
}

export async function deleteVehicle(id) {
  const v = await Vehicle.findById(id);
  if (!v) throw new AppError('Vehicle not found.', 404);
  const [trips, wos, exps] = await Promise.all([Trip.countDocuments({ vehicle: id }), WorkOrder.countDocuments({ vehicle: id }), Expense.countDocuments({ vehicle: id })]);
  if (trips || wos || exps) {
    throw new AppError('This vehicle has trip, maintenance or expense history and cannot be deleted. Deactivate it instead.', 409);
  }
  await v.deleteOne();
  removeFiles(ATTACHMENT_DIR, (v.attachments || []).map((a) => a.fileName));
  return out(v.toObject());
}
