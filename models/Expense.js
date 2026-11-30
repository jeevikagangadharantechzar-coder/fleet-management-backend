import mongoose from 'mongoose';
import { attachmentSchema, publicAttachments } from './attachment.js';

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
    currency: { type: String, trim: true, uppercase: true, default: 'INR' },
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
  },
  { timestamps: true, toJSON: { transform: (_d, r) => shapeExpense(r) } },
);

expenseSchema.index({ status: 1, createdAt: -1 });
expenseSchema.index({ expenseDate: -1 });

const Expense = mongoose.model('Expense', expenseSchema);
export default Expense;
