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
});

// Most files one record may hold
export const MAX_ATTACHMENTS = 20;

// Client-safe copy of an attachment list (drops the stored file name)
export const publicAttachments = (list) =>
  (list || []).map((a) => {
    const { fileName, ...rest } = typeof a.toObject === 'function' ? a.toObject() : a;
    return rest;
  });
