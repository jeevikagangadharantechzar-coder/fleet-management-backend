import AppError from './AppError.js';

/*
 * Date-range filter shared by every list endpoint (?from=&to=).
 * Accepts full ISO timestamps (the web app sends the user's local day bounds,
 * e.g. from=2026-11-19T18:30:00.000Z) or plain dates (YYYY-MM-DD, where `to`
 * covers that whole day). Returns a Mongo condition, or null when no range.
 *   const at = dateRange(query.from, query.to); if (at) filter.createdAt = at;
 */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function parse(value, endOfDay) {
  const text = String(value).trim();
  const date = DATE_ONLY.test(text) ? new Date(`${text}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}`) : new Date(text);
  if (Number.isNaN(date.getTime())) throw new AppError(`Invalid date: ${text}`, 400);
  return date;
}

export function dateRange(from, to) {
  if (!from && !to) return null;
  const range = {};
  if (from) range.$gte = parse(from, false);
  if (to) range.$lte = parse(to, true);
  if (range.$gte && range.$lte && range.$gte > range.$lte) throw new AppError('The "from" date must be before the "to" date.', 400);
  return range;
}
