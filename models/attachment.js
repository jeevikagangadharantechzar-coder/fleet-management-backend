import mongoose from 'mongoose';

/*
 * A file attached to a record (vehicle, driver, expense …).
 * The file itself lives in backend/storage/* under a random name and is only
 * served through an authenticated, permission-checked route – `fileName` is
 * never exposed to clients.
 */
export const attachmentSchema = new mongoose.Schema({
  fileName: { type: String, required: true },
  originalName: { type: String, required: true, trim: true, maxlength: 200 },
  mimeType: { type: String, required: true },
  size: { type: Number, required: true, min: 0 },
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  uploadedAt: { type: Date, default: Date.now },
  // SHA-256 of the file contents: spots the same receipt image uploaded again
  sha256: { type: String },
});

// Where a phone said it was (browser GPS). Reused by trips and expenses.
export const geoPointSchema = new mongoose.Schema(
  {
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
    accuracy: { type: Number, min: 0 }, // metres, as reported by the phone
    capturedAt: { type: Date, default: Date.now },
    place: { type: String, trim: true, maxlength: 120 }, // e.g. "Royapuram, Chennai" (filled in the background)
  },
  { _id: false },
);

// Most files one record may hold
export const MAX_ATTACHMENTS = 20;

// Client-safe copy of an attachment list (drops the stored file name)
export const publicAttachments = (list) =>
  (list || []).map((a) => {
    const { fileName, sha256, ...rest } = typeof a.toObject === 'function' ? a.toObject() : a;
    return rest;
  });

// Client-safe copy of a single attachment (or null)
export const publicAttachment = (a) => (a ? publicAttachments([a])[0] : null);
