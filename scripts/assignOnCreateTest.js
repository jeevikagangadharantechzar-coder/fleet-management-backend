// "Assign now" on New Trip Request — test against the RUNNING server (npm run dev, then npm run test:assign).
// Covers: the trips.assign permission gate, status + driver notification when assigning at creation,
// assign-now together with manager approval, and the company "New trips need manager approval" setting.
// Builds its own roles, users, vehicle and driver, restores the setting and removes everything at the end.
import { connectDB, disconnectDB } from '../config/db.js';
import User from '../models/User.js';
import Role from '../models/Role.js';
import Vehicle from '../models/Vehicle.js';
import Driver from '../models/Driver.js';
import Trip from '../models/Trip.js';
import Notification from '../models/Notification.js';
import { ADMIN, call, check, loginAs, summary } from './lib/testClient.js';

const S = Date.now().toString(36).toUpperCase();
const PASS = 'Flow@12345';
const created = { roles: [], users: [], vehicles: [], drivers: [], trips: [] };
const hours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();
let A; // admin token
let originalApproval = null; // company setting to restore

async function makeRole(name, permissions) {
  const r = await call('POST', '/roles', { token: A, body: { name: `${name} ${S}`, permissions } });
  if (r.status !== 201) throw new Error(`role ${name}: ${JSON.stringify(r.json)}`);
  created.roles.push(r.json.data._id);
  return r.json.data.key;
}

async function makeUser(name, role) {
  const email = `${name.toLowerCase().replace(/\s+/g, '.')}.${S.toLowerCase()}@assign.test`;
  const r = await call('POST', '/users', { token: A, body: { name: `${name} ${S}`, email, role, password: PASS } });
  if (r.status !== 201) throw new Error(`user ${name}: ${JSON.stringify(r.json)}`);
  created.users.push(r.json.data._id);
  return { id: r.json.data._id, token: (await loginAs(email, PASS)).token };
}

const assignedNotice = (userId, tripId) => Notification.countDocuments({ recipient: userId, entityId: tripId, type: 'trip_assigned' });

async function run() {
  A = (await loginAs(ADMIN.email, ADMIN.password)).token;
  const settings = (await call('GET', '/settings', { token: A })).json.data;
  originalApproval = !!settings.trips?.requireApproval;
  if (originalApproval) await call('PUT', '/settings', { token: A, body: { trips: { requireApproval: false } } });
  const vtype = settings.vehicleTypes[0];
  const cls = vtype.licenceClass ? [vtype.licenceClass] : [settings.licenceClasses[0]];

  const creatorOnly = await makeUser('Assign Creator', await makeRole('Assign Creator', ['trips.view', 'trips.viewAll', 'trips.create']));
  const disp = await makeUser('Assign Dispatch', await makeRole('Assign Dispatch', ['trips.view', 'trips.viewAll', 'trips.create', 'trips.assign']));
  const mgr = await makeUser('Assign Mgr', await makeRole('Assign Mgr', ['trips.view', 'trips.viewAll', 'trips.approve']));
  const drvUser = await makeUser('Assign Driver', await makeRole('Assign Driver', ['trips.viewOwn', 'trips.accept']));

  const veh = await call('POST', '/vehicles', { token: A, body: { registrationNumber: `ASN${S}`.slice(0, 18), name: 'Assign Test Van', type: vtype.name, capacity: 4, currentOdometer: 100 } });
  const V = veh.json.data?._id;
  created.vehicles.push(V);
  const drv = await call('POST', '/drivers', { token: A, body: { user: drvUser.id, phone: '9000000009', licenseNumber: `DLA${S}`, licenseExpiryDate: hours(24 * 365), licenseClass: cls } });
  const D = drv.json.data?._id;
  created.drivers.push(D);
  check('fixtures: vehicle + driver registered', veh.status === 201 && drv.status === 201, [veh.json, drv.json]);

  const body = (startH, extra = {}) => ({
    tripTitle: `Assign test ${S}`,
    customerName: 'Test Customer',
    customerPhone: '9000000000',
    pickupLocation: 'Depot A',
    destination: 'Site B',
    scheduledStartTime: hours(startH),
    expectedEndTime: hours(startH + 2),
    purpose: 'Assign-now test',
    ...extra,
  });
  const create = async (token, b) => {
    const r = await call('POST', '/trips', { token, body: b });
    if (r.json.trip?._id) created.trips.push(r.json.trip._id);
    return r;
  };

  // 1. Permission gate
  const denied = await create(creatorOnly.token, body(200, { vehicle: V, driver: D }));
  check('trips.create without trips.assign cannot assign at creation -> 403', denied.status === 403, denied.json);
  const plain = await create(creatorOnly.token, body(200));
  check('...but can still create an unassigned request -> 201 Requested', plain.status === 201 && plain.json.trip?.status === 'Requested', plain.json);

  // 2. Assign now
  const now = await create(disp.token, body(210, { vehicle: V, driver: D }));
  check('dispatcher creates + assigns -> 201 Assigned', now.status === 201 && now.json.trip?.status === 'Assigned', now.json);
  check('vehicle and driver are saved on the trip', String(now.json.trip?.vehicle?._id) === String(V) && String(now.json.trip?.driver?._id) === String(D));
  check('driver is notified immediately', (await assignedNotice(drvUser.id, now.json.trip?._id)) === 1);
  const hist = now.json.trip?.assignmentHistory || [];
  check('assignment recorded in the trip history', hist.some((h) => h.action === 'INITIAL_ASSIGNMENT'));

  // 3. Assign now + manager approval
  const pend = await create(disp.token, body(220, { vehicle: V, driver: D, requiresApproval: true }));
  check('assign + approval -> 201 Pending Approval, vehicle/driver kept', pend.status === 201 && pend.json.trip?.status === 'Pending Approval' && !!pend.json.trip?.driver, pend.json);
  check('driver is NOT notified before approval', (await assignedNotice(drvUser.id, pend.json.trip?._id)) === 0);
  const appr = await call('PATCH', `/trips/${pend.json.trip?._id}/approve`, { token: mgr.token });
  check('manager approves -> Assigned', appr.status === 200 && appr.json.trip?.status === 'Assigned', appr.json);
  check('driver is notified once approved', (await assignedNotice(drvUser.id, pend.json.trip?._id)) === 1);

  // 4. Only drivers who can sign in are available
  const offUser = await makeUser('Assign Off', await makeRole('Assign Off', ['trips.viewOwn', 'trips.accept']));
  const off = await call('POST', '/drivers', { token: A, body: { user: offUser.id, phone: '9000000010', licenseNumber: `DLO${S}`, licenseExpiryDate: hours(24 * 365), licenseClass: cls } });
  const OFF = off.json.data?._id;
  created.drivers.push(OFF);
  await call('PATCH', `/users/${offUser.id}/status`, { token: A, body: { isActive: false } });
  const listed = (await call('GET', `/trips/available-drivers?startTime=${hours(300)}&endTime=${hours(302)}`, { token: disp.token })).json.drivers || [];
  check('driver with a deactivated app account is not offered', !listed.some((d) => d._id === OFF) && listed.some((d) => d._id === D));
  const offTrip = await create(disp.token, body(300, { vehicle: V, driver: OFF }));
  check('...and assigning them is refused -> 400', offTrip.status === 400 && /deactivated/i.test(offTrip.json.message), offTrip.json);

  // 5. Company setting "New trips need manager approval"
  await call('PUT', '/settings', { token: A, body: { trips: { requireApproval: true } } });
  const forced = await create(disp.token, body(230, { requiresApproval: false }));
  check('company approval setting is enforced -> Pending Approval', forced.status === 201 && forced.json.trip?.status === 'Pending Approval', forced.json);
  await call('PUT', '/settings', { token: A, body: { trips: { requireApproval: false } } });
  const free = await create(disp.token, body(240));
  check('with the setting off, a plain request is Requested again', free.status === 201 && free.json.trip?.status === 'Requested', free.json);
}

async function cleanup() {
  if (A && originalApproval !== null) await call('PUT', '/settings', { token: A, body: { trips: { requireApproval: originalApproval } } }).catch(() => {});
  const tripIds = created.trips.filter(Boolean);
  await Notification.deleteMany({ $or: [{ recipient: { $in: created.users } }, { entityId: { $in: tripIds } }] });
  await Trip.deleteMany({ $or: [{ _id: { $in: tripIds } }, { vehicle: { $in: created.vehicles.filter(Boolean) } }] });
  await Driver.deleteMany({ _id: { $in: created.drivers.filter(Boolean) } });
  await Vehicle.deleteMany({ _id: { $in: created.vehicles.filter(Boolean) } });
  await User.deleteMany({ _id: { $in: created.users } });
  await Role.deleteMany({ _id: { $in: created.roles } });
}

await connectDB();
try {
  await run();
} catch (err) {
  console.error('\nAssign-now test crashed. Is the server running (npm run dev)?\n', err);
  process.exitCode = 1;
} finally {
  await cleanup();
  summary();
  await disconnectDB();
}
