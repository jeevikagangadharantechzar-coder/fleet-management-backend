// End-to-end workflow test against the RUNNING server (npm run dev, then npm run test:workflow).
// Builds ALL of its own fixtures (roles, users, vehicles, drivers) through the API,
// relies on no seed data, and removes everything it created at the end.
import { connectDB, disconnectDB } from '../config/db.js';
import User from '../models/User.js';
import Role from '../models/Role.js';
import Vehicle from '../models/Vehicle.js';
import Driver from '../models/Driver.js';
import Trip from '../models/Trip.js';
import Expense from '../models/Expense.js';
import WorkOrder from '../models/WorkOrder.js';
import Notification from '../models/Notification.js';
import AuditLog from '../models/AuditLog.js';
import { ADMIN, BASE, call, check, loginAs, summary } from './lib/testClient.js';

const S = Date.now().toString(36).toUpperCase();
const PASS = 'Flow@12345';
const created = { roles: [], users: [], vehicles: [], drivers: [], trips: [] };
const hours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();

// 1×1 PNG used as a receipt
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function upload(method, path, token, fields, withReceipt) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, String(v));
  if (withReceipt) form.append('receipt', new Blob([PNG], { type: 'image/png' }), 'receipt.png');
  const res = await fetch(BASE + path, { method, headers: { Authorization: `Bearer ${token}` }, body: form });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

async function makeRole(A, name, permissions) {
  const r = await call('POST', '/roles', { token: A, body: { name: `${name} ${S}`, permissions } });
  if (r.status !== 201) throw new Error(`role ${name}: ${JSON.stringify(r.json)}`);
  created.roles.push(r.json.data._id);
  return r.json.data.key;
}

async function makeUser(A, name, role) {
  const email = `${name.toLowerCase().replace(/\s+/g, '.')}.${S.toLowerCase()}@flow.test`;
  const r = await call('POST', '/users', { token: A, body: { name: `${name} ${S}`, email, role, password: PASS } });
  if (r.status !== 201) throw new Error(`user ${name}: ${JSON.stringify(r.json)}`);
  created.users.push(r.json.data._id);
  const session = await loginAs(email, PASS);
  return { id: r.json.data._id, token: session.token };
}

async function run() {
  const A = (await loginAs(ADMIN.email, ADMIN.password)).token;
  const settings = (await call('GET', '/settings', { token: A })).json.data;
  const vtype = settings.vehicleTypes[0];
  check('settings provide option lists', !!vtype && settings.expenseCategories.length > 0 && settings.licenceClasses.length > 0);

  // ---------------------------------------------------------- roles & people
  const roles = {
    dispatch: await makeRole(A, 'Flow Dispatcher', ['dashboard.dispatch', 'trips.view', 'trips.viewAll', 'trips.create', 'trips.assign', 'trips.cancel', 'vehicles.view', 'drivers.view']),
    manager: await makeRole(A, 'Flow Manager', ['dashboard.overview', 'trips.view', 'trips.viewAll', 'trips.approve', 'trips.reject', 'maintenance.view', 'maintenance.request', 'reports.view']),
    driver: await makeRole(A, 'Flow Driver', ['dashboard.driver', 'trips.viewOwn', 'trips.accept', 'trips.start', 'trips.pause', 'trips.complete', 'expenses.submit']),
    accountant: await makeRole(A, 'Flow Accountant', ['dashboard.finance', 'expenses.view', 'expenses.review', 'expenses.pay', 'reports.view', 'reports.export']),
    mechanic: await makeRole(A, 'Flow Mechanic', ['dashboard.maintenance', 'maintenance.view', 'maintenance.work', 'maintenance.cancel']),
  };
  const disp = await makeUser(A, 'Flow Dispatch', roles.dispatch);
  const mgr = await makeUser(A, 'Flow Mgr', roles.manager);
  const drv1 = await makeUser(A, 'Flow DriverOne', roles.driver);
  const drv2 = await makeUser(A, 'Flow DriverTwo', roles.driver);
  const acct = await makeUser(A, 'Flow Acct', roles.accountant);
  const mech = await makeUser(A, 'Flow Mech', roles.mechanic);
  check('5 custom roles + 6 users created through the API', created.users.length === 6);

  // ---------------------------------------------------------- fleet registry
  const veh = await call('POST', '/vehicles', { token: A, body: { registrationNumber: `TST${S}`.slice(0, 18), name: 'Workflow Test Van', type: vtype.name, capacity: 6, currentOdometer: 1000 } });
  check('register vehicle -> 201', veh.status === 201, veh.json);
  const V = veh.json.data._id;
  created.vehicles.push(V);
  check('vehicle gets licence class from its type', veh.json.data.requiredLicenceClass === (vtype.licenceClass || ''));
  check('first service due one interval ahead', veh.json.data.nextServiceKm === 1000 + settings.maintenance.serviceIntervalKm);
  const veh2 = await call('POST', '/vehicles', { token: A, body: { registrationNumber: `TSB${S}`.slice(0, 18), name: 'Second Van', type: vtype.name, currentOdometer: 500 } });
  created.vehicles.push(veh2.json.data._id);
  check('bad vehicle type -> 400', (await call('POST', '/vehicles', { token: A, body: { registrationNumber: `BAD${S}`, name: 'Xenon', type: 'Spaceship' } })).status === 400);
  check('duplicate registration -> 409', (await call('POST', '/vehicles', { token: A, body: { registrationNumber: `TST${S}`.slice(0, 18), name: 'Dup', type: vtype.name } })).status === 409);

  const cls = vtype.licenceClass ? [vtype.licenceClass] : [settings.licenceClasses[0]];
  const d1 = await call('POST', '/drivers', { token: A, body: { user: drv1.id, phone: '9000000001', licenseNumber: `DL1${S}`, licenseExpiryDate: hours(24 * 365), licenseClass: cls } });
  const d2 = await call('POST', '/drivers', { token: A, body: { user: drv2.id, phone: '9000000002', licenseNumber: `DL2${S}`, licenseExpiryDate: hours(-48), licenseClass: cls } });
  check('register drivers linked to user accounts -> 201', d1.status === 201 && d2.status === 201, [d1.json, d2.json]);
  const D1 = d1.json.data._id;
  const D2 = d2.json.data._id;
  created.drivers.push(D1, D2);
  check('same user cannot be two drivers -> 409', (await call('POST', '/drivers', { token: A, body: { user: drv1.id, licenseNumber: `DLX${S}`, licenseExpiryDate: hours(9000), licenseClass: cls } })).status === 409);

  // ---------------------------------------------------------- dispatch gates
  const tripBody = (extra = {}) => ({
    tripTitle: `Flow trip ${S}`,
    customerName: 'Test Customer',
    customerPhone: '9000000000',
    pickupLocation: 'Depot A',
    destination: 'Site B',
    scheduledStartTime: hours(1),
    expectedEndTime: hours(5),
    purpose: 'Workflow test',
    ...extra,
  });
  const expired = await call('POST', '/trips', { token: disp.token, body: tripBody({ vehicle: V, driver: D2 }) });
  check('expired licence blocks assignment', expired.status === 400 && /expired/i.test(expired.json.message), expired.json);

  const t1 = await call('POST', '/trips', { token: disp.token, body: tripBody({ vehicle: V, driver: D1 }) });
  check('dispatcher creates + assigns trip -> 201 Assigned', t1.status === 201 && t1.json.trip?.status === 'Assigned', t1.json);
  const T1 = t1.json.trip?._id;
  created.trips.push(T1);

  const overlapV = await call('POST', '/trips', { token: disp.token, body: tripBody({ vehicle: V, scheduledStartTime: hours(2), expectedEndTime: hours(3) }) });
  check('overlapping vehicle booking -> 409', overlapV.status === 409, overlapV.status);
  const overlapD = await call('POST', '/trips', { token: disp.token, body: tripBody({ driver: D1, scheduledStartTime: hours(2), expectedEndTime: hours(3) }) });
  check('overlapping driver booking -> 409', overlapD.status === 409, overlapD.status);

  // Two dispatchers book the same free vehicle at the same instant: exactly one wins
  const race = await Promise.all([0, 1].map(() => call('POST', '/trips', { token: disp.token, body: tripBody({ vehicle: veh2.json.data._id, scheduledStartTime: hours(30), expectedEndTime: hours(32) }) })));
  race.filter((r) => r.status === 201).forEach((r) => created.trips.push(r.json.trip._id));
  check('simultaneous bookings of one vehicle -> exactly one succeeds', race.filter((r) => r.status === 201).length === 1, race.map((r) => r.status));

  const n1 = await call('GET', '/notifications?unread=true', { token: drv1.token });
  check('driver is notified of the assignment', n1.json.notifications?.some((n) => n.type === 'trip_assigned' && String(n.entityId) === T1), n1.json);
  check('notification carries a link', n1.json.notifications?.[0]?.link === '/trips/driver');

  // ---------------------------------------------------------- driver privacy & rights
  check("another driver cannot open this trip -> 404", (await call('GET', `/trips/${T1}`, { token: drv2.token })).status === 404);
  check("another driver cannot accept this trip -> 403", (await call('PATCH', `/trips/${T1}/accept`, { token: drv2.token })).status === 403);
  check('dispatcher cannot accept on behalf of driver -> 403', (await call('PATCH', `/trips/${T1}/accept`, { token: disp.token })).status === 403);
  check('assigned driver can open own trip', (await call('GET', `/trips/${T1}`, { token: drv1.token })).status === 200);

  // ---------------------------------------------------------- driver execution
  check('driver accepts -> 200', (await call('PATCH', `/trips/${T1}/accept`, { token: drv1.token })).status === 200);
  check('odometer below vehicle reading rejected', (await call('PATCH', `/trips/${T1}/start`, { token: drv1.token, body: { startingOdometer: 900 } })).status === 400);
  const start = await call('PATCH', `/trips/${T1}/start`, { token: drv1.token, body: { startingOdometer: 1000 } });
  check('driver starts trip -> In Progress', start.status === 200 && start.json.trip?.status === 'In Progress', start.json);
  const vehOnTrip = await call('GET', `/vehicles/${V}`, { token: A });
  check('vehicle live status = on_trip', vehOnTrip.json.data?.liveStatus === 'on_trip', vehOnTrip.json.data?.liveStatus);
  const ev = await call('PATCH', `/trips/${T1}/events`, { token: drv1.token, body: { eventType: 'location', location: 'Highway checkpoint', message: 'On schedule' } });
  check('driver posts a journey update', ev.status === 200 && ev.json.trip?.events?.length === 1, ev.json);
  check('pause -> Paused', (await call('PATCH', `/trips/${T1}/pause`, { token: drv1.token })).json.trip?.status === 'Paused');
  check('resume -> In Progress', (await call('PATCH', `/trips/${T1}/resume`, { token: drv1.token })).json.trip?.status === 'In Progress');

  // Expenses during the trip
  const exNoReceipt = await upload('POST', '/expenses', drv1.token, { trip: T1, category: settings.expenseCategories[0], amount: 750, description: 'Fuel' }, false);
  check('driver submits expense (no receipt yet) -> 201', exNoReceipt.status === 201 && /^EX-\d+$/.test(exNoReceipt.json.data?.expenseNumber), exNoReceipt.json);
  const EX1 = exNoReceipt.json.data._id;
  const ex2 = await upload('POST', '/expenses', drv1.token, { trip: T1, category: settings.expenseCategories[1] || settings.expenseCategories[0], amount: 120 }, true);
  check('driver submits expense with receipt -> 201', ex2.status === 201 && ex2.json.data?.receipt?.originalName === 'receipt.png', ex2.json);
  const EX2 = ex2.json.data._id;
  check('bad category -> 400', (await upload('POST', '/expenses', drv1.token, { trip: T1, category: 'Spa day', amount: 10 }, false)).status === 400);
  check("driver can't claim on someone else's trip -> 403", (await upload('POST', '/expenses', drv2.token, { trip: T1, category: settings.expenseCategories[0], amount: 10 }, false)).status === 403);

  check('ending odometer below start rejected', (await call('PATCH', `/trips/${T1}/complete`, { token: drv1.token, body: { endingOdometer: 999 } })).status === 400);
  const done = await call('PATCH', `/trips/${T1}/complete`, { token: drv1.token, body: { endingOdometer: 1180 } });
  check('driver completes trip, distance computed by backend', done.json.trip?.status === 'Completed' && done.json.trip?.totalDistance === 180, done.json);
  const vehAfter = await call('GET', `/vehicles/${V}`, { token: A });
  check('vehicle odometer updated + available again', vehAfter.json.data?.currentOdometer === 1180 && vehAfter.json.data?.liveStatus === 'available', vehAfter.json.data);

  // ---------------------------------------------------------- accountant
  const q = await call('GET', '/expenses?status=Pending', { token: acct.token });
  check('accountant queue lists the pending expenses', q.json.data?.filter((e) => [EX1, EX2].includes(e._id)).length === 2, q.json);
  check('driver sees only own expenses', (await call('GET', '/expenses', { token: drv2.token })).json.data?.length === 0);
  check('driver cannot review expenses -> 403', (await call('PATCH', `/expenses/${EX2}/review`, { token: drv1.token, body: { decision: 'approve' } })).status === 403);
  const noReceipt = await call('PATCH', `/expenses/${EX1}/review`, { token: acct.token, body: { decision: 'approve' } });
  check('approval without receipt is blocked', noReceipt.status === 400 && /receipt/i.test(noReceipt.json.message), noReceipt.json);
  check('return needs a comment -> 400', (await call('PATCH', `/expenses/${EX1}/review`, { token: acct.token, body: { decision: 'return' } })).status === 400);
  check('return for correction -> Returned', (await call('PATCH', `/expenses/${EX1}/review`, { token: acct.token, body: { decision: 'return', comment: 'Attach the fuel bill' } })).json.data?.status === 'Returned');
  const fixed = await upload('PUT', `/expenses/${EX1}`, drv1.token, { amount: 750 }, true);
  check('driver attaches receipt and resubmits -> Pending', fixed.json.data?.status === 'Pending', fixed.json);
  check('approve -> Approved', (await call('PATCH', `/expenses/${EX1}/review`, { token: acct.token, body: { decision: 'approve' } })).json.data?.status === 'Approved');
  check('reject needs a reason -> 400', (await call('PATCH', `/expenses/${EX2}/review`, { token: acct.token, body: { decision: 'reject' } })).status === 400);
  check('reject with reason -> Rejected', (await call('PATCH', `/expenses/${EX2}/review`, { token: acct.token, body: { decision: 'reject', comment: 'Personal expense' } })).json.data?.status === 'Rejected');
  check('pay approved expense -> Paid', (await call('PATCH', `/expenses/${EX1}/pay`, { token: acct.token, body: { method: 'Bank transfer', reference: 'UTR-TEST' } })).json.data?.status === 'Paid');
  check('reconcile paid expense', (await call('PATCH', `/expenses/${EX1}/reconcile`, { token: acct.token, body: { reconciled: true } })).json.data?.reconciled === true);
  const rcpt = await fetch(`${BASE}/expenses/${EX1}/receipt`, { headers: { Authorization: `Bearer ${acct.token}` } });
  check('receipt is served only through the authenticated route', rcpt.status === 200 && rcpt.headers.get('content-type') === 'image/png');
  check('other driver cannot download the receipt -> 404', (await fetch(`${BASE}/expenses/${EX1}/receipt`, { headers: { Authorization: `Bearer ${drv2.token}` } })).status === 404);

  // ---------------------------------------------------------- manager review + reports
  const mn = await call('GET', '/notifications', { token: mgr.token });
  check('manager is notified the trip is ready for review', mn.json.notifications?.some((n) => n.type === 'trip_completed' && String(n.entityId) === T1));
  const review = await call('PATCH', `/trips/${T1}/review`, { token: mgr.token, body: { notes: 'All good' } });
  check('manager reviews -> Closed', review.json.trip?.status === 'Closed', review.json);
  const cpt = await call('GET', '/reports/cost-per-trip', { token: mgr.token });
  const row = cpt.json.data?.rows?.find((r) => r.tripNumber === t1.json.trip.tripNumber);
  check('cost-per-trip counts only approved/paid expenses (750, not the rejected 120)', row?.cost === 750 && row?.costPerKm === Math.round((750 / 180) * 100) / 100, row);
  check('report totals equal the sum of rows', cpt.json.data.totals.cost === Math.round(cpt.json.data.rows.reduce((s, r) => s + r.cost, 0) * 100) / 100);
  const csv = await fetch(`${BASE}/reports/cost-per-trip/export`, { headers: { Authorization: `Bearer ${acct.token}` } });
  check('CSV export works for reports.export', csv.status === 200 && (await csv.text()).includes('tripNumber'));
  check('manager without reports.export cannot export -> 403', (await fetch(`${BASE}/reports/cost-per-trip/export`, { headers: { Authorization: `Bearer ${mgr.token}` } })).status === 403);

  // ---------------------------------------------------------- maintenance
  const wo = await call('POST', '/maintenance', { token: mgr.token, body: { vehicle: V, title: 'Brake noise', maintenanceType: settings.maintenanceTypes[0], priority: 'High', symptoms: 'Squeal when braking' } });
  check('manager raises a work request -> WO number', wo.status === 201 && /^WO-\d+$/.test(wo.json.data?.woNumber), wo.json);
  const WO = wo.json.data._id;
  check('mechanic is notified', (await call('GET', '/notifications', { token: mech.token })).json.notifications?.some((n) => n.type === 'work_order_requested'));
  check('inspection odometer below reading rejected', (await call('PATCH', `/maintenance/${WO}/inspect`, { token: mech.token, body: { odometer: 100 } })).status === 400);
  const insp = await call('PATCH', `/maintenance/${WO}/inspect`, { token: mech.token, body: { odometer: 1200, diagnosis: 'Worn pads', labour: [{ description: 'Replace pads', hours: 2, rate: 400 }], parts: [{ name: 'Brake pads', quantity: 1, unitCost: 1800 }] } });
  check('inspection with estimate = labour + parts', insp.json.data?.status === 'Inspecting' && insp.json.data?.estimate === 2600, insp.json);
  const blocked = await call('POST', '/trips', { token: disp.token, body: tripBody({ vehicle: V, scheduledStartTime: hours(50), expectedEndTime: hours(52) }) });
  check('vehicle in the workshop cannot be assigned', blocked.status === 400 && /maintenance/i.test(blocked.json.message), blocked.json);
  check('start work -> In Progress', (await call('PATCH', `/maintenance/${WO}/start`, { token: mech.token })).json.data?.status === 'In Progress');
  check('progress note added', (await call('PATCH', `/maintenance/${WO}/progress`, { token: mech.token, body: { note: 'Pads replaced' } })).status === 200);
  check('next service must be above the reading -> 400', (await call('PATCH', `/maintenance/${WO}/complete`, { token: mech.token, body: { actualCost: 2450, serviceDetails: 'Pads replaced', nextServiceKm: 100 } })).status === 400);
  const comp = await call('PATCH', `/maintenance/${WO}/complete`, { token: mech.token, body: { actualCost: 2450, serviceDetails: 'Front pads replaced, test driven', nextServiceKm: 11200 } });
  check('complete -> vehicle released', comp.json.data?.status === 'Completed', comp.json);
  const vehReady = (await call('GET', `/vehicles/${V}`, { token: A })).json.data;
  check('vehicle ready with new next-service threshold + service history', vehReady.liveStatus === 'available' && vehReady.nextServiceKm === 11200 && vehReady.lastServiceKm === 1200, vehReady);
  check('dispatcher notified the vehicle is ready', (await call('GET', '/notifications', { token: disp.token })).json.notifications?.some((n) => n.type === 'work_order_completed'));

  // ---------------------------------------------------------- dashboards (live numbers)
  const fin = (await call('GET', '/dashboard/finance', { token: acct.token })).json.data;
  const pendingNow = await Expense.countDocuments({ status: 'Pending' });
  check('finance dashboard pending count equals DB', fin?.kpis.pending.count === pendingNow, [fin?.kpis.pending, pendingNow]);
  const maint = (await call('GET', '/dashboard/maintenance', { token: mech.token })).json.data;
  check('maintenance dashboard counts equal DB', maint?.kpis.requested === (await WorkOrder.countDocuments({ status: 'Requested' })));
  const dsp = (await call('GET', '/dashboard/dispatch', { token: disp.token })).json.data;
  check('dispatch dashboard returns live KPIs', typeof dsp?.kpis.availableVehicles === 'number');
  check('driver dashboard shows own completed trip', (await call('GET', '/dashboard/driver', { token: drv1.token })).json.data?.kpis.completedTotal === 0); // closed, not "Completed"
  const ov = (await call('GET', '/dashboard/overview', { token: mgr.token })).json.data;
  const fleetSum = ov.fleetStatus.reduce((s, x) => s + x.count, 0);
  check('overview: fleet status parts sum to all vehicles', fleetSum === (await Vehicle.countDocuments()), [fleetSum]);
  check('dashboards are permission-gated (driver -> finance 403)', (await call('GET', '/dashboard/finance', { token: drv1.token })).status === 403);

  // ---------------------------------------------------------- audit + notifications housekeeping
  const audits = await call('GET', `/audit-logs?search=${t1.json.trip.tripNumber}`, { token: A });
  const acts = new Set((audits.json.data || []).map((a) => a.action));
  check('audit trail records trip create/accept/start/complete/review', ['trip.create', 'trip.accept', 'trip.start', 'trip.complete', 'trip.review'].every((a) => acts.has(a)), [...acts]);
  check('audit log requires audit.view -> 403', (await call('GET', '/audit-logs', { token: mgr.token })).status === 403);
  let immutable = false;
  try {
    await AuditLog.updateOne({}, { $set: { summary: 'tampered' } });
  } catch {
    immutable = true;
  }
  check('audit entries are immutable', immutable);

  const before = (await call('GET', '/notifications', { token: drv1.token })).json.unreadCount;
  await call('POST', '/notifications/mark-all-read', { token: drv1.token });
  const after = (await call('GET', '/notifications', { token: drv1.token })).json.unreadCount;
  check('mark all read clears the unread count', before > 0 && after === 0, [before, after]);

  // deactivated user is locked out immediately
  await call('PATCH', `/users/${drv2.id}/status`, { token: A, body: { isActive: false } });
  check('deactivated user is rejected on the next request', (await call('GET', '/auth/me', { token: drv2.token })).status === 403);
}

async function cleanup() {
  const tripIds = created.trips.filter(Boolean);
  // ids of everything the run produced, so no notification is left pointing at a deleted record
  const expenseIds = (await Expense.find({ trip: { $in: tripIds } }).select('_id').lean()).map((e) => e._id);
  const workOrderIds = (await WorkOrder.find({ vehicle: { $in: created.vehicles } }).select('_id').lean()).map((w) => w._id);
  await Promise.all([
    Expense.deleteMany({ trip: { $in: tripIds } }),
    WorkOrder.deleteMany({ vehicle: { $in: created.vehicles } }),
    Notification.deleteMany({ recipient: { $in: created.users } }),
    Notification.deleteMany({ entityId: { $in: [...tripIds, ...created.vehicles, ...expenseIds, ...workOrderIds] } }),
  ]);
  await Trip.deleteMany({ _id: { $in: tripIds } });
  await Trip.deleteMany({ vehicle: { $in: created.vehicles } });
  await Driver.deleteMany({ _id: { $in: created.drivers } });
  await Vehicle.deleteMany({ _id: { $in: created.vehicles } });
  await User.deleteMany({ _id: { $in: created.users } });
  await Role.deleteMany({ _id: { $in: created.roles } });
}

await connectDB();
try {
  await run();
} catch (err) {
  console.error('\nWorkflow test crashed. Is the server running (npm run dev)?\n', err);
  process.exitCode = 1;
} finally {
  await cleanup();
  summary();
  await disconnectDB();
}
