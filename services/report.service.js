import Trip from '../models/Trip.js';
import Expense from '../models/Expense.js';
import WorkOrder from '../models/WorkOrder.js';
import Vehicle from '../models/Vehicle.js';
import Driver from '../models/Driver.js';
import AppError from '../utils/AppError.js';

/*
 * Reports – every figure is aggregated live from source records for the
 * requested date range (default: last 30 days). Cost = approved + paid
 * expenses (+ completed work orders for operating cost).
 */
const COUNTED = ['Approved', 'Paid'];
const DONE_TRIPS = ['Completed', 'Closed'];
const r2 = (n) => Math.round((n || 0) * 100) / 100;

export function parseRange(query) {
  const to = query.to ? new Date(`${query.to}T23:59:59.999`) : new Date();
  const from = query.from ? new Date(query.from) : new Date(to.getTime() - 29 * 24 * 3600 * 1000);
  from.setHours(0, 0, 0, 0);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) throw new AppError('Invalid date range.', 400);
  return { from, to };
}

// Cost per trip: trips finished in range with their approved expenses and cost/km
async function costPerTrip({ from, to }) {
  const trips = await Trip.find({ status: { $in: DONE_TRIPS }, actualEndTime: { $gte: from, $lte: to } })
    .populate('vehicle', 'registrationNumber')
    .populate('driver', 'fullName')
    .select('tripNumber tripTitle customerName totalDistance actualEndTime vehicle driver status')
    .sort({ actualEndTime: -1 })
    .lean();
  const costs = await Expense.aggregate([
    { $match: { trip: { $in: trips.map((t) => t._id) }, status: { $in: COUNTED } } },
    { $group: { _id: '$trip', total: { $sum: '$amount' }, count: { $sum: 1 } } },
  ]);
  const byTrip = new Map(costs.map((c) => [String(c._id), c]));
  const rows = trips.map((t) => {
    const c = byTrip.get(String(t._id));
    const cost = r2(c?.total);
    return {
      tripNumber: t.tripNumber,
      title: t.tripTitle,
      customer: t.customerName,
      vehicle: t.vehicle?.registrationNumber || '',
      driver: t.driver?.fullName || '',
      completedOn: t.actualEndTime,
      status: t.status,
      distanceKm: t.totalDistance || 0,
      expenses: c?.count || 0,
      cost,
      costPerKm: t.totalDistance ? r2(cost / t.totalDistance) : null,
    };
  });
  const totalCost = r2(rows.reduce((s, r) => s + r.cost, 0));
  const totalKm = rows.reduce((s, r) => s + r.distanceKm, 0);
  return { rows, totals: { trips: rows.length, distanceKm: totalKm, cost: totalCost, avgCostPerTrip: rows.length ? r2(totalCost / rows.length) : 0, costPerKm: totalKm ? r2(totalCost / totalKm) : 0 } };
}

// Utilisation: share of the period each vehicle spent on trips
async function utilisation({ from, to }) {
  const periodHours = (to - from) / 3600000;
  const [vehicles, usage] = await Promise.all([
    Vehicle.find().select('registrationNumber name type isActive').sort({ createdAt: -1, _id: -1 }).lean(), // newest vehicle first
    Trip.aggregate([
      { $match: { vehicle: { $ne: null }, actualStartTime: { $lte: to }, status: { $in: [...DONE_TRIPS, 'In Progress', 'Paused'] } } },
      {
        $project: {
          vehicle: 1,
          totalDistance: 1,
          start: { $max: ['$actualStartTime', from] },
          end: { $min: [{ $ifNull: ['$actualEndTime', '$$NOW'] }, to] },
        },
      },
      { $match: { $expr: { $gt: ['$end', '$start'] } } },
      { $group: { _id: '$vehicle', trips: { $sum: 1 }, km: { $sum: { $ifNull: ['$totalDistance', 0] } }, ms: { $sum: { $subtract: ['$end', '$start'] } } } },
    ]),
  ]);
  const byVehicle = new Map(usage.map((u) => [String(u._id), u]));
  const rows = vehicles.map((v) => {
    const u = byVehicle.get(String(v._id));
    const hours = r2((u?.ms || 0) / 3600000);
    return { vehicle: v.registrationNumber, name: v.name, type: v.type, active: v.isActive, trips: u?.trips || 0, distanceKm: u?.km || 0, hoursOnTrip: hours, utilisationPct: r2((hours / periodHours) * 100) };
  });
  const active = rows.filter((r) => r.active);
  return { rows, totals: { vehicles: rows.length, avgUtilisationPct: active.length ? r2(active.reduce((s, r) => s + r.utilisationPct, 0) / active.length) : 0, trips: rows.reduce((s, r) => s + r.trips, 0) } };
}

// Operating cost per vehicle: approved expenses + completed maintenance
async function operatingCost({ from, to }) {
  const [vehicles, exp, wo, km] = await Promise.all([
    Vehicle.find().select('registrationNumber name type').sort({ createdAt: -1, _id: -1 }).lean(), // newest vehicle first
    Expense.aggregate([{ $match: { status: { $in: COUNTED }, expenseDate: { $gte: from, $lte: to }, vehicle: { $ne: null } } }, { $group: { _id: '$vehicle', total: { $sum: '$amount' } } }]),
    WorkOrder.aggregate([{ $match: { status: 'Completed', completedAt: { $gte: from, $lte: to } } }, { $group: { _id: '$vehicle', total: { $sum: '$actualCost' }, jobs: { $sum: 1 } } }]),
    Trip.aggregate([{ $match: { status: { $in: DONE_TRIPS }, actualEndTime: { $gte: from, $lte: to }, vehicle: { $ne: null } } }, { $group: { _id: '$vehicle', km: { $sum: { $ifNull: ['$totalDistance', 0] } } } }]),
  ]);
  const map = (list) => new Map(list.map((x) => [String(x._id), x]));
  const [e, w, k] = [map(exp), map(wo), map(km)];
  const rows = vehicles.map((v) => {
    const id = String(v._id);
    const expenses = r2(e.get(id)?.total);
    const maintenance = r2(w.get(id)?.total);
    const total = r2(expenses + maintenance);
    const distanceKm = k.get(id)?.km || 0;
    return { vehicle: v.registrationNumber, name: v.name, type: v.type, expenses, maintenance, maintenanceJobs: w.get(id)?.jobs || 0, total, distanceKm, costPerKm: distanceKm ? r2(total / distanceKm) : null };
  });
  const totals = rows.reduce((t, r) => ({ expenses: r2(t.expenses + r.expenses), maintenance: r2(t.maintenance + r.maintenance), total: r2(t.total + r.total), distanceKm: t.distanceKm + r.distanceKm }), { expenses: 0, maintenance: 0, total: 0, distanceKm: 0 });
  totals.costPerKm = totals.distanceKm ? r2(totals.total / totals.distanceKm) : 0;
  return { rows, totals };
}

// Expense summary by category and status
async function expenseSummary({ from, to }) {
  const rows = await Expense.aggregate([
    { $match: { expenseDate: { $gte: from, $lte: to } } },
    { $group: { _id: { category: '$category', status: '$status' }, count: { $sum: 1 }, amount: { $sum: '$amount' }, latest: { $max: '$createdAt' } } },
  ]);
  const byCategory = new Map();
  for (const r of rows) {
    const c = byCategory.get(r._id.category) || { category: r._id.category, count: 0, total: 0, Pending: 0, Returned: 0, Approved: 0, Rejected: 0, Paid: 0, latest: 0 };
    if (r.latest > c.latest) c.latest = r.latest;
    c.count += r.count;
    c.total = r2(c.total + r.amount);
    c[r._id.status] = r2((c[r._id.status] || 0) + r.amount);
    byCategory.set(r._id.category, c);
  }
  // Category with the most recent expense first; `latest` is only used for ordering
  const list = [...byCategory.values()].sort((a, b) => b.latest - a.latest).map(({ latest, ...row }) => row);
  const sum = (k) => r2(list.reduce((s, r) => s + (r[k] || 0), 0));
  return { rows: list, totals: { count: list.reduce((s, r) => s + r.count, 0), total: sum('total'), Pending: sum('Pending'), Returned: sum('Returned'), Approved: sum('Approved'), Rejected: sum('Rejected'), Paid: sum('Paid') } };
}

// Service history: completed work orders
async function serviceHistory({ from, to }) {
  const list = await WorkOrder.find({ status: 'Completed', completedAt: { $gte: from, $lte: to } })
    .populate('vehicle', 'registrationNumber')
    .populate('completedBy', 'name')
    .sort({ completedAt: -1 })
    .lean();
  const rows = list.map((w) => ({
    woNumber: w.woNumber,
    vehicle: w.vehicle?.registrationNumber || '',
    type: w.maintenanceType,
    title: w.title,
    odometer: w.odometer ?? null,
    estimate: w.estimate,
    actualCost: w.actualCost,
    nextServiceKm: w.nextServiceKm,
    completedOn: w.completedAt,
    completedBy: w.completedBy?.name || '',
  }));
  return { rows, totals: { jobs: rows.length, actualCost: r2(rows.reduce((s, r) => s + (r.actualCost || 0), 0)), estimate: r2(rows.reduce((s, r) => s + (r.estimate || 0), 0)) } };
}

// Driver performance: trips and distance completed in range
async function driverPerformance({ from, to }) {
  const [drivers, stats] = await Promise.all([
    Driver.find().select('fullName licenseNumber isActive').sort({ createdAt: -1, _id: -1 }).lean(), // newest driver first
    Trip.aggregate([
      { $match: { driver: { $ne: null }, scheduledStartTime: { $gte: from, $lte: to } } },
      {
        $group: {
          _id: '$driver',
          assigned: { $sum: 1 },
          completed: { $sum: { $cond: [{ $in: ['$status', DONE_TRIPS] }, 1, 0] } },
          cancelled: { $sum: { $cond: [{ $in: ['$status', ['Cancelled', 'Rejected']] }, 1, 0] } },
          km: { $sum: { $ifNull: ['$totalDistance', 0] } },
        },
      },
    ]),
  ]);
  const by = new Map(stats.map((s) => [String(s._id), s]));
  const rows = drivers.map((d) => {
    const s = by.get(String(d._id));
    return { driver: d.fullName, licence: d.licenseNumber, active: d.isActive, assigned: s?.assigned || 0, completed: s?.completed || 0, cancelled: s?.cancelled || 0, distanceKm: s?.km || 0 };
  });
  return { rows, totals: { drivers: rows.length, completed: rows.reduce((s, r) => s + r.completed, 0), distanceKm: rows.reduce((s, r) => s + r.distanceKm, 0) } };
}

export const REPORTS = {
  'cost-per-trip': { title: 'Cost per trip', run: costPerTrip },
  utilisation: { title: 'Vehicle utilisation', run: utilisation },
  'operating-cost': { title: 'Operating cost', run: operatingCost },
  'expense-summary': { title: 'Expense summary', run: expenseSummary },
  'service-history': { title: 'Service history', run: serviceHistory },
  'driver-performance': { title: 'Driver performance', run: driverPerformance },
};

export async function runReport(key, query) {
  const def = REPORTS[key];
  if (!def) throw new AppError('Unknown report.', 404);
  const range = parseRange(query);
  return { key, title: def.title, from: range.from, to: range.to, generatedAt: new Date(), ...(await def.run(range)) };
}

// CSV with a UTF-8 BOM so Excel opens it with the right encoding
export function toCsv(rows) {
  if (!rows.length) return '﻿';
  const cols = Object.keys(rows[0]);
  const cell = (v) => {
    const s = v instanceof Date ? v.toISOString().slice(0, 16).replace('T', ' ') : v == null ? '' : String(v);
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s; // block spreadsheet formula injection
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return `﻿${cols.join(',')}\n${rows.map((r) => cols.map((c) => cell(r[c])).join(',')).join('\n')}`;
}
