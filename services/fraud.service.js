import Expense, { FLAG_SEVERITY } from '../models/Expense.js';
import Trip from '../models/Trip.js';
import Vehicle from '../models/Vehicle.js';
import { getSettings } from './settings.service.js';
import { distanceKm } from '../utils/geo.js';

/*
 * Fraud checks ("red flags") for expenses. They never block anything: they
 * put warnings on the expense so the reviewer can look closer.
 *
 *  FUEL_OVER_NORMAL     fuel claimed on the trip is well above what the distance needs (vehicle mileage)
 *  FUEL_PRICE_MISMATCH  litres x today's fuel price (Settings) doesn't match the amount
 *  FUEL_LITRES_MISSING  a fuel expense without litres (the fuel checks can't run)
 *  DUPLICATE_RECEIPT    the exact same receipt file is on another expense
 *  POSSIBLE_DUPLICATE   same person, category, amount and day as another expense
 *  OFF_ROUTE            submitted (phone GPS) far from the route recorded for the trip
 *  NO_LOCATION          no phone GPS was shared when it was submitted
 *
 * Flags are recalculated for every expense on a trip whenever something they
 * depend on changes (new / corrected expense, journey update with GPS, trip completed).
 */

const isFuel = (category) => /fuel|diesel|petrol|cng/i.test(category || '');
const r1 = (n) => Math.round(n * 10) / 10;
// "INR 3,600" / "USD 3,600.5" – Indian grouping only for rupees
const money = (n, cur) => `${cur} ${Number(n).toLocaleString(cur === 'INR' ? 'en-IN' : 'en-US', { maximumFractionDigits: 2 })}`;
const FINISHED = ['Completed', 'Closed'];
const ON_ROAD = ['In Progress', 'Paused'];

// Route points recorded for the trip, oldest first
function routePoints(trip) {
  const pts = [];
  if (trip.startGeo?.lat !== undefined) pts.push({ ...trip.startGeo, label: 'trip start' });
  for (const ev of trip.events || []) if (ev.geo?.lat !== undefined) pts.push({ ...ev.geo, label: 'journey update' });
  if (trip.endGeo?.lat !== undefined) pts.push({ ...trip.endGeo, label: 'trip end' });
  return pts.sort((a, b) => new Date(a.capturedAt) - new Date(b.capturedAt));
}

/*
 * How far off the route an expense was submitted. Uses the recorded points just
 * before and just after it: the extra distance of going via the expense location
 * (before -> expense -> after) compared with going straight, halved = "km off route".
 * Only for expenses submitted while the trip was on the road; returns null when it can't tell yet.
 */
function offRouteKm(trip, geo) {
  const t = new Date(geo.capturedAt).getTime();
  const pts = routePoints(trip);
  const before = pts.filter((p) => new Date(p.capturedAt).getTime() <= t).at(-1);
  const after = pts.find((p) => new Date(p.capturedAt).getTime() > t);
  if (!before || !after) return null;
  const extra = distanceKm(before, geo) + distanceKm(geo, after) - distanceKm(before, after);
  // Allow for poor GPS accuracy (metres -> km)
  const slack = ((geo.accuracy || 0) + (before.accuracy || 0) + (after.accuracy || 0)) / 1000;
  return { km: Math.max(0, extra / 2 - slack), before, after };
}

function submittedOnRoad(trip, geo) {
  if (!geo || !trip.actualStartTime) return false;
  const t = new Date(geo.capturedAt).getTime();
  const end = trip.actualEndTime ? new Date(trip.actualEndTime).getTime() : Infinity;
  return t >= new Date(trip.actualStartTime).getTime() && t <= end;
}

function dayRange(d) {
  const start = new Date(d);
  start.setHours(0, 0, 0, 0);
  return { $gte: start, $lt: new Date(start.getTime() + 24 * 3600 * 1000) };
}

// Calculates the flags for one expense (does not save).
async function flagsFor(e, { trip, vehicle, settings, tripFuelLitres }) {
  const fc = settings.fraudChecks;
  const cur = e.currency || settings.company.currency;
  const flags = [];
  const add = (code, severity, message, related) => flags.push({ code, severity, message, ...(related && { related }) });

  // ---- fuel checks
  if (isFuel(e.category)) {
    if (!e.fuelLitres) {
      add('FUEL_LITRES_MISSING', FLAG_SEVERITY.LOW, 'Fuel litres not entered, so the fuel checks could not run.');
    } else {
      // Today's price is for fuel bought in the company currency; a bill paid abroad is skipped
      if (fc.fuelPricePerLitre > 0 && !e.originalCurrency) {
        const expected = e.fuelLitres * fc.fuelPricePerLitre;
        const diffPct = ((e.amount - expected) / expected) * 100;
        if (Math.abs(diffPct) > fc.fuelPriceTolerancePct) {
          add(
            'FUEL_PRICE_MISMATCH',
            Math.abs(diffPct) > fc.fuelPriceTolerancePct * 2 ? FLAG_SEVERITY.HIGH : FLAG_SEVERITY.MEDIUM,
            `${e.fuelLitres} L × ${money(fc.fuelPricePerLitre, cur)} = ${money(expected, cur)}, but ${money(e.amount, cur)} was claimed (${Math.round(Math.abs(diffPct))}% ${diffPct > 0 ? 'more' : 'less'}).`,
          );
        }
      }
      const kmpl = vehicle?.fuelEfficiencyKmpl;
      if (trip && FINISHED.includes(trip.status) && trip.totalDistance > 0 && kmpl > 0) {
        const normal = trip.totalDistance / kmpl;
        if (tripFuelLitres > normal * (1 + fc.fuelEfficiencyTolerancePct / 100)) {
          const ratio = tripFuelLitres / normal;
          add(
            'FUEL_OVER_NORMAL',
            ratio >= 1.5 ? FLAG_SEVERITY.HIGH : FLAG_SEVERITY.MEDIUM,
            `Fuel ${r1(ratio)}× above normal: ${r1(tripFuelLitres)} L claimed on this trip, but ${trip.totalDistance} km at ${kmpl} km/L needs about ${r1(normal)} L.`,
          );
        }
      }
    }
  }

  // ---- duplicate receipt file (exact same image / PDF)
  const hashes = (e.attachments || []).map((a) => a.sha256).filter(Boolean);
  if (hashes.length) {
    const same = await Expense.find({ _id: { $ne: e._id }, 'attachments.sha256': { $in: hashes } }).select('expenseNumber status').lean();
    for (const o of same) add('DUPLICATE_RECEIPT', FLAG_SEVERITY.HIGH, `The same receipt file is already attached to ${o.expenseNumber} (${o.status}).`, o._id);
  }

  // ---- same person, category, amount and day
  const twins = await Expense.find({
    _id: { $ne: e._id },
    submittedBy: e.submittedBy,
    category: e.category,
    amount: e.amount,
    expenseDate: dayRange(e.expenseDate),
  })
    .select('expenseNumber status')
    .lean();
  for (const o of twins) {
    if (!flags.some((f) => String(f.related) === String(o._id))) {
      add('POSSIBLE_DUPLICATE', FLAG_SEVERITY.MEDIUM, `Same category, amount and date as ${o.expenseNumber} (${o.status}).`, o._id);
    }
  }

  // ---- location
  if (!e.geo?.lat && e.geo?.lat !== 0) {
    add('NO_LOCATION', FLAG_SEVERITY.LOW, 'No phone location was shared when this was submitted.');
  } else if (trip && submittedOnRoad(trip, e.geo)) {
    const off = offRouteKm(trip, e.geo);
    if (off && off.km > fc.offRouteKm) {
      add(
        'OFF_ROUTE',
        off.km > fc.offRouteKm * 3 ? FLAG_SEVERITY.HIGH : FLAG_SEVERITY.MEDIUM,
        `Submitted ${e.geo.place ? `near ${e.geo.place}, ` : ''}about ${Math.round(off.km)} km off the route recorded between the ${off.before.label}${off.before.place ? ` (${off.before.place})` : ''} and the ${off.after.label}${off.after.place ? ` (${off.after.place})` : ''}.`,
      );
    }
  }
  return flags;
}

// Recalculates and saves the flags of every expense on a trip.
// A duplicate found on another trip refreshes that trip too (one level only, so no loops).
export async function refreshTripFlags(tripId, { followDuplicates = true } = {}) {
  if (!tripId) return;
  const [trip, settings] = await Promise.all([
    Trip.findById(tripId).select('status totalDistance vehicle startGeo endGeo events.geo actualStartTime actualEndTime').lean(),
    getSettings(),
  ]);
  if (!trip) return;
  const vehicle = trip.vehicle ? await Vehicle.findById(trip.vehicle).select('fuelEfficiencyKmpl').lean() : null;
  const expenses = await Expense.find({ trip: tripId });
  const tripFuelLitres = expenses.filter((x) => x.status !== 'Rejected' && isFuel(x.category)).reduce((s, x) => s + (x.fuelLitres || 0), 0);

  const related = new Set();
  for (const e of expenses) {
    const flags = await flagsFor(e, { trip, vehicle, settings, tripFuelLitres });
    flags.forEach((f) => f.related && related.add(String(f.related)));
    e.flags = flags;
    e.flagCount = flags.filter((f) => f.severity !== FLAG_SEVERITY.LOW).length;
    e.flagsCheckedAt = new Date();
    await e.save({ validateModifiedOnly: true, timestamps: false });
  }

  if (!followDuplicates || !related.size) return;
  const others = await Expense.find({ _id: { $in: [...related] }, trip: { $exists: true, $ne: tripId } }).select('trip').lean();
  for (const otherTrip of new Set(others.map((o) => String(o.trip)))) {
    await refreshTripFlags(otherTrip, { followDuplicates: false });
  }
}

// Never let a fraud-check problem break the driver's or reviewer's action.
export function refreshTripFlagsSafe(tripId) {
  return refreshTripFlags(tripId).catch((err) => console.error('Fraud checks failed for trip', String(tripId), err.message));
}

// Short text for notifications: "⚠ 2 red flags: Fuel 2.1× above normal; ..."
export function flagSummary(expense) {
  const serious = (expense.flags || []).filter((f) => f.severity !== FLAG_SEVERITY.LOW);
  if (!serious.length) return '';
  return ` ⚠ ${serious.length} red flag${serious.length === 1 ? '' : 's'}: ${serious.map((f) => f.message.split(':')[0]).join('; ')}`;
}
