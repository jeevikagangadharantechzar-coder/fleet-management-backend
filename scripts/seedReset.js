// Removes the DEMO fleet loaded by `npm run seed:demo` (vehicles/licences starting
// with "DEMO-" and every trip, expense, work order and notification tied to them).
// Users, roles and real data are left untouched.   npm run seed:reset
import '../config/env.js';
import { connectDB, disconnectDB } from '../config/db.js';
import Vehicle from '../models/Vehicle.js';
import Driver from '../models/Driver.js';
import Trip from '../models/Trip.js';
import Expense from '../models/Expense.js';
import WorkOrder from '../models/WorkOrder.js';
import Notification from '../models/Notification.js';
import { DEMO_MARK } from './data/demoFleet.js';

await connectDB();
try {
  const rx = new RegExp(`^${DEMO_MARK}`);
  const vehicles = await Vehicle.find({ registrationNumber: rx }).distinct('_id');
  const drivers = await Driver.find({ licenseNumber: rx }).distinct('_id');
  const trips = await Trip.find({ $or: [{ vehicle: { $in: vehicles } }, { driver: { $in: drivers } }, { purpose: 'Demo data' }] }).distinct('_id');
  const wos = await WorkOrder.find({ vehicle: { $in: vehicles } }).distinct('_id');
  const r = await Promise.all([
    Expense.deleteMany({ $or: [{ trip: { $in: trips } }, { vehicle: { $in: vehicles } }] }),
    Notification.deleteMany({ entityId: { $in: [...trips, ...wos, ...vehicles, ...drivers] } }),
    WorkOrder.deleteMany({ _id: { $in: wos } }),
    Trip.deleteMany({ _id: { $in: trips } }),
  ]);
  await Driver.deleteMany({ _id: { $in: drivers } });
  await Vehicle.deleteMany({ _id: { $in: vehicles } });
  console.log(`Removed demo data: ${vehicles.length} vehicles, ${drivers.length} drivers, ${trips.length} trips, ${r[0].deletedCount} expenses, ${wos.length} work orders.`);
} finally {
  await disconnectDB();
}
