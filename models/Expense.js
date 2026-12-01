import mongoose from 'mongoose';
import { attachmentSchema, geoPointSchema, publicAttachments } from './attachment.js';

// Expense lifecycle: Pending -> (Returned for correction -> Pending) -> Approved -> Paid
//                            \-> Rejected
export const EXPENSE_STATUS = Object.freeze({
  PENDING: 'Pending',
  RETURNED: 'Returned',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  PAID: 'Paid',
});

const decisionSchema = new mongoose.Schema(
  {
    action: { type: String, required: true }, // submitted, resubmitted, approved, returned, rejected, paid, reconciled
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    comment: { type: String, trim: true, maxlength: 500 },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

// A warning raised by the fraud checks (services/fraud.service.js). Shown to reviewers, never blocks.
export const FLAG_SEVERITY = Object.freeze({ HIGH: 'high', MEDIUM: 'medium', LOW: 'low' });
const flagSchema = new mongoose.Schema(
  {
    code: { type: String, required: true }, // FUEL_OVER_NORMAL, FUEL_PRICE_MISMATCH, DUPLICATE_RECEIPT, POSSIBLE_DUPLICATE, OFF_ROUTE, NO_LOCATION, FUEL_LITRES_MISSING
    severity: { type: String, enum: Object.values(FLAG_SEVERITY), default: FLAG_SEVERITY.MEDIUM },
    message: { type: String, required: true, maxlength: 300 },
    related: { type: mongoose.Schema.Types.ObjectId, ref: 'Expense' }, // e.g. the expense it duplicates
  },
  { _id: false },
);

/*
 * Client-safe expense: stored file names removed; "receipt" = the first attachment
 * (kept so older screens, reports and API clients keep working).
 */
export function shapeExpense(r) {
  if (!r) return r;
  delete r.__v;
  r.attachments = publicAttachments(r.attachments);
  r.receipt = r.attachments[0] || null;
  return r;
}

const expenseSchema = new mongoose.Schema(
  {
    expenseNumber: { type: String, required: true, unique: true, trim: true },
    trip: { type: mongoose.Schema.Types.ObjectId, ref: 'Trip', index: true },
    vehicle: { type: mongoose.Schema.Types.ObjectId, ref: 'Vehicle', index: true },
    driver: { type: mongoose.Schema.Types.ObjectId, ref: 'Driver', index: true },
    submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    category: { type: String, required: [true, 'Category is required'], trim: true, maxlength: 40 }, // from Settings.expenseCategories
    amount: { type: Number, required: [true, 'Amount is required'], min: [0.01, 'Amount must be positive'] },
    // `amount` / `currency` are always in the company currency, so totals, reports and checks add up.
    // An expense paid in another currency keeps what was on the bill and the rate used:
    currency: { type: String, trim: true, uppercase: true, default: 'INR' },
    originalAmount: { type: Number, min: 0 }, // e.g. 500 (AED, as on the bill)
    originalCurrency: { type: String, trim: true, uppercase: true, maxlength: 3 },
    exchangeRate: { type: Number, min: 0 }, // 1 originalCurrency = exchangeRate company currency
    expenseDate: { type: Date, required: true, default: Date.now },
    description: { type: String, trim: true, maxlength: 500 },
    fuelLitres: { type: Number, min: 0 },
    // Receipts / proof (photos or PDFs). Older records used the single "receipt" below;
    // it is moved into "attachments" at server start (see migrateLegacyReceipts).
    attachments: [attachmentSchema],
    receipt: {
      fileName: String,
      originalName: String,
      mimeType: String,
      size: Number,
      uploadedAt: Date,
    },
    status: { type: String, enum: Object.values(EXPENSE_STATUS), default: EXPENSE_STATUS.PENDING, index: true },
    isHighValue: { type: Boolean, default: false },
    reviewComment: { type: String, trim: true, maxlength: 500 },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: Date,
    payment: {
      method: { type: String, trim: true, maxlength: 40 },
      reference: { type: String, trim: true, maxlength: 80 },
      paidAt: Date,
      paidBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    },
    reconciled: { type: Boolean, default: false },
    reconciledAt: Date,
    reconciledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    history: [decisionSchema],
    // Phone GPS when the expense was submitted
    geo: geoPointSchema,
    // Fraud-check warnings, recalculated on submit / resubmit and when the trip gets new GPS or distance
    flags: { type: [flagSchema], default: [] },
    flagCount: { type: Number, default: 0, index: true },
    flagsCheckedAt: Date,
  },
  { timestamps: true, toJSON: { transform: (_d, r) => shapeExpense(r) } },
);

expenseSchema.index({ status: 1, createdAt: -1 });
expenseSchema.index({ expenseDate: -1 });
expenseSchema.index({ 'attachments.sha256': 1 });

const Expense = mongoose.model('Expense', expenseSchema);
export default Expense;
