import Expense, { EXPENSE_STATUS, shapeExpense } from '../models/Expense.js';
import { MAX_ATTACHMENTS } from '../models/attachment.js';
import { findAttachment, removeAttachment, toAttachments } from './attachment.service.js';
import Trip from '../models/Trip.js';
import Driver from '../models/Driver.js';
import { nextCode } from '../models/Counter.js';
import AppError from '../utils/AppError.js';
import { buildPageMeta, escapeRegex, getPagination } from '../utils/pagination.js';
import { getSettings } from './settings.service.js';
import { createNotification, notifyPermission } from './notification.service.js';
import { RECEIPT_DIR, removeFiles } from '../middleware/upload.js';
import { userCan } from '../middleware/permission.js';
import { dateRange } from '../utils/dateRange.js';
import { parseGeo } from '../utils/geo.js';
import { flagSummary, refreshTripFlagsSafe } from './fraud.service.js';
import { nameExpensePlace } from './places.service.js';

/*
 * Expenses: drivers submit against their own trips (with a receipt), the
 * accountant queue verifies and Approves / Returns for correction / Rejects,
 * then records payment and reconciliation. Thresholds, categories and the
 * receipt rule all come from Settings.
 */
const OPEN_TRIP_STATES = ['Accepted', 'In Progress', 'Paused', 'Completed'];

const canSeeAll = (user) => userCan(user, 'expenses.view');

/*
 * Red flags and the submit location are for finance / reviewers only: a driver who
 * could read "Fuel 2× above normal" would learn exactly how to stay under the checks.
 * Takes a document or a plain object; returns a plain, client-safe object.
 */
export function forViewer(actor, e) {
  if (!e) return e;
  const out = typeof e.toJSON === 'function' ? e.toJSON() : e;
  if (!canSeeAll(actor) && !userCan(actor, 'expenses.review')) {
    delete out.flags;
    delete out.flagCount;
    delete out.flagsCheckedAt;
    delete out.geo;
  }
  return out;
}

async function driverOf(user) {
  return Driver.findOne({ user: user._id }).select('_id').lean();
}

const dropFiles = (files) => removeFiles(RECEIPT_DIR, (files || []).map((f) => f.filename));

// Company limit from Settings applies to each receipt file
async function checkFileSizes(files) {
  if (!files?.length) return;
  const { expenses } = await getSettings();
  const big = files.find((f) => f.size > expenses.maxReceiptMb * 1024 * 1024);
  if (big) throw new AppError(`${big.originalname} is larger than the ${expenses.maxReceiptMb} MB limit.`, 400);
}

const hasReceipt = (e) => (e.attachments?.length || 0) > 0;

/*
 * Checks the fields and works out the amount in the company currency.
 * `data.currency` may be any currency that has a rate in Settings → Exchange rates;
 * the bill's own amount, currency and the rate used are kept on the expense.
 * `existing` (resubmit): unchanged amount / currency keep the rate they were recorded with.
 */
async function validateBody(data, existing = null) {
  const settings = await getSettings();
  const company = settings.company.currency;
  const category = settings.expenseCategories.find((c) => c.toLowerCase() === String(data.category || '').trim().toLowerCase());
  if (!category) throw new AppError(`Choose a category from: ${settings.expenseCategories.join(', ')}.`, 400);

  const billCurrency = String(data.currency || existing?.originalCurrency || company).trim().toUpperCase();
  const billAmount = Number(data.amount ?? existing?.originalAmount ?? existing?.amount);
  if (!Number.isFinite(billAmount) || billAmount <= 0) throw new AppError('Amount must be a positive number.', 400);

  let rate = 1;
  if (billCurrency !== company) {
    const unchanged = existing && existing.originalCurrency === billCurrency && existing.exchangeRate > 0;
    rate = unchanged ? existing.exchangeRate : settings.exchangeRates.find((r) => r.currency === billCurrency)?.rate;
    if (!rate) {
      const allowed = [company, ...settings.exchangeRates.map((r) => r.currency)].join(', ');
      throw new AppError(`Expenses can't be recorded in ${billCurrency} yet – ask an admin to add its exchange rate. Allowed: ${allowed}.`, 400);
    }
  }
  const amount = Math.round(billAmount * rate * 100) / 100;

  const expenseDate = data.expenseDate ? new Date(data.expenseDate) : new Date();
  if (Number.isNaN(expenseDate.getTime())) throw new AppError('Invalid expense date.', 400);
  if (expenseDate > new Date(Date.now() + 60 * 1000)) throw new AppError('Expense date cannot be in the future.', 400);
  return {
    category,
    amount,
    expenseDate,
    description: data.description?.trim() || '',
    fuelLitres: data.fuelLitres ? Number(data.fuelLitres) : undefined,
    isHighValue: amount > settings.expenses.highValueThreshold,
    currency: company,
    // undefined clears them when an expense is corrected back to the company currency
    originalAmount: billCurrency !== company ? Math.round(billAmount * 100) / 100 : undefined,
    originalCurrency: billCurrency !== company ? billCurrency : undefined,
    exchangeRate: billCurrency !== company ? rate : undefined,
  };
}

// ---------------------------------------------------------------- submit
export async function submitExpense(actor, data, files = []) {
  try {
    await checkFileSizes(files);
    if (files.length > MAX_ATTACHMENTS) throw new AppError(`Attach at most ${MAX_ATTACHMENTS} files.`, 400);
    const body = await validateBody(data);
    if (!data.trip) throw new AppError('Select the trip this expense belongs to.', 400);
    const trip = await Trip.findById(data.trip).select('tripNumber driver vehicle status createdBy');
    if (!trip) throw new AppError('Trip not found.', 404);

    // Drivers may only claim against their own trips; staff with expenses.view may record for any trip.
    if (!canSeeAll(actor)) {
      const me = await driverOf(actor);
      if (!me || String(trip.driver) !== String(me._id)) throw new AppError('You can only add expenses to your own trips.', 403);
    }
    if (!OPEN_TRIP_STATES.includes(trip.status)) {
      throw new AppError(`Expenses can't be added to a ${trip.status.toLowerCase()} trip.`, 400);
    }
    const geo = parseGeo(data);
    const { fraudChecks } = await getSettings();
    if (fraudChecks.requireLocation && !geo) throw new AppError('Turn on location on your phone and allow this app to use it, then submit again.', 400);

    let expense = await Expense.create({
      ...body,
      expenseNumber: await nextCode('EX'),
      trip: trip._id,
      vehicle: trip.vehicle,
      driver: trip.driver,
      submittedBy: actor._id,
      attachments: toAttachments(files, actor._id),
      geo,
      status: EXPENSE_STATUS.PENDING,
      history: [{ action: 'submitted', by: actor._id }],
    });
    await refreshTripFlagsSafe(trip._id);
    if (geo) nameExpensePlace(expense._id);
    expense = (await Expense.findById(expense._id)) || expense;

    await notifyPermission(
      'expenses.review',
      {
        title: 'New Expense To Review',
        message: `${expense.expenseNumber}: ${body.category} ${body.currency} ${body.amount}${body.originalCurrency ? ` (${body.originalCurrency} ${body.originalAmount})` : ''} on trip ${trip.tripNumber}${files.length ? '' : ' (no receipt yet)'}.${flagSummary(expense)}`,
        type: 'expense_submitted',
        entityType: 'expense',
        entityId: expense._id,
      },
      { exclude: actor._id },
    );
    return expense;
  } catch (err) {
    dropFiles(files);
    throw err;
  }
}

async function findOwned(actor, id) {
  const e = await Expense.findById(id);
  if (!e) throw new AppError('Expense not found.', 404);
  if (!canSeeAll(actor) && String(e.submittedBy) !== String(actor._id)) throw new AppError('Expense not found.', 404);
  return e;
}

// The submitter may change an expense (and its receipts) while it is Pending or Returned.
async function findEditable(actor, id) {
  const e = await findOwned(actor, id);
  if (String(e.submittedBy) !== String(actor._id)) throw new AppError('Only the person who submitted this expense can change it.', 403);
  if (![EXPENSE_STATUS.RETURNED, EXPENSE_STATUS.PENDING].includes(e.status)) {
    throw new AppError(`A ${e.status.toLowerCase()} expense can't be changed.`, 400);
  }
  return e;
}

// Submitter fixes a returned expense (or adds missing receipts) and resubmits.
// New files are added to the existing ones; single files are removed with removeExpenseAttachment.
export async function resubmitExpense(actor, id, data, files = []) {
  try {
    await checkFileSizes(files);
    const e = await findEditable(actor, id);
    if (e.attachments.length + files.length > MAX_ATTACHMENTS) {
      throw new AppError(`An expense can hold at most ${MAX_ATTACHMENTS} files (it has ${e.attachments.length}).`, 400);
    }
    const { amount: _a, currency: _c, ...kept } = e.toObject();
    const body = await validateBody({ ...kept, ...data }, e);
    Object.assign(e, body);
    e.attachments.push(...toAttachments(files, actor._id));
    const wasReturned = e.status === EXPENSE_STATUS.RETURNED;
    e.status = EXPENSE_STATUS.PENDING;
    e.history.push({ action: wasReturned ? 'resubmitted' : 'updated', by: actor._id, comment: data.comment });
    await e.save();
    await refreshTripFlagsSafe(e.trip);
    const fresh = await Expense.findById(e._id);
    if (wasReturned) {
      await notifyPermission('expenses.review', { title: 'Expense Resubmitted', message: `${e.expenseNumber} was corrected and resubmitted.${flagSummary(fresh)}`, type: 'expense_resubmitted', entityType: 'expense', entityId: e._id }, { exclude: actor._id });
    }
    return fresh || e;
  } catch (err) {
    dropFiles(files);
    throw err;
  }
}

// Submitter removes one receipt from a Pending / Returned expense.
export async function removeExpenseAttachment(actor, id, attId) {
  const e = await findEditable(actor, id);
  const att = await removeAttachment(e, attId, RECEIPT_DIR);
  e.history.push({ action: 'updated', by: actor._id, comment: `Removed ${att.originalName}` });
  await e.save();
  await refreshTripFlagsSafe(e.trip);
  return { expense: (await Expense.findById(e._id)) || e, removed: att };
}

// ---------------------------------------------------------------- review
export async function reviewExpense(actor, id, { decision, comment }) {
  const e = await Expense.findById(id).populate('trip', 'tripNumber');
  if (!e) throw new AppError('Expense not found.', 404);
  if (e.status !== EXPENSE_STATUS.PENDING) throw new AppError(`Only pending expenses can be reviewed (this one is ${e.status}).`, 400);
  if (String(e.submittedBy) === String(actor._id)) throw new AppError('You cannot review your own expense.', 403);

  const settings = await getSettings();
  const note = comment?.trim();
  if (decision === 'approve') {
    if (settings.expenses.receiptRequired && !hasReceipt(e)) {
      throw new AppError('A receipt is required before this expense can be approved. Return it for correction instead.', 400);
    }
    if (e.amount > settings.expenses.highValueThreshold && !userCan(actor, 'expenses.approveHigh')) {
      throw new AppError(`Expenses above ${settings.company.currency} ${settings.expenses.highValueThreshold} need the "Approve high-value expenses" permission.`, 403);
    }
    e.status = EXPENSE_STATUS.APPROVED;
  } else if (decision === 'return') {
    if (!note) throw new AppError('Explain what needs to be corrected.', 400);
    e.status = EXPENSE_STATUS.RETURNED;
  } else if (decision === 'reject') {
    if (!note) throw new AppError('A reason is required to reject an expense.', 400);
    e.status = EXPENSE_STATUS.REJECTED;
  } else {
    throw new AppError('Decision must be approve, return or reject.', 400);
  }

  e.reviewComment = note;
  e.reviewedBy = actor._id;
  e.reviewedAt = new Date();
  e.history.push({ action: { approve: 'approved', return: 'returned', reject: 'rejected' }[decision], by: actor._id, comment: note });
  await e.save();
  // A rejected fuel claim no longer counts towards the trip's fuel total
  if (decision === 'reject') await refreshTripFlagsSafe(e.trip?._id || e.trip);

  const label = { approve: 'Approved', return: 'Returned For Correction', reject: 'Rejected' }[decision];
  await createNotification({
    recipient: e.submittedBy,
    title: `Expense ${label}`,
    message: `${e.expenseNumber} (${e.category} ${e.currency} ${e.amount}${e.trip ? `, trip ${e.trip.tripNumber}` : ''})${note ? `: ${note}` : '.'}`,
    type: `expense_${decision}`,
    entityType: 'expense',
    entityId: e._id,
  });
  return e;
}

export async function payExpense(actor, id, { method, reference }) {
  const e = await Expense.findById(id);
  if (!e) throw new AppError('Expense not found.', 404);
  if (e.status !== EXPENSE_STATUS.APPROVED) throw new AppError('Only approved expenses can be paid.', 400);
  if (!method) throw new AppError('Payment method is required.', 400);
  e.status = EXPENSE_STATUS.PAID;
  e.payment = { method: method.trim(), reference: reference?.trim(), paidAt: new Date(), paidBy: actor._id };
  e.history.push({ action: 'paid', by: actor._id, comment: `${method}${reference ? ` · ${reference}` : ''}` });
  await e.save();
  await createNotification({ recipient: e.submittedBy, title: 'Expense Paid', message: `${e.expenseNumber} was paid (${method}).`, type: 'expense_paid', entityType: 'expense', entityId: e._id });
  return e;
}

export async function reconcileExpense(actor, id, { reconciled = true } = {}) {
  const e = await Expense.findById(id);
  if (!e) throw new AppError('Expense not found.', 404);
  if (e.status !== EXPENSE_STATUS.PAID) throw new AppError('Only paid expenses can be reconciled.', 400);
  e.reconciled = !!reconciled;
  e.reconciledAt = reconciled ? new Date() : undefined;
  e.reconciledBy = reconciled ? actor._id : undefined;
  e.history.push({ action: reconciled ? 'reconciled' : 'unreconciled', by: actor._id });
  await e.save();
  return e;
}

// ---------------------------------------------------------------- queries
const POPULATE = [
  { path: 'trip', select: 'tripNumber tripTitle pickupLocation destination status scheduledStartTime totalDistance' },
  { path: 'vehicle', select: 'registrationNumber name' },
  { path: 'driver', select: 'fullName' },
  { path: 'submittedBy', select: 'name' },
  { path: 'reviewedBy', select: 'name' },
  { path: 'history.by', select: 'name' },
  { path: 'flags.related', select: 'expenseNumber status' },
];

export async function listExpenses(actor, query) {
  const { page, limit, skip } = getPagination(query);
  const filter = {};
  if (!canSeeAll(actor)) filter.submittedBy = actor._id; // drivers: only their own
  if (query.status) filter.status = String(query.status);
  if (query.category) filter.category = String(query.category);
  if (query.trip) filter.trip = query.trip;
  if (query.highValue === 'true') filter.isHighValue = true;
  if (query.flagged === 'true') filter.flagCount = { $gt: 0 };
  if (query.reconciled === 'true') filter.reconciled = true;
  if (query.reconciled === 'false') filter.reconciled = false;
  const spent = dateRange(query.from, query.to);
  if (spent) {
    filter.expenseDate = spent;
  }
  if (query.search) filter.expenseNumber = new RegExp(escapeRegex(String(query.search)), 'i');

  const [items, total, totals] = await Promise.all([
    Expense.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate(POPULATE).lean(),
    Expense.countDocuments(filter),
    Expense.aggregate([{ $match: filter }, { $group: { _id: '$status', count: { $sum: 1 }, amount: { $sum: '$amount' } } }]),
  ]);
  const summary = Object.fromEntries(totals.map((t) => [t._id, { count: t.count, amount: Math.round(t.amount * 100) / 100 }]));
  return { items: items.map((e) => forViewer(actor, stripFile(e))), meta: { ...buildPageMeta(total, page, limit), summary } };
}

const stripFile = (e) => shapeExpense(e);

export async function getExpense(actor, id) {
  await findOwned(actor, id);
  return forViewer(actor, stripFile(await Expense.findById(id).populate(POPULATE).lean()));
}

// One receipt file (default: the first) after access has been checked
export async function receiptAttachment(actor, id, attId) {
  const e = await findOwned(actor, id);
  if (!hasReceipt(e)) throw new AppError('No receipt attached.', 404);
  return attId ? findAttachment(e, attId) : e.attachments[0];
}

/*
 * One-time move of the old single `receipt` into `attachments` (runs at server start;
 * safe to run again – only touches expenses that still have the old field).
 */
export async function migrateLegacyReceipts() {
  const legacy = await Expense.find({ 'receipt.fileName': { $exists: true, $ne: null } }).select('receipt attachments submittedBy createdAt');
  for (const e of legacy) {
    const r = e.receipt;
    if (!e.attachments.some((a) => a.fileName === r.fileName)) {
      e.attachments.unshift({ fileName: r.fileName, originalName: r.originalName || 'receipt', mimeType: r.mimeType || 'application/octet-stream', size: r.size || 0, uploadedBy: e.submittedBy, uploadedAt: r.uploadedAt || e.createdAt });
    }
    e.receipt = undefined;
    await e.save({ validateModifiedOnly: true, timestamps: false });
  }
  if (legacy.length) console.log(`Moved ${legacy.length} expense receipt(s) into attachments.`);
}
