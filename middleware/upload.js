import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import AppError from '../utils/AppError.js';

/*
 * Secure file uploads.
 *  - Stored under backend/storage (NOT the public /uploads folder);
 *    files are only served through authenticated, permission-checked routes.
 *  - Random file names (no user-controlled paths), allowed types only.
 *  - Every handler puts the accepted files on req.uploadedFiles (always an array).
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const RECEIPT_DIR = path.join(__dirname, '..', 'storage', 'receipts');
export const ATTACHMENT_DIR = path.join(__dirname, '..', 'storage', 'attachments');
export const ODOMETER_DIR = path.join(__dirname, '..', 'storage', 'odometer');
fs.mkdirSync(RECEIPT_DIR, { recursive: true });
fs.mkdirSync(ODOMETER_DIR, { recursive: true });
fs.mkdirSync(ATTACHMENT_DIR, { recursive: true });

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
    storage: multer.diskStorage({
      destination: dir,
      filename: (_req, file, cb) => cb(null, `${crypto.randomBytes(16).toString('hex')}${types[file.mimetype]}`),
    }),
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
      // Content fingerprint of each file (spots the same receipt uploaded twice)
      Promise.all(files.map(async (f) => (f.sha256 = await hashFile(f.path))))
        .then(() => next())
        .catch((hashErr) => {
          removeFiles(dir, files.map((f) => f.filename));
          next(hashErr);
        });
    });
  };
}

export function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(filePath)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')));
  });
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

export function removeFile(fileName, dir = RECEIPT_DIR) {
  if (!fileName) return;
  fs.promises.unlink(path.join(dir, path.basename(fileName))).catch(() => {});
}

export function removeFiles(dir, fileNames = []) {
  fileNames.forEach((f) => removeFile(f, dir));
}
