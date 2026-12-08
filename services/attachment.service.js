import AppError from '../utils/AppError.js';
import { MAX_ATTACHMENTS, publicAttachments } from '../models/attachment.js';
import { removeFiles } from '../middleware/upload.js';
import { importOne, openFile } from './fileStore.service.js';

/*
 * Shared attachment logic for any record with an `attachments` array
 * (vehicles, drivers, expenses). Callers do their own permission checks.
 */

// multer files -> attachment sub-documents
export const toAttachments = (files, userId) =>
  (files || []).map((f) => ({ fileName: f.filename, originalName: f.originalname, mimeType: f.mimetype, size: f.size, sha256: f.sha256, uploadedBy: userId, uploadedAt: new Date() }));

// Adds uploaded files to a (non-lean) document and saves it. Cleans up the files on failure.
export async function addAttachments(doc, files, userId, dir) {
  try {
    if (!files?.length) throw new AppError('Choose at least one file to upload.', 400);
    const total = (doc.attachments?.length || 0) + files.length;
    if (total > MAX_ATTACHMENTS) throw new AppError(`A record can hold at most ${MAX_ATTACHMENTS} files (it has ${doc.attachments?.length || 0}).`, 400);
    const added = toAttachments(files, userId);
    doc.attachments.push(...added);
    await doc.save();
    // Return the saved sub-documents (with their new _id)
    return publicAttachments(doc.attachments.slice(-added.length));
  } catch (err) {
    removeFiles(dir, (files || []).map((f) => f.filename));
    throw err;
  }
}

export function findAttachment(doc, attId) {
  const att = (doc.attachments || []).find((a) => String(a._id) === String(attId));
  if (!att) throw new AppError('Attachment not found.', 404);
  return att;
}

// Removes one attachment from a (non-lean) document, saves, then deletes the file.
export async function removeAttachment(doc, attId, dir) {
  const att = findAttachment(doc, attId);
  doc.attachments.pull(att._id);
  await doc.save();
  removeFiles(dir, [att.fileName]);
  return att;
}

// Photos and PDFs open in the browser; anything else downloads.
const INLINE = /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/;

// Streams a stored file from the database. A file still on disk from an older
// version is imported on first view. `_dir` is kept for the existing call sites.
export async function sendAttachment(res, att, _dir) {
  const missing = () => res.status(404).json({ success: false, message: 'File is missing on the server.' });
  let file = await openFile(att.fileName);
  if (!file && (await importOne(att).catch(() => false))) file = await openFile(att.fileName);
  if (!file) return missing();

  const name = encodeURIComponent(att.originalName || 'file');
  res.setHeader('Content-Type', att.mimeType);
  res.setHeader('Content-Length', file.length);
  res.setHeader('Content-Disposition', `${INLINE.test(att.mimeType) ? 'inline' : 'attachment'}; filename*=UTF-8''${name}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=300');
  file.stream.on('error', () => (res.headersSent ? res.destroy() : missing()));
  file.stream.pipe(res);
}
