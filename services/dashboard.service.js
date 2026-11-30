import User from '../models/User.js';
import Vehicle from '../models/Vehicle.js';
import Driver from '../models/Driver.js';
import Trip from '../models/Trip.js';
import Expense from '../models/Expense.js';
import WorkOrder, { OPEN_STATUSES } from '../models/WorkOrder.js';
import { userCan } from '../middleware/permission.js';
import { getRoleName } from '../utils/roleCache.js';
import { TRIP_STATUS, VEHICLE_STATUS } from '../utils/constants.js';
import { withDriverStatus, withVehicleStatus } from './fleetStatus.service.js';
import { getSettings } from './settings.service.js';

/*
 * Fleet overview dashboard (permission: dashboard.overview).
 * Every number is computed from the real records at request time; vehicle and
 * driver states are the LIVE states derived from trips and work orders, so
 * totals always equal the sum of their parts.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEZONE = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const ACTIVE_TRIP_STATUSES = [TRIP_STATUS.ASSIGNED, TRIP_STATUS.ACCEPTED, TRIP_STATUS.IN_PROGRESS, TRIP_STATUS.PAUSED];
const COUNTED_EXPENSES = ['Approved', 'Paid'];

function startOfDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function dayKey(date) {
  // YYYY-MM-DD in the server's timezone (matches $dateToString below).
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE }).format(date);
}

async function liveFleet() {
  const [vehicles, drivers] = await Promise.all([
    withVehicleStatus(await Vehicle.find().lean()),
    withDriverStatus(await Driver.find().lean()),
  ]);
  return { vehicles, drivers };
}

async function getKpis({ vehicles, drivers }) {
  const [activeTrips, inProgressTrips, pendingTrips, pendingExpenses] = await Promise.all([
    Trip.countDocuments({ status: { $in: ACTIVE_TRIP_STATUSES } }),
    Trip.countDocuments({ status: { $in: [TRIP_STATUS.IN_PROGRESS, TRIP_STATUS.PAUSED] } }),
    Trip.countDocuments({ status: TRIP_STATUS.PENDING_APPROVAL }),
    Expense.countDocuments({ status: 'Pending' }),
  ]);
  const active = vehicles.filter((v) => v.liveStatus !== 'inactive');
  const underMaintenance = vehicles.filter((v) => v.liveStatus === 'under_maintenance').length;
  const serviceDueSoon = active.filter((v) => v.serviceDue && v.liveStatus !== 'under_maintenance').length;

  return {
    totalVehicles: active.length,
    availableVehicles: vehicles.filter((v) => v.liveStatus === 'available').length,
    activeTrips,
    inProgressTrips,
    totalDrivers: drivers.filter((d) => d.liveStatus !== 'inactive').length,
    availableDrivers: drivers.filter((d) => d.liveStatus === 'available' && d.licenceState !== 'expired').length,
    maintenanceAlerts: underMaintenance + serviceDueSoon,
    underMaintenance,
    serviceDueSoon,
    pendingApprovals: pendingTrips + pendingExpenses,
    pendingTrips,
    pendingExpenses,
  };
}

function getFleetStatus({ vehicles }) {
  const counts = vehicles.reduce((acc, v) => ({ ...acc, [v.liveStatus]: (acc[v.liveStatus] || 0) + 1 }), {});
  // Always return every status (zeros included) in a fixed order.
  return Object.values(VEHICLE_STATUS).map((status) => ({ status, count: counts[status] || 0 }));
}

async function getTripActivity(days = 7) {
  const start = startOfDay(new Date(Date.now() - (days - 1) * DAY_MS));
  const groupByDay = (field) => [
    { $match: { [field]: { $gte: start } } },
    { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: `$${field}`, timezone: TIMEZONE } }, count: { $sum: 1 } } },
  ];
  const [created, completed] = await Promise.all([Trip.aggregate(groupByDay('createdAt')), Trip.aggregate(groupByDay('completedAt'))]);
  const createdMap = Object.fromEntries(created.map((r) => [r._id, r.count]));
  const completedMap = Object.fromEntries(completed.map((r) => [r._id, r.count]));

  return Array.from({ length: days }, (_, i) => {
    const date = new Date(start.getTime() + i * DAY_MS);
    const key = dayKey(date);
    return { date: key, created: createdMap[key] || 0, completed: completedMap[key] || 0 };
  });
}

async function getMonthlyExpenses(months = 6) {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() - (months - 1), 1);
  const rows = await Expense.aggregate([
    { $match: { status: { $in: COUNTED_EXPENSES }, expenseDate: { $gte: start } } },
    { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$expenseDate', timezone: TIMEZONE } }, total: { $sum: '$amount' } } },
  ]);
  const totals = Object.fromEntries(rows.map((r) => [r._id, r.total]));
  return Array.from({ length: months }, (_, i) => {
    const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    return { month: key, total: Math.round((totals[key] || 0) * 100) / 100 };
  });
}

async function getRecentTrips(limit = 6) {
  const trips = await Trip.find()
    .sort({ createdAt: -1 })
    .limit(limit)
    .populate('vehicle', 'registrationNumber name')
    .populate('driver', 'fullName')
    .select('tripNumber pickupLocation destination scheduledStartTime status vehicle driver createdAt')
    .lean();
  return trips.map(({ scheduledStartTime, ...t }) => ({ ...t, scheduledAt: scheduledStartTime }));
}

async function getUpcomingMaintenance(limit = 5) {
  const list = await WorkOrder.find({ status: { $in: OPEN_STATUSES } })
    .sort({ scheduledDate: 1, createdAt: 1 })
    .limit(limit)
    .populate('vehicle', 'registrationNumber name')
    .select('woNumber maintenanceType status scheduledDate createdAt vehicle')
    .lean();
  return list.map((w) => ({ ...w, scheduledDate: w.scheduledDate || w.createdAt }));
}

// Vehicle documents + driving licences expiring within the largest alert window (or expired)
async function getDocumentAlerts(limit = 5) {
  const { alertWindows } = await getSettings();
  const horizon = new Date(Date.now() + Math.max(...alertWindows) * DAY_MS);
  const [vehicles, drivers] = await Promise.all([
    Vehicle.find({ isActive: true, 'documents.expiryDate': { $lte: horizon } }).select('registrationNumber documents').lean(),
    Driver.find({ isActive: true, licenseExpiryDate: { $lte: horizon } }).select('fullName licenseNumber licenseExpiryDate').lean(),
  ]);
  const items = [
    ...vehicles.flatMap((v) =>
      v.documents
        .filter((d) => new Date(d.expiryDate) <= horizon)
        .map((d) => ({ _id: `${v._id}-${d.documentType}`, documentType: d.documentType, documentNumber: d.documentNumber, expiryDate: d.expiryDate, vehicle: { registrationNumber: v.registrationNumber } })),
    ),
    ...drivers.map((d) => ({ _id: `${d._id}-licence`, documentType: 'driving_licence', documentNumber: d.licenseNumber, expiryDate: d.licenseExpiryDate, driver: { fullName: d.fullName } })),
  ];
  return items.sort((a, b) => new Date(a.expiryDate) - new Date(b.expiryDate)).slice(0, limit);
}

// Real user events until the Audit Log module (Phase 8) records everything.
export async function getRecentActivity(limit = 6) {
  const [created, logins] = await Promise.all([
    User.find().sort({ createdAt: -1 }).limit(limit).populate('createdBy', 'name').lean(),
    User.find({ lastLoginAt: { $ne: null } }).sort({ lastLoginAt: -1 }).limit(limit).lean(),
  ]);

  const events = [
    ...created.map((u) => ({
      id: `created-${u._id}`,
      type: 'user_created',
      actor: u.createdBy?.name || 'System',
      subject: u.name,
      role: u.role,
      roleName: getRoleName(u.role),
      at: u.createdAt,
    })),
    ...logins.map((u) => ({
      id: `login-${u._id}`,
      type: 'user_login',
      actor: u.name,
      role: u.role,
      roleName: getRoleName(u.role),
      at: u.lastLoginAt,
    })),
  ];

  return events.sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, limit);
}

async function getSystemSummary() {
  const [totalUsers, activeUsers] = await Promise.all([
    User.countDocuments(),
    User.countDocuments({ isActive: true }),
  ]);
  return { totalUsers, activeUsers };
}

export async function getOverview(user) {
  const isAdmin = userCan(user, 'dashboard.admin');
  const fleet = liveFleet();

  const [kpis, fleetStatus, tripActivity, monthlyExpenses, recentTrips, upcomingMaintenance, documentAlerts, activity, system] =
    await Promise.all([
      fleet.then(getKpis),
      fleet.then(getFleetStatus),
      getTripActivity(),
      getMonthlyExpenses(),
      getRecentTrips(),
      getUpcomingMaintenance(),
      getDocumentAlerts(),
      isAdmin ? getRecentActivity() : null,
      isAdmin ? getSystemSummary() : null,
    ]);

  return {
    generatedAt: new Date().toISOString(),
    kpis,
    fleetStatus,
    tripActivity,
    monthlyExpenses,
    recentTrips,
    upcomingMaintenance,
    documentAlerts,
    recentActivity: activity,
    system,
  };
}
