// Removes notifications that link to a record which no longer exists (a deleted
// trip, expense, work order, vehicle, driver or user). Opening such a
// notification would only return "not found".
//   npm run notifications:clean
import '../config/env.js';
import { connectDB, disconnectDB } from '../config/db.js';
import Notification from '../models/Notification.js';
import Trip from '../models/Trip.js';
import Expense from '../models/Expense.js';
import WorkOrder from '../models/WorkOrder.js';
import Vehicle from '../models/Vehicle.js';
import Driver from '../models/Driver.js';
import User from '../models/User.js';

const MODELS = { trip: Trip, expense: Expense, work_order: WorkOrder, vehicle: Vehicle, driver: Driver, user: User };

await connectDB();
try {
  let removed = 0;
  for (const [entityType, Model] of Object.entries(MODELS)) {
    const ids = await Notification.distinct('entityId', { entityType, entityId: { $ne: null } });
    if (!ids.length) continue;
    const existing = new Set((await Model.find({ _id: { $in: ids } }).select('_id').lean()).map((d) => String(d._id)));
    const missing = ids.filter((id) => !existing.has(String(id)));
    if (!missing.length) continue;
    const res = await Notification.deleteMany({ entityType, entityId: { $in: missing } });
    removed += res.deletedCount;
    console.log(`  ${entityType.padEnd(11)} ${res.deletedCount} notification(s) about ${missing.length} deleted record(s)`);
  }
  console.log(removed ? `\nRemoved ${removed} orphaned notification(s).` : 'No orphaned notifications found.');
} finally {
  await disconnectDB();
}
