import mongoose from 'mongoose';
import AppError from './AppError.js';

/*
 * Short-lived locks for concurrency-safe assignment on a standalone MongoDB
 * (no transactions). A lock is a document whose _id is the resource key
 * ("vehicle:<id>", "driver:<id>"); the unique _id makes acquiring atomic.
 * Expired locks (crash mid-request) are removed by a TTL index and also
 * overwritten once stale, so a resource can never stay locked.
 *
 *   await withLocks(['vehicle:123', 'driver:456'], async () => { check + save });
 */
const lockSchema = new mongoose.Schema(
  { _id: String, expiresAt: { type: Date, required: true } },
  { versionKey: false },
);
lockSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const ResourceLock = mongoose.models.ResourceLock || mongoose.model('ResourceLock', lockSchema);

const TTL_MS = 15000;
const WAIT_MS = 4000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function acquire(key) {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const now = new Date();
    try {
      // Take the lock if free, or if the previous holder's lock has expired.
      await ResourceLock.findOneAndUpdate(
        { _id: key, expiresAt: { $lt: now } },
        { $set: { expiresAt: new Date(now.getTime() + TTL_MS) } },
        { upsert: true },
      );
      return;
    } catch (err) {
      if (err.code !== 11000) throw err; // 11000 = someone else holds it
      if (Date.now() > deadline) {
        throw new AppError('This vehicle or driver is being assigned by someone else right now. Please try again.', 409);
      }
      await sleep(80 + Math.random() * 120);
    }
  }
}

export async function withLocks(keys, fn) {
  // Sorted to avoid deadlocks when two requests lock the same pair.
  const list = [...new Set(keys.filter(Boolean))].sort();
  const held = [];
  try {
    for (const k of list) {
      await acquire(k);
      held.push(k);
    }
    return await fn();
  } finally {
    if (held.length) await ResourceLock.deleteMany({ _id: { $in: held } });
  }
}

export const lockKeys = ({ vehicle, driver } = {}) => [vehicle && `vehicle:${vehicle}`, driver && `driver:${driver}`];
