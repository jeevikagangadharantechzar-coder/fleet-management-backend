import Driver from '../models/Driver.js';
import User from '../models/User.js';
import Trip from '../models/Trip.js';
import AppError from '../utils/AppError.js';
import { buildPageMeta, escapeRegex, getPagination } from '../utils/pagination.js';
import { getSettings } from './settings.service.js';
import { withDriverStatus } from './fleetStatus.service.js';
import { publicAttachments } from '../models/attachment.js';
import { ATTACHMENT_DIR, removeFiles } from '../middleware/upload.js';

// Plain object for API responses / audit (stored file names stay private)
const out = (d) => ({ ...d, attachments: publicAttachments(d.attachments) });

async function normalise(data) {
  const settings = await getSettings();
  const out = {};
  // Required fields: an empty value means "not provided" (keep the saved value / use the default).
  for (const f of ['fullName', 'phone', 'licenseNumber', 'licenseExpiryDate']) {
    if (data[f] !== undefined && String(data[f]).trim() !== '') out[f] = typeof data[f] === 'string' ? data[f].trim() : data[f];
  }
  // Optional free-text fields: an empty value clears them.
  for (const f of ['address', 'emergencyContact', 'notes']) {
    if (data[f] !== undefined) out[f] = data[f];
  }
  if (out.licenseExpiryDate !== undefined) out.licenseExpiryDate = new Date(out.licenseExpiryDate);
  if (data.licenseClass !== undefined) {
    const classes = [...new Set((data.licenseClass || []).map((c) => String(c).trim().toUpperCase()))];
    const unknown = classes.filter((c) => !settings.licenceClasses.includes(c));
    if (unknown.length) throw new AppError(`Unknown licence class: ${unknown.join(', ')}. Configure classes in Settings.`, 400);
    if (!classes.length) throw new AppError('Select at least one licence class.', 400);
    out.licenseClass = classes;
  }
  if (data.status !== undefined) {
    // Only availability that a person decides; "on trip" is always derived from trips.
    if (!['available', 'on_leave'].includes(data.status)) throw new AppError('Status can be set to available or on leave.', 400);
    out.status = data.status;
  }
  return out;
}

export async function listDrivers(query) {
  const { page, limit, skip } = getPagination(query);
  const filter = {};
  if (query.search) {
    const rx = new RegExp(escapeRegex(String(query.search)), 'i');
    filter.$or = [{ fullName: rx }, { phone: rx }, { licenseNumber: rx }];
  }
  if (query.active === 'true') filter.isActive = true;
  if (query.active === 'false') filter.isActive = false;

  let rows = await withDriverStatus(await Driver.find(filter).select('-attachments.fileName').populate('user', 'name email isActive').sort({ createdAt: -1, _id: -1 }) /* newest first */.lean());
  if (query.status) rows = rows.filter((d) => d.liveStatus === query.status);
  if (query.licence) rows = rows.filter((d) => d.licenceState === query.licence);
  const summary = rows.reduce((acc, d) => ({ ...acc, [d.liveStatus]: (acc[d.liveStatus] || 0) + 1 }), {});
  return { items: rows.slice(skip, skip + limit), meta: { ...buildPageMeta(rows.length, page, limit), summary } };
}

export async function getDriver(id) {
  const d = await Driver.findById(id).select('-attachments.fileName').populate('user', 'name email phone isActive').lean();
  if (!d) throw new AppError('Driver not found.', 404);
  const [[withStatus], trips, stats] = await Promise.all([
    withDriverStatus([d]),
    Trip.find({ driver: id }).sort({ scheduledStartTime: -1 }).limit(10).select('tripNumber tripTitle status scheduledStartTime totalDistance').lean(),
    Trip.aggregate([{ $match: { driver: d._id, status: { $in: ['Completed', 'Closed'] } } }, { $group: { _id: null, trips: { $sum: 1 }, km: { $sum: '$totalDistance' } } }]),
  ]);
  return { ...withStatus, recentTrips: trips, completedTrips: stats[0]?.trips || 0, totalKm: stats[0]?.km || 0 };
}

// Active users that are not yet linked to a driver profile (for the "link user" dropdown)
export async function linkableUsers() {
  const linked = await Driver.distinct('user');
  return User.find({ _id: { $nin: linked }, isActive: true }).select('name email phone role').sort({ createdAt: -1, _id: -1 }) /* newest user first */.lean();
}

export async function createDriver(actor, data) {
  const user = await User.findById(data.user);
  if (!user || !user.isActive) throw new AppError('Select an active user account to link this driver to.', 400);
  if (await Driver.exists({ user: user._id })) throw new AppError('This user is already registered as a driver.', 409);

  const doc = await normalise(data);
  if (!(doc.phone || user.phone)) throw new AppError('A phone number is required for the driver.', 400);
  try {
    const d = await Driver.create({
      fullName: user.name,
      phone: user.phone || '',
      ...doc,
      user: user._id,
      status: doc.status || 'available',
      isActive: true,
      createdBy: actor._id,
      updatedBy: actor._id,
    });
    return d.toObject();
  } catch (err) {
    if (err.code === 11000) throw new AppError('A driver with this licence number already exists.', 409);
    throw err;
  }
}

export async function updateDriver(actor, id, data) {
  const d = await Driver.findById(id);
  if (!d) throw new AppError('Driver not found.', 404);
  const before = out(d.toObject());
  Object.assign(d, await normalise(data));
  d.updatedBy = actor._id;
  try {
    await d.save();
  } catch (err) {
    if (err.code === 11000) throw new AppError('A driver with this licence number already exists.', 409);
    throw err;
  }
  return { before, after: out(d.toObject()) };
}

export async function setDriverActive(actor, id, isActive) {
  const d = await Driver.findById(id);
  if (!d) throw new AppError('Driver not found.', 404);
  if (!isActive) {
    const active = await Trip.findOne({ driver: id, status: { $in: ['Assigned', 'Accepted', 'In Progress', 'Paused'] } }).select('tripNumber');
    if (active) throw new AppError(`Driver is on trip ${active.tripNumber}. Reassign or finish it first.`, 409);
  }
  d.isActive = isActive;
  d.updatedBy = actor._id;
  await d.save();
  return out(d.toObject());
}

export async function deleteDriver(id) {
  const d = await Driver.findById(id);
  if (!d) throw new AppError('Driver not found.', 404);
  if (await Trip.exists({ driver: id })) throw new AppError('This driver has trip history and cannot be deleted. Deactivate instead.', 409);
  await d.deleteOne();
  removeFiles(ATTACHMENT_DIR, (d.attachments || []).map((a) => a.fileName));
  return out(d.toObject());
}
