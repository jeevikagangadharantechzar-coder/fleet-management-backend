import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import AppError from '../utils/AppError.js';
import { deleteFiles, saveFile, sha256Of } from '../services/fileStore.service.js';

/*
 * Secure file uploads.
 *  - Stored in MongoDB (GridFS, see services/fileStore.service.js) – never in a public
 *    folder; files are only served through authenticated, permission-checked routes.
 *  - Random file names (no user-controlled paths), allowed types only.
 *  - Every handler puts the accepted files on req.uploadedFiles (always an array);
 *    each has `filename` (its stored name), `originalname`, `mimetype`, `size`, `sha256`.
 *
 * The *_DIR values are the old on-disk folders: they are only read as a fallback for
 * files saved before uploads moved into the database.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const RECEIPT_DIR = path.join(__dirname, '..', 'storage', 'receipts');
export const ATTACHMENT_DIR = path.join(__dirname, '..', 'storage', 'attachments');
export const ODOMETER_DIR = path.join(__dirname, '..', 'storage', 'odometer');

const IMAGES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const PDF = { 'application/pdf': '.pdf' };

// Expense receipts: photos or PDF
export const RECEIPT_TYPES = { ...IMAGES, ...PDF };

// Vehicle / driver documents: photos, PDF and common office files
export const DOCUMENT_TYPES = {
  ...IMAGES,
  'image/gif': '.gif',
  ...PDF,
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'text/csv': '.csv',
  'text/plain': '.txt',
};

export const MAX_DOCUMENT_MB = 10;
export const MAX_FILES_PER_UPLOAD = 10;

// Builds a multer middleware that accepts several files from the given fields.
function makeUpload({ dir, types, fields, maxMb, typeError }) {
  const handler = multer({
    storage: multer.memoryStorage(), // saved to the database below
    limits: { fileSize: maxMb * 1024 * 1024, files: MAX_FILES_PER_UPLOAD },
    fileFilter: (_req, file, cb) => {
      if (types[file.mimetype]) cb(null, true);
      else cb(new AppError(`${file.originalname}: ${typeError}`, 400));
    },
  }).fields(fields.map((name) => ({ name, maxCount: MAX_FILES_PER_UPLOAD })));

  // Wraps multer so its errors become normal API errors (and partial uploads are cleaned up).
  return (req, res, next) => {
    handler(req, res, (err) => {
      const files = Object.values(req.files || {}).flat();
      if (err) {
        removeFiles(dir, files.map((f) => f.filename));
        if (err instanceof AppError) return next(err);
        if (err.code === 'LIMIT_FILE_SIZE') return next(new AppError(`Each file must be ${maxMb} MB or smaller.`, 400));
        if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return next(new AppError(`Upload at most ${MAX_FILES_PER_UPLOAD} files at a time.`, 400));
        return next(new AppError(err.message || 'Upload failed.', 400));
      }
      req.uploadedFiles = files;
      // Random stored name + content fingerprint (spots the same receipt uploaded twice), then into the database
      Promise.all(
        files.map(async (f) => {
          f.filename = `${crypto.randomBytes(16).toString('hex')}${types[f.mimetype]}`;
          f.sha256 = sha256Of(f.buffer);
          await saveFile(f.filename, f.buffer, { mimeType: f.mimetype, originalName: f.originalname, sha256: f.sha256 });
          f.buffer = undefined; // free the memory; the bytes are in the database now
        }),
      )
        .then(() => next())
        .catch((saveErr) => {
          removeFiles(dir, files.map((f) => f.filename));
          next(saveErr);
        });
    });
  };
}

// Expense receipts: "receipt" (single, original API) and/or "receipts" (several)
export const uploadReceipt = makeUpload({
  dir: RECEIPT_DIR,
  types: RECEIPT_TYPES,
  fields: ['receipt', 'receipts'],
  maxMb: 20, // company limit from Settings is checked in the service
  typeError: 'receipts must be JPG, PNG, WEBP images or PDF files.',
});

// Vehicle / driver documents: field "files"
export const uploadDocuments = makeUpload({
  dir: ATTACHMENT_DIR,
  types: DOCUMENT_TYPES,
  fields: ['files'],
  maxMb: MAX_DOCUMENT_MB,
  typeError: 'allowed files are images (JPG, PNG, WEBP, GIF), PDF, Word, Excel, CSV and text.',
});

// Odometer photo for trip start / complete: one image in field "photo"
export const uploadOdometerPhoto = makeUpload({
  dir: ODOMETER_DIR,
  types: IMAGES,
  fields: ['photo'],
  maxMb: 10,
  typeError: 'the odometer photo must be a JPG, PNG or WEBP image.',
});

// Deletes stored uploads from the database (fire-and-forget, never throws).
// `dir` is kept for the existing call sites; files live in the database now.
export function removeFile(fileName) {
  if (fileName) void deleteFiles([fileName]);
}

export function removeFiles(_dir, fileNames = []) {
  void deleteFiles(fileNames);
}
