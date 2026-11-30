import Trip from '../models/Trip.js';
import Driver from '../models/Driver.js';
import User from '../models/User.js';
import Role from '../models/Role.js';
import Vehicle from '../models/Vehicle.js';
import Expense from '../models/Expense.js';
import WorkOrder, { OFF_ROAD_STATUSES } from '../models/WorkOrder.js';
import { withVehicleStatus } from './fleetStatus.service.js';
import { getSettings } from './settings.service.js';
import { TRIP_STATUS } from '../utils/constants.js';
import { getAvailableDrivers, getAvailableVehicles } from './availability.service.js';
import { getRecentActivity } from './dashboard.service.js';
import { getRoleName } from '../utils/roleCache.js';

/*
 * Per-area dashboards. Each is unlocked by its own permission
 * (dashboard.admin / dashboard.dispatch / dashboard.driver) and every figure
 * is counted live from the source collections on each request.
 */

const ACTIVE = [TRIP_STATUS.ASSIGNED, TRIP_STATUS.ACCEPTED, TRIP_STATUS.IN_PROGRESS, TRIP_STATUS.PAUSED];
const ON_ROAD = [TRIP_STATUS.IN_PROGRESS, TRIP_STATUS.PAUSED];
const NEEDS_ASSIGNMENT = [TRIP_STATUS.REQUESTED];

function todayRange() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start, end };
}

const tripCard = (t) => ({
  _id: t._id,
  tripNumber: t.tripNumber,
  tripTitle: t.tripTitle,
  customerName: t.customerName,
  pickupLocation: t.pickupLocation,
  destination: t.destination,
  scheduledStartTime: t.scheduledStartTime,
  expectedEndTime: t.expectedEndTime,
  status: t.status,
  vehicle: t.vehicle ? { registrationNumber: t.vehicle.registrationNumber, name: t.vehicle.name } : null,
  driver: t.driver ? { fullName: t.driver.fullName } : null,
});

// Counts trips per status in one aggregation; every status present in the DB is returned.
async function tripStatusCounts(match = {}) {
  const rows = await Trip.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 } } }]);
  const byStatus = Object.fromEntries(rows.map((r) => [r._id, r.count]));
  const total = rows.reduce((s, r) => s + r.count, 0);
  return { total, byStatus };
}

export async function getAdminDashboard() {
  const [totalUsers, activeUsers, roles, byRole, trips, activity] = await Promise.all([
    User.countDocuments(),
    User.countDocuments({ isActive: true }),
    Role.find().select('key name isSystem permissions').lean(),
    User.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]),
    tripStatusCounts(),
    getRecentActivity(8),
  ]);
  const countOf = new Map(byRole.map((r) => [r._id, r.count]));

  return {
    generatedAt: new Date().toISOString(),
    users: { total: totalUsers, active: activeUsers, inactive: totalUsers - activeUsers },
    roles: {
      total: roles.length,
      custom: roles.filter((r) => !r.isSystem).length,
      // Roles that exist but have no permissions granted yet
      withoutPermissions: roles.filter((r) => r.key !== 'super_admin' && !r.permissions.length).length,
      list: roles
        .map((r) => ({ key: r.key, name: r.name, users: countOf.get(r.key) || 0, permissions: r.permissions.length }))
        .sort((a, b) => b.users - a.users),
    },
    trips: {
      ...trips,
      active: ACTIVE.reduce((s, k) => s + (trips.byStatus[k] || 0), 0),
      pendingApproval: trips.byStatus[TRIP_STATUS.PENDING_APPROVAL] || 0,
    },
    recentActivity: activity.map((e) => ({ ...e, roleName: e.roleName || getRoleName(e.role) })),
  };
}

export async function getDispatchDashboard() {
  const { start, end } = todayRange();
  const now = new Date();

  const [todayTrips, unassigned, assigned, onRoad, vehicles, drivers] = await Promise.all([
    Trip.find({ scheduledStartTime: { $gte: start, $lt: end } })
      .populate('vehicle', 'registrationNumber name')
      .populate('driver', 'fullName')
      .sort({ scheduledStartTime: 1 })
      .lean(),
    Trip.find({ status: { $in: NEEDS_ASSIGNMENT }, $or: [{ vehicle: null }, { driver: null }] })
      .sort({ scheduledStartTime: 1 })
      .limit(8)
      .lean(),
    Trip.countDocuments({ status: { $in: [TRIP_STATUS.ASSIGNED, TRIP_STATUS.ACCEPTED] } }),
    Trip.countDocuments({ status: { $in: ON_ROAD } }),
    // Free for the rest of today, from real trip + maintenance/document state
    getAvailableVehicles(now, end),
    getAvailableDrivers(now, end),
  ]);
  const unassignedTotal = await Trip.countDocuments({ status: { $in: NEEDS_ASSIGNMENT }, $or: [{ vehicle: null }, { driver: null }] });

  return {
    generatedAt: now.toISOString(),
    kpis: {
      tripsToday: todayTrips.length,
      unassigned: unassignedTotal,
      assigned,
      onRoad,
      availableVehicles: vehicles.length,
      availableDrivers: drivers.length,
    },
    todaySchedule: todayTrips.map(tripCard),
    unassigned: unassigned.map(tripCard),
  };
}

export async function getDriverDashboard(user) {
  const driver = await Driver.findOne({ user: user._id }).lean();
  if (!driver) {
    // The user has the driver dashboard but no driver profile linked yet
    return { generatedAt: new Date().toISOString(), linked: false };
  }

  const { start, end } = todayRange();
  const mine = { driver: driver._id };
  const [counts, completedToday, active, upcoming, pending] = await Promise.all([
    tripStatusCounts(mine),
    Trip.countDocuments({ ...mine, status: TRIP_STATUS.COMPLETED, actualEndTime: { $gte: start, $lt: end } }),
    Trip.findOne({ ...mine, status: { $in: ON_ROAD } }).populate('vehicle', 'registrationNumber name').lean(),
    Trip.find({ ...mine, status: TRIP_STATUS.ACCEPTED, scheduledStartTime: { $gte: start } })
      .populate('vehicle', 'registrationNumber name')
      .sort({ scheduledStartTime: 1 })
      .limit(6)
      .lean(),
    Trip.find({ ...mine, status: TRIP_STATUS.ASSIGNED }).populate('vehicle', 'registrationNumber name').sort({ scheduledStartTime: 1 }).lean(),
  ]);

  return {
    generatedAt: new Date().toISOString(),
    linked: true,
    driver: { fullName: driver.fullName, licenseNumber: driver.licenseNumber, licenseExpiryDate: driver.licenseExpiryDate, status: driver.status },
    kpis: {
      pendingAcceptance: counts.byStatus[TRIP_STATUS.ASSIGNED] || 0,
      upcoming: counts.byStatus[TRIP_STATUS.ACCEPTED] || 0,
      active: ON_ROAD.reduce((s, k) => s + (counts.byStatus[k] || 0), 0),
      completedToday,
      completedTotal: counts.byStatus[TRIP_STATUS.COMPLETED] || 0,
    },
    activeTrip: active ? tripCard(active) : null,
    pending: pending.map(tripCard),
    upcoming: upcoming.map(tripCard),
  };
}

export async function getFinanceDashboard() {
  const { start, end } = todayRange();
  const monthStart = new Date(start.getFullYear(), start.getMonth(), 1);
  const sumBy = (match) => Expense.aggregate([{ $match: match }, { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$amount' } } }]).then((r) => ({ count: r[0]?.count || 0, amount: Math.round((r[0]?.amount || 0) * 100) / 100 }));
  const [settings, pending, approvedToday, month, returned, awaitingPayment, unreconciled, queue, byCategory] = await Promise.all([
    getSettings(),
    sumBy({ status: 'Pending' }),
    sumBy({ status: { $in: ['Approved', 'Paid'] }, reviewedAt: { $gte: start, $lt: end } }),
    sumBy({ status: { $in: ['Approved', 'Paid'] }, expenseDate: { $gte: monthStart } }),
    sumBy({ status: 'Returned' }),
    sumBy({ status: 'Approved' }),
    sumBy({ status: 'Paid', reconciled: false }),
    Expense.find({ status: 'Pending' }).sort({ createdAt: 1 }).limit(8).populate('trip', 'tripNumber').populate('submittedBy', 'name').lean(),
    Expense.aggregate([{ $match: { status: { $in: ['Approved', 'Paid'] }, expenseDate: { $gte: monthStart } } }, { $group: { _id: '$category', amount: { $sum: '$amount' }, count: { $sum: 1 } } }, { $sort: { amount: -1 } }]),
  ]);
  return {
    generatedAt: new Date().toISOString(),
    currency: settings.company.currency,
    highValueThreshold: settings.expenses.highValueThreshold,
    kpis: { pending, approvedToday, month, returned, awaitingPayment, unreconciled },
    queue: queue.map((e) => ({ _id: e._id, expenseNumber: e.expenseNumber, category: e.category, amount: e.amount, currency: e.currency, isHighValue: e.isHighValue, hasReceipt: !!(e.attachments?.length || e.receipt?.fileName), trip: e.trip?.tripNumber, submittedBy: e.submittedBy?.name, createdAt: e.createdAt })),
    byCategory: byCategory.map((c) => ({ category: c._id, amount: Math.round(c.amount * 100) / 100, count: c.count })),
  };
}

export async function getMaintenanceDashboard() {
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const [requested, inService, completedMonth, costMonth, queue, vehicles] = await Promise.all([
    WorkOrder.countDocuments({ status: 'Requested' }),
    WorkOrder.countDocuments({ status: { $in: OFF_ROAD_STATUSES } }),
    WorkOrder.countDocuments({ status: 'Completed', completedAt: { $gte: monthStart } }),
    WorkOrder.aggregate([{ $match: { status: 'Completed', completedAt: { $gte: monthStart } } }, { $group: { _id: null, total: { $sum: '$actualCost' } } }]),
    WorkOrder.find({ status: { $in: ['Requested', ...OFF_ROAD_STATUSES] } })
      .sort({ priority: -1, createdAt: 1 })
      .limit(10)
      .populate('vehicle', 'registrationNumber name')
      .lean(),
    withVehicleStatus(await Vehicle.find({ isActive: true }).lean()),
  ]);
  const due = vehicles.filter((v) => v.serviceDue && v.liveStatus !== 'under_maintenance');
  return {
    generatedAt: new Date().toISOString(),
    kpis: { requested, inService, completedMonth, costMonth: Math.round((costMonth[0]?.total || 0) * 100) / 100, serviceDue: due.length, overdue: due.filter((v) => v.serviceOverdue).length },
    queue: queue.map((w) => ({ _id: w._id, woNumber: w.woNumber, title: w.title, status: w.status, priority: w.priority, maintenanceType: w.maintenanceType, vehicle: w.vehicle, createdAt: w.createdAt })),
    serviceDue: due.map((v) => ({ _id: v._id, registrationNumber: v.registrationNumber, name: v.name, currentOdometer: v.currentOdometer, nextServiceKm: v.nextServiceKm, overdue: v.serviceOverdue })),
  };
}
