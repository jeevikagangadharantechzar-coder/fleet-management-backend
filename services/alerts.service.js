import Vehicle from '../models/Vehicle.js';
import Driver from '../models/Driver.js';
import Notification from '../models/Notification.js';
import { getSettings } from './settings.service.js';
import { notifyPermission } from './notification.service.js';

/*
 * Compliance alerts (service due, licence and document expiry).
 * Windows come from Settings.alertWindows (e.g. 30/15/7 days). Each alert is
 * sent once per item per window (de-duplicated by its type code).
 */
const DAY = 24 * 3600 * 1000;

async function sendOnce(type, entityId, permission, payload) {
  if (await Notification.exists({ type, entityId })) return false;
  await notifyPermission(permission, { ...payload, type, entityId });
  return true;
}

function windowFor(days, windows) {
  // Smallest configured window that the item has entered, e.g. 12 days left → 15
  return [...windows].sort((a, b) => a - b).find((w) => days <= w);
}

export async function checkServiceDue(vehicleId) {
  const { maintenance } = await getSettings();
  const v = await Vehicle.findById(vehicleId).lean();
  if (!v || v.nextServiceKm == null || v.currentOdometer < v.nextServiceKm - maintenance.serviceDueWarningKm) return;
  const overdue = v.currentOdometer >= v.nextServiceKm;
  await sendOnce(`service_due_${v.nextServiceKm}${overdue ? '_overdue' : ''}`, v._id, 'maintenance.request', {
    title: overdue ? 'Service Overdue' : 'Service Due Soon',
    message: `${v.registrationNumber} is at ${v.currentOdometer} km; next service at ${v.nextServiceKm} km.`,
    entityType: 'vehicle',
    link: '/vehicles',
  });
}

export async function runExpiryScan() {
  const { alertWindows } = await getSettings();
  const horizon = new Date(Date.now() + Math.max(...alertWindows) * DAY);
  let sent = 0;

  const drivers = await Driver.find({ isActive: true, licenseExpiryDate: { $lte: horizon } }).select('fullName licenseExpiryDate').lean();
  for (const d of drivers) {
    const days = Math.ceil((new Date(d.licenseExpiryDate) - Date.now()) / DAY);
    const w = days < 0 ? 'expired' : windowFor(days, alertWindows);
    if (w === undefined) continue;
    const ok = await sendOnce(`licence_expiry_${w}_${new Date(d.licenseExpiryDate).toISOString().slice(0, 10)}`, d._id, 'drivers.edit', {
      title: days < 0 ? 'Driving Licence Expired' : 'Driving Licence Expiring',
      message: days < 0 ? `${d.fullName}'s licence expired ${-days} day(s) ago. They cannot be assigned to trips.` : `${d.fullName}'s licence expires in ${days} day(s).`,
      entityType: 'driver',
      link: '/drivers',
    });
    if (ok) sent += 1;
  }

  const vehicles = await Vehicle.find({ isActive: true, 'documents.expiryDate': { $lte: horizon } }).select('registrationNumber documents').lean();
  for (const v of vehicles) {
    for (const doc of v.documents.filter((x) => new Date(x.expiryDate) <= horizon)) {
      const days = Math.ceil((new Date(doc.expiryDate) - Date.now()) / DAY);
      const w = days < 0 ? 'expired' : windowFor(days, alertWindows);
      if (w === undefined) continue;
      const ok = await sendOnce(`document_expiry_${doc.documentType}_${w}_${new Date(doc.expiryDate).toISOString().slice(0, 10)}`, v._id, 'vehicles.edit', {
        title: days < 0 ? 'Vehicle Document Expired' : 'Vehicle Document Expiring',
        message: `${v.registrationNumber}: ${doc.documentType} ${days < 0 ? `expired ${-days} day(s) ago` : `expires in ${days} day(s)`}.`,
        entityType: 'vehicle',
        link: '/vehicles',
      });
      if (ok) sent += 1;
    }
  }
  return sent;
}

// Runs the scan at start-up and then every 6 hours.
export function startAlertJobs() {
  const run = () => runExpiryScan().catch((err) => console.error('Expiry scan failed:', err.message));
  setTimeout(run, 10 * 1000).unref();
  setInterval(run, 6 * 3600 * 1000).unref();
}
