// Loads the sample fleet from scripts/data/demoFleet.js (idempotent: skips if present).
// Called by `npm run seed:demo`. Never runs automatically.
import User from '../models/User.js';
import Vehicle from '../models/Vehicle.js';
import Driver from '../models/Driver.js';
import Trip from '../models/Trip.js';
import Expense from '../models/Expense.js';
import WorkOrder from '../models/WorkOrder.js';
import { getNextTripNumber } from '../models/TripCounter.js';
import { nextCode } from '../models/Counter.js';
import { getSettings } from '../services/settings.service.js';
import { DAY, DEMO_DRIVERS, DEMO_EXPENSES, DEMO_TRIPS, DEMO_VEHICLES, DEMO_WORK_ORDERS, at } from './data/demoFleet.js';

export async function seedDemoFleet(admin) {
  if (await Vehicle.exists({ registrationNumber: DEMO_VEHICLES[0].registrationNumber })) {
    console.log('  demo fleet already loaded (npm run seed:reset to remove it)');
    return;
  }
  const settings = await getSettings();
  const typeClass = Object.fromEntries(settings.vehicleTypes.map((t) => [t.name, t.licenceClass]));

  const vehicles = {};
  for (const v of DEMO_VEHICLES) {
    if (!(v.type in typeClass)) throw new Error(`Vehicle type "${v.type}" is not in Settings → Vehicle types`);
    vehicles[v.registrationNumber] = await Vehicle.create({
      registrationNumber: v.registrationNumber,
      name: v.name,
      type: v.type,
      requiredLicenceClass: typeClass[v.type] || '',
      capacity: v.capacity,
      cargoCapacityKg: v.cargoCapacityKg,
      currentOdometer: v.currentOdometer,
      nextServiceKm: v.nextServiceKm,
      documents: v.docs.map(([documentType, documentNumber, days]) => ({ documentType, documentNumber, expiryDate: at(days * DAY) })),
      createdBy: admin._id,
    });
  }
  console.log(`  created  ${DEMO_VEHICLES.length} vehicles`);

  const drivers = {};
  for (const d of DEMO_DRIVERS) {
    const user = await User.findOne({ email: d.email });
    if (!user) continue;
    // Reuse an existing driver profile for this user (keeps the seed idempotent)
    const existing = await Driver.findOne({ user: user._id });
    if (existing) {
      drivers[d.email] = existing;
      continue;
    }
    drivers[d.email] = await Driver.create({ user: user._id, fullName: user.name, phone: d.phone, licenseNumber: d.licenseNumber, licenseExpiryDate: at(d.licenceDays * DAY), licenseClass: d.licenseClass, createdBy: admin._id });
  }
  console.log(`  created  ${Object.keys(drivers).length} driver profiles`);

  const trips = {};
  for (const t of DEMO_TRIPS) {
    const start = at(t.start);
    const end = new Date(start.getTime() + t.hours * 3600 * 1000);
    const done = ['Completed', 'Closed'].includes(t.status);
    const started = done || ['In Progress', 'Paused'].includes(t.status);
    trips[t.key] = await Trip.create({
      tripNumber: await getNextTripNumber(),
      tripTitle: t.title,
      customerName: t.customer,
      customerPhone: '9000000000',
      pickupLocation: t.from,
      destination: t.to,
      tripDate: start,
      scheduledStartTime: start,
      expectedEndTime: end,
      vehicle: t.vehicle ? vehicles[t.vehicle]._id : null,
      driver: t.driver ? drivers[t.driver]?._id : null,
      createdBy: admin._id,
      assignedBy: t.vehicle ? admin._id : null,
      purpose: 'Demo data',
      status: t.status,
      acceptedAt: t.status !== 'Assigned' && t.driver ? start : undefined,
      actualStartTime: started ? start : undefined,
      startingOdometer: t.startOdo,
      actualEndTime: done ? end : undefined,
      completedAt: done ? end : undefined,
      endingOdometer: t.endOdo,
      totalDistance: done ? t.endOdo - t.startOdo : undefined,
      reviewedBy: t.status === 'Closed' ? admin._id : undefined,
      reviewedAt: t.status === 'Closed' ? end : undefined,
      statusHistory: [{ action: 'CREATED', performedBy: admin._id, details: 'Demo data' }],
    });
    // keep stored statuses consistent with the trip state
    if (t.status === 'In Progress') {
      await Vehicle.updateOne({ _id: vehicles[t.vehicle]._id }, { status: 'on_trip' });
      await Driver.updateOne({ _id: drivers[t.driver]._id }, { status: 'on_trip' });
    }
  }
  console.log(`  created  ${DEMO_TRIPS.length} trips (Closed, In Progress, Assigned, Requested)`);

  for (const e of DEMO_EXPENSES) {
    const trip = trips[e.trip];
    await Expense.create({
      expenseNumber: await nextCode('EX'),
      trip: trip._id,
      vehicle: trip.vehicle,
      driver: trip.driver,
      submittedBy: (await Driver.findById(trip.driver)).user,
      category: e.category,
      amount: e.amount,
      currency: settings.company.currency,
      expenseDate: trip.actualStartTime || trip.scheduledStartTime,
      description: e.description,
      isHighValue: e.amount > settings.expenses.highValueThreshold,
      status: e.status,
      reviewedBy: e.status === 'Approved' ? admin._id : undefined,
      reviewedAt: e.status === 'Approved' ? new Date() : undefined,
      history: [{ action: 'submitted', by: admin._id, comment: 'Demo data' }],
    });
  }
  console.log(`  created  ${DEMO_EXPENSES.length} expenses`);

  for (const w of DEMO_WORK_ORDERS) {
    await WorkOrder.create({ woNumber: await nextCode('WO'), vehicle: vehicles[w.vehicle]._id, title: w.title, maintenanceType: w.maintenanceType, requestType: w.requestType, priority: w.priority, symptoms: w.symptoms, requestedBy: admin._id, progress: [{ note: 'Demo request', by: admin._id }] });
  }
  console.log(`  created  ${DEMO_WORK_ORDERS.length} work order(s)`);
}
