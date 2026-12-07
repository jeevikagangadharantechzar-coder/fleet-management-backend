import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';

/*
 * Uploaded files (receipts, odometer photos, vehicle / driver documents) are kept
 * INSIDE MongoDB using GridFS (bucket "uploads"), so they live and move with the
 * database – no separate folder to copy or lose.
 *
 * Every attachment sub-document keeps its random `fileName`; that same name is the
 * GridFS filename, so records saved before this change keep working once their
 * file has been imported (see importFilesFromDisk, run at server start).
 */
const BUCKET = 'uploads';
let bucket;

function getBucket() {
  if (!bucket) {
    const db = mongoose.connection.db;
    if (!db) throw new Error('Database not connected.');
    bucket = new mongoose.mongo.GridFSBucket(db, { bucketName: BUCKET });
  }
  return bucket;
}

export const sha256Of = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

// Stores a file's bytes under `fileName` (replacing nothing: callers use random names).
export function saveFile(fileName, buffer, { mimeType, originalName, sha256 } = {}) {
  return new Promise((resolve, reject) => {
    const up = getBucket().openUploadStream(fileName, {
      metadata: { mimeType, originalName, sha256: sha256 || sha256Of(buffer) },
    });
    up.once('error', reject);
    up.once('finish', () => resolve(up.id));
    up.end(buffer);
  });
}

export async function fileExists(fileName) {
  if (!fileName) return false;
  return !!(await mongoose.connection.db.collection(`${BUCKET}.files`).findOne({ filename: fileName }, { projection: { _id: 1 } }));
}

// Deletes stored files by name. Never throws (cleanup must not hide the real error).
export async function deleteFiles(fileNames = []) {
  const names = fileNames.filter(Boolean).map((n) => path.basename(n));
  if (!names.length) return;
  try {
    const docs = await mongoose.connection.db.collection(`${BUCKET}.files`).find({ filename: { $in: names } }, { projection: { _id: 1 } }).toArray();
    await Promise.all(docs.map((d) => getBucket().delete(d._id).catch(() => {})));
  } catch (err) {
    console.warn('File delete failed:', err.message);
  }
}

// Readable stream of a stored file, or null when it isn't in the database.
export async function openFile(fileName) {
  const doc = await mongoose.connection.db.collection(`${BUCKET}.files`).findOne({ filename: path.basename(fileName) }, { sort: { uploadDate: -1 } });
  if (!doc) return null;
  return { stream: getBucket().openDownloadStream(doc._id), length: doc.length };
}

/*
 * Folders that may still hold files saved to disk by older versions of the backend.
 * Extra folders (e.g. an old copy of the project) can be listed in .env:
 *   LEGACY_STORAGE_DIRS=E:\Fleet Management\backend\storage;D:\old\storage
 * Each folder is searched together with its receipts / odometer / attachments sub-folders.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
function legacyDirs() {
  const roots = [path.join(__dirname, '..', 'storage'), ...String(process.env.LEGACY_STORAGE_DIRS || '').split(';').map((s) => s.trim()).filter(Boolean)];
  return roots.flatMap((r) => [r, ...['receipts', 'odometer', 'attachments'].map((s) => path.join(r, s))]).filter((d) => fs.existsSync(d));
}

function findOnDisk(fileName, dirs) {
  for (const d of dirs) {
    const p = path.join(d, path.basename(fileName));
    if (fs.existsSync(p)) return p;
  }
  return null;
}

// Copies one disk file into the database if it is there. Returns true when the file is (now) stored.
export async function importOne(att, dirs = legacyDirs()) {
  if (!att?.fileName) return false;
  if (await fileExists(att.fileName)) return true;
  const p = findOnDisk(att.fileName, dirs);
  if (!p) return false;
  const buffer = await fs.promises.readFile(p);
  await saveFile(path.basename(att.fileName), buffer, { mimeType: att.mimeType, originalName: att.originalName, sha256: att.sha256 });
  return true;
}

/*
 * Server start: every attachment whose file is not yet in the database is looked
 * up in the old storage folders and imported. Safe to run again and again.
 * The disk copies are left alone (delete the folders yourself once you are happy).
 */
export async function importFilesFromDisk() {
  const dirs = legacyDirs();
  const db = mongoose.connection.db;
  const sources = [
    ['expenses', ['attachments']],
    ['vehicles', ['attachments']],
    ['drivers', ['attachments']],
    ['trips', ['startOdometerPhoto', 'endOdometerPhoto']],
  ];
  let imported = 0;
  const missing = [];
  for (const [col, fields] of sources) {
    const filter = { $or: fields.map((f) => ({ [`${f}.fileName`]: { $exists: true, $ne: null } })) };
    const cursor = db.collection(col).find(filter, { projection: Object.fromEntries(fields.map((f) => [f, 1])) });
    for await (const doc of cursor) {
      for (const f of fields) {
        const list = Array.isArray(doc[f]) ? doc[f] : doc[f] ? [doc[f]] : [];
        for (const att of list) {
          if (!att.fileName || (await fileExists(att.fileName))) continue;
          if (await importOne(att, dirs)) imported++;
          else missing.push(`${col}/${doc._id}: ${att.originalName || att.fileName}`);
        }
      }
    }
  }
  if (imported) console.log(`Moved ${imported} uploaded file(s) from disk into the database.`);
  if (missing.length) {
    console.warn(`${missing.length} uploaded file(s) are not in the database or any storage folder (set LEGACY_STORAGE_DIRS in .env if they are elsewhere). First few:\n  ${missing.slice(0, 5).join('\n  ')}`);
  }
}
