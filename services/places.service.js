import Trip from '../models/Trip.js';
import Expense from '../models/Expense.js';
import { placeName } from '../utils/geocode.js';
import { refreshTripFlagsSafe } from './fraud.service.js';

/*
 * Adds place names ("Royapuram, Chennai") to saved GPS points.
 * Runs in the background after the driver's request has been answered,
 * so a slow or unreachable map service never delays the driver.
 */
const missing = (g) => g && Number.isFinite(g.lat) && !g.place;
const quietly = (p) => p.catch((err) => console.warn('Place naming failed:', err.message));

async function nameTrip(tripId) {
  const trip = await Trip.findById(tripId).select('startGeo endGeo events._id events.geo').lean();
  if (!trip) return;
  for (const k of ['startGeo', 'endGeo']) {
    if (missing(trip[k])) {
      const place = await placeName(trip[k]);
      if (place) await Trip.updateOne({ _id: tripId }, { $set: { [`${k}.place`]: place } }, { timestamps: false });
    }
  }
  for (const ev of trip.events || []) {
    if (missing(ev.geo)) {
      const place = await placeName(ev.geo);
      if (place) await Trip.updateOne({ _id: tripId, 'events._id': ev._id }, { $set: { 'events.$.geo.place': place } }, { timestamps: false });
    }
  }
}

async function nameExpense(expenseId) {
  const e = await Expense.findById(expenseId).select('geo trip flags.code').lean();
  if (!missing(e?.geo)) return;
  const place = await placeName(e.geo);
  if (!place) return;
  await Expense.updateOne({ _id: expenseId }, { $set: { 'geo.place': place } }, { timestamps: false });
  // Off-route warnings mention the place, so rebuild them now that it is known
  if (e.flags?.some((f) => f.code === 'OFF_ROUTE')) await refreshTripFlagsSafe(e.trip);
}

// Fire-and-forget entry points used by the trip / expense services
export const nameTripPlaces = (tripId) => void quietly(nameTrip(tripId));
export const nameExpensePlace = (expenseId) => void quietly(nameExpense(expenseId));

// At server start: name points saved before place names existed (or while the service was down)
export async function backfillPlaceNames(limit = 200) {
  const trips = await Trip.find({ $or: [{ 'startGeo.lat': { $exists: true }, 'startGeo.place': { $exists: false } }, { 'endGeo.lat': { $exists: true }, 'endGeo.place': { $exists: false } }, { events: { $elemMatch: { 'geo.lat': { $exists: true }, 'geo.place': { $exists: false } } } }] })
    .select('_id')
    .sort({ updatedAt: -1 })
    .limit(limit)
    .lean();
  const expenses = await Expense.find({ 'geo.lat': { $exists: true }, 'geo.place': { $exists: false } }).select('_id').sort({ createdAt: -1 }).limit(limit).lean();
  for (const t of trips) await quietly(nameTrip(t._id));
  for (const e of expenses) await quietly(nameExpense(e._id));
  if (trips.length || expenses.length) console.log(`Place names checked for ${trips.length} trip(s) and ${expenses.length} expense(s).`);
}
