import Settings from '../models/Settings.js';
import AppError from '../utils/AppError.js';
import { recordAudit } from './audit.service.js';

let cache = null; // single document, re-read after every save

export async function getSettings() {
  if (cache) return cache;
  const doc = await Settings.findOneAndUpdate({ _id: 'company' }, { $setOnInsert: { _id: 'company' } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }).lean();
  cache = doc;
  return doc;
}

const cleanList = (list) => [...new Set((list || []).map((v) => String(v).trim()).filter(Boolean))];

export async function updateSettings(actor, data, meta = {}) {
  const before = await getSettings();
  const set = {};

  if (data.company) {
    for (const k of ['name', 'email', 'phone', 'address', 'currency']) {
      if (data.company[k] !== undefined) set[`company.${k}`] = data.company[k];
    }
  }
  for (const k of ['licenceClasses', 'vehicleDocumentTypes', 'expenseCategories', 'maintenanceTypes']) {
    if (data[k] !== undefined) {
      const list = cleanList(data[k]);
      if (!list.length) throw new AppError('Option lists cannot be empty.', 400);
      set[k] = k === 'licenceClasses' ? list.map((v) => v.toUpperCase()) : list;
    }
  }
  if (data.vehicleTypes !== undefined) {
    const seen = new Set();
    const types = (data.vehicleTypes || [])
      .map((t) => ({ name: String(t.name || '').trim(), licenceClass: String(t.licenceClass || '').trim().toUpperCase() }))
      .filter((t) => t.name && !seen.has(t.name.toLowerCase()) && seen.add(t.name.toLowerCase()));
    if (!types.length) throw new AppError('At least one vehicle type is required.', 400);
    set.vehicleTypes = types;
  }
  if (data.alertWindows !== undefined) {
    const days = [...new Set(data.alertWindows.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n <= 365))].sort((a, b) => b - a);
    if (!days.length) throw new AppError('Add at least one alert window (days).', 400);
    set.alertWindows = days;
  }
  if (data.trips?.requireApproval !== undefined) set['trips.requireApproval'] = !!data.trips.requireApproval;
  for (const [group, keys] of Object.entries({ expenses: ['receiptRequired', 'highValueThreshold', 'maxReceiptMb'], maintenance: ['serviceIntervalKm', 'serviceDueWarningKm'] })) {
    for (const k of keys) {
      if (data[group]?.[k] !== undefined) set[`${group}.${k}`] = data[group][k];
    }
  }
  set.updatedBy = actor._id;

  const after = await Settings.findOneAndUpdate({ _id: 'company' }, { $set: set }, { returnDocument: 'after', runValidators: true }).lean();
  cache = after;
  await recordAudit({ actor, action: 'settings.update', entityType: 'settings', entityId: null, before, after, ip: meta.ip });
  return after;
}

export function invalidateSettingsCache() {
  cache = null;
}
