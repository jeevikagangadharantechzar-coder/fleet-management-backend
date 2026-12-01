// Builds a Postman collection (v2.1) of the whole API with REAL example responses.
//
//   npm run dev                 (server must be running)
//   npm run docs:postman
//
// Like the workflow test, it creates its own demo data through the API (roles,
// users, vehicles, drivers, trips, expenses, work orders), records every request
// and its 2xx response, then deletes that data again. Your real records are not
// changed (exchange rates / fraud settings are restored afterwards).
//
// Output (import both into Postman → Import):
//   docs/postman/FleetManagement.postman_collection.json
//   docs/postman/FleetManagement.postman_environment.json
import fs from 'node:fs';
import path from 'node:path';
import { connectDB, disconnectDB } from '../config/db.js';
import User from '../models/User.js';
import Role from '../models/Role.js';
import Vehicle from '../models/Vehicle.js';
import Driver from '../models/Driver.js';
import Trip from '../models/Trip.js';
import Expense from '../models/Expense.js';
import WorkOrder from '../models/WorkOrder.js';
import Notification from '../models/Notification.js';
import { ADMIN, BASE, call, loginAs } from './lib/testClient.js';

const OUT_DIR = path.resolve('docs/postman');
const S = Date.now().toString(36).toUpperCase().slice(-5);
const PASS = 'Demo@12345';
const created = { roles: [], users: [], vehicles: [], drivers: [], trips: [] };
let restoreSettings = null;
const problems = [];

const CHENNAI = { lat: 13.0827, lng: 80.2707, accuracy: 20 };
const ON_ROUTE = { lat: 12.9675, lng: 79.9419, accuracy: 20 };
const OFF_ROUTE = { lat: 11.9416, lng: 79.8083, accuracy: 20 };
const VELLORE = { lat: 12.9165, lng: 79.1325, accuracy: 20 };
const hours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PNG2 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

// ------------------------------------------------------------------ recorder
const ROLES = ['admin', 'dispatcher', 'manager', 'driver', 'accountant', 'mechanic'];
const tokens = {};
const folders = new Map(); // folder name -> { description, item: [] }
const idVars = new Map(); // real id -> postman variable name
const useVar = (name, id) => (id && idVars.set(String(id), name), id);

const STATUS_TEXT = { 200: 'OK', 201: 'Created' };

function templ(str) {
  let s = String(str);
  for (const [id, name] of idVars) s = s.split(id).join(`{{${name}}}`);
  return s;
}

// Keep examples short and free of secrets: tokens redacted, result lists cut to 2 rows
const LIST_KEYS = new Set(['data', 'trips', 'notifications', 'rows', 'items', 'recent', 'logs', 'upcoming', 'activity']);
function sanitize(v, key = '') {
  if (Array.isArray(v)) return (LIST_KEYS.has(key) ? v.slice(0, 2) : v).map((x) => sanitize(x));
  if (v && typeof v === 'object') {
    const out = {};
    const entries = Object.entries(v);
    for (const [k, x] of key === 'rates' ? entries.slice(0, 6) : entries) {
      out[k] = k === 'token' && typeof x === 'string' ? '<JWT – saved automatically by the Tests script>' : k === 'password' ? undefined : sanitize(x, k);
    }
    return out;
  }
  return v;
}

function urlObject(p) {
  const [pathname, qs] = templ(p).split('?');
  const url = { raw: `{{baseUrl}}${templ(p)}`, host: ['{{baseUrl}}'], path: pathname.split('/').filter(Boolean) };
  if (qs) url.query = qs.split('&').map((kv) => ({ key: kv.split('=')[0], value: decodeURIComponent(kv.split('=').slice(1).join('=')) }));
  return url;
}

/*
 * rec({ folder, name, as, method, path, body, form, files, desc, tag, setVar })
 *   as     role whose token is used (null = no auth)
 *   form   multipart text fields; files = { fieldName: [buffer, filename] }
 *   setVar { varName: 'data._id' } -> Tests script that stores the id for later requests
 *   tag    'NEW' | 'UPDATED' – shown in the request name
 */
async function rec({ folder, name, as = 'admin', method = 'GET', path: p, body, form, files, desc = '', tag, setVar }) {
  const headers = as ? { Authorization: `Bearer ${tokens[as]}` } : {};
  let reqBody;
  if (form || files) {
    reqBody = new FormData();
    for (const [k, v] of Object.entries(form || {})) reqBody.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    for (const [k, [buf, fname]] of Object.entries(files || {})) reqBody.append(k, new Blob([buf], { type: 'image/png' }), fname);
  } else if (body) {
    headers['Content-Type'] = 'application/json';
    reqBody = JSON.stringify(body);
  }
  const res = await fetch(BASE + p, { method, headers, body: reqBody });
  const ct = res.headers.get('content-type') || '';
  let json = null;
  let text;
  if (ct.includes('json')) {
    json = await res.json();
    text = JSON.stringify(sanitize(json), null, 2);
  } else if (ct.includes('csv') || ct.includes('text')) {
    text = (await res.text()).split('\n').slice(0, 4).join('\n');
  } else {
    const bytes = (await res.arrayBuffer()).byteLength;
    text = `<binary file: ${ct}, ${bytes} bytes – show it as an image / download it>`;
  }
  if (res.status >= 300) {
    problems.push(`${method} ${p} -> ${res.status} ${json ? JSON.stringify(json).slice(0, 200) : ''}`);
    return { status: res.status, json };
  }

  // Postman request
  const request = { method, header: [], url: urlObject(p) };
  request.auth = as ? { type: 'bearer', bearer: [{ key: 'token', value: `{{${as}Token}}`, type: 'string' }] } : { type: 'noauth' };
  if (form || files) {
    request.body = {
      mode: 'formdata',
      formdata: [
        ...Object.entries(form || {}).map(([k, v]) => ({ key: k, value: templ(typeof v === 'object' ? JSON.stringify(v) : String(v)), type: 'text' })),
        ...Object.keys(files || {}).map((k) => ({ key: k, type: 'file', src: [], description: 'Choose an image (jpg/png) from your computer' })),
      ],
    };
  } else if (body) {
    request.header.push({ key: 'Content-Type', value: 'application/json' });
    request.body = { mode: 'raw', raw: templ(JSON.stringify(body, null, 2)), options: { raw: { language: 'json' } } };
  }
  const roleLine = as ? `**Login as:** ${as} (uses \`{{${as}Token}}\`)` : '**No login needed**';
  request.description = [tag ? `**${tag === 'NEW' ? '🆕 NEW endpoint' : '✏️ UPDATED'}**` : '', roleLine, desc].filter(Boolean).join('\n\n');

  const item = {
    name: `${tag ? `[${tag}] ` : ''}${name}`,
    request,
    response: [
      {
        name: `${res.status} ${STATUS_TEXT[res.status] || ''}`.trim(),
        originalRequest: { method, header: request.header, url: request.url, body: request.body },
        status: STATUS_TEXT[res.status] || 'OK',
        code: res.status,
        _postman_previewlanguage: ct.includes('json') ? 'json' : 'text',
        header: [{ key: 'Content-Type', value: ct }],
        body: text,
      },
    ],
  };
  if (setVar) {
    const lines = Object.entries(setVar).map(([v, from]) => `if (j && ${guard(from)}) pm.collectionVariables.set('${v}', j.${from});`);
    item.event = [{ listen: 'test', script: { type: 'text/javascript', exec: ['const j = pm.response.json();', ...lines] } }];
  }
  if (!folders.has(folder)) folders.set(folder, { item: [] });
  folders.get(folder).item.push(item);
  return { status: res.status, json };
}
// "data.items[0]._id" -> "j.data && j.data.items && j.data.items[0] && j.data.items[0]._id"
function guard(from) {
  const parts = from.split('.');
  return parts.map((_, i) => `j.${parts.slice(0, i + 1).join('.')}`).join(' && ');
}

function describe(folder, description) {
  if (!folders.has(folder)) folders.set(folder, { item: [] });
  folders.get(folder).description = description;
}

// ------------------------------------------------------------------ helpers (not recorded)
async function makeRole(name, permissions) {
  const r = await call('POST', '/roles', { token: tokens.admin, body: { name: `${name} ${S}`, permissions } });
  if (r.status !== 201) throw new Error(`role ${name}: ${JSON.stringify(r.json)}`);
  created.roles.push(r.json.data._id);
  return r.json.data;
}
async function makeUser(name, role) {
  const email = `${name.toLowerCase().replace(/\s+/g, '.')}.${S.toLowerCase()}@example.com`;
  const r = await call('POST', '/users', { token: tokens.admin, body: { name, email, role, password: PASS, phone: '9876543210' } });
  if (r.status !== 201) throw new Error(`user ${name}: ${JSON.stringify(r.json)}`);
  created.users.push(r.json.data._id);
  return { id: r.json.data._id, email };
}

// ------------------------------------------------------------------ the recorded flow
async function run() {
  tokens.admin = (await loginAs(ADMIN.email, ADMIN.password)).token;
  const settings = (await call('GET', '/settings', { token: tokens.admin })).json.data;
  restoreSettings = { fraudChecks: settings.fraudChecks, exchangeRates: settings.exchangeRates || [] };
  const FUEL = settings.expenseCategories.find((c) => /fuel/i.test(c)) || settings.expenseCategories[0];
  const OTHER_CAT = settings.expenseCategories.find((c) => c !== FUEL) || FUEL;
  const vtype = settings.vehicleTypes[0];
  const cls = vtype.licenceClass ? [vtype.licenceClass] : [settings.licenceClasses[0]];
  const CUR = settings.company.currency;
  const FOREIGN = CUR === 'AED' ? 'USD' : 'AED';

  // Roles & demo users (helpers – the create calls themselves are recorded below in "Roles" / "Users")
  const roleDefs = {
    dispatcher: ['dashboard.dispatch', 'trips.view', 'trips.viewAll', 'trips.create', 'trips.assign', 'trips.cancel', 'vehicles.view', 'drivers.view'],
    manager: ['dashboard.overview', 'trips.view', 'trips.viewAll', 'trips.approve', 'trips.reject', 'maintenance.view', 'maintenance.request', 'reports.view'],
    driver: ['dashboard.driver', 'trips.viewOwn', 'trips.accept', 'trips.start', 'trips.pause', 'trips.complete', 'expenses.submit'],
    accountant: ['dashboard.finance', 'expenses.view', 'expenses.review', 'expenses.pay', 'reports.view', 'reports.export'],
    mechanic: ['dashboard.maintenance', 'maintenance.view', 'maintenance.work', 'maintenance.cancel'],
  };
  const people = { dispatcher: 'Divya Dispatcher', manager: 'Manoj Manager', driver: 'Ravi Kumar', accountant: 'Anitha Accounts', mechanic: 'Murugan Mechanic' };
  const users = {};
  const roleKeys = {};
  for (const [r, perms] of Object.entries(roleDefs)) {
    const role = await makeRole(`Demo ${r}`, perms);
    roleKeys[r] = role.key;
    if (r === 'driver') useVar('roleId', role._id);
    users[r] = await makeUser(people[r], role.key);
  }
  const driver2 = await makeUser('Suresh Driver', roleKeys.driver);
  useVar('userId', users.driver.id);

  // ===== 0. Health & Auth
  describe('0. Health & Auth', 'Start here. Run the Login requests first: each one saves its token into a collection variable (adminToken, driverToken …) and every other request uses it automatically.\n\nThe mobile app sends `Authorization: Bearer <token>` on every request. Tokens are JWTs; log out = delete the token on the phone.');
  await rec({ folder: '0. Health & Auth', name: 'Health check', as: null, path: '/health', desc: 'Use on app start to check the server is reachable.' });
  for (const r of ROLES) {
    const email = r === 'admin' ? ADMIN.email : users[r].email;
    const password = r === 'admin' ? ADMIN.password : PASS;
    const session = await loginAs(email, password);
    tokens[r] = session.token;
    if (r === 'admin') continue; // admin example not recorded (real account); request item added below
    const before = folders.get('0. Health & Auth').item.length;
    await rec({
      folder: '0. Health & Auth', name: `Login – ${r}`, as: null, method: 'POST', path: '/auth/login',
      body: { email, password },
      desc: 'Returns the token, the user and their permission keys. The app shows/hides screens using `data.permissions` (e.g. `trips.start`, `expenses.submit`).',
    });
    // replace the real demo credentials with environment variables
    const it = folders.get('0. Health & Auth').item[before];
    it.request.body.raw = JSON.stringify({ email: `{{${r}Email}}`, password: `{{${r}Password}}` }, null, 2);
    it.response[0].originalRequest.body = it.request.body;
    it.event = [{ listen: 'test', script: { type: 'text/javascript', exec: ['const j = pm.response.json();', `if (j.data && j.data.token) pm.collectionVariables.set('${r}Token', j.data.token);`] } }];
  }
  // Admin login item, reusing the driver example's shape
  const authItems = folders.get('0. Health & Auth').item;
  const adminLogin = JSON.parse(JSON.stringify(authItems.find((i) => i.name === 'Login – driver')));
  adminLogin.name = 'Login – admin';
  adminLogin.request.body.raw = JSON.stringify({ email: '{{adminEmail}}', password: '{{adminPassword}}' }, null, 2);
  adminLogin.event[0].script.exec[1] = "if (j.data && j.data.token) pm.collectionVariables.set('adminToken', j.data.token);";
  adminLogin.response[0].body = '(same shape as "Login – driver"; permissions list contains every permission)';
  authItems.splice(1, 0, adminLogin);

  await rec({ folder: '0. Health & Auth', name: 'Current user (me)', as: 'driver', path: '/auth/me', desc: 'Call on app start with the saved token. 401 = token expired → show login. 403 = account deactivated.' });
  const cp = await rec({
    folder: '0. Health & Auth', name: 'Change password', as: 'mechanic', method: 'PUT', path: '/auth/change-password',
    body: { currentPassword: PASS, newPassword: 'Demo@67890' },
    desc: 'Returns a NEW token – replace the saved one.',
  });
  if (cp.json?.data?.token) tokens.mechanic = cp.json.data.token;

  // ===== 1. Settings
  const F1 = '1. Settings';
  describe(F1, 'Company settings. The mobile app loads `GET /settings` once after login: expense categories, vehicle types, company currency, exchange rates and fraud-check switches (odometer photo / GPS required).');
  await rec({
    folder: F1, name: 'Get settings (admin – full)', path: '/settings', tag: 'UPDATED',
    desc: 'Users with `settings.edit` get everything, including the new `fraudChecks` thresholds, `exchangeRates` and `exchangeRatesUpdatedAt`.',
  });
  await rec({
    folder: F1, name: 'Get settings (driver – limited)', as: 'driver', path: '/settings', tag: 'UPDATED',
    desc: 'Everyone else gets `fraudChecks` reduced to `{ requireOdometerPhoto, requireLocation }` – the driver app uses these to decide if the odometer photo / GPS are mandatory. Thresholds are hidden so drivers cannot game them.\n\n`exchangeRates` lists the currencies a driver can pick for a bill.',
  });
  await rec({
    folder: F1, name: 'Update settings (fraud checks + exchange rates)', method: 'PUT', path: '/settings', tag: 'UPDATED',
    body: {
      fraudChecks: { fuelPricePerLitre: 100, fuelPriceTolerancePct: 10, fuelEfficiencyTolerancePct: 30, offRouteKm: 15, requireOdometerPhoto: true, requireLocation: false },
      exchangeRates: [{ currency: FOREIGN, rate: 25 }],
    },
    desc: [
      'Send only the groups you change.',
      '`fraudChecks`: `fuelPricePerLitre` (0 = off), `fuelPriceTolerancePct`, `fuelEfficiencyTolerancePct`, `offRouteKm`, `requireOdometerPhoto`, `requireLocation`.',
      `\`exchangeRates\`: \`[{ currency, rate }]\` where rate means **1 unit of that currency = rate × company currency** (here 1 ${FOREIGN} = 25 ${CUR}). The company currency itself is not allowed; duplicates are rejected. Changing \`company.currency\` clears the list.`,
    ].join('\n\n'),
  });
  await rec({
    folder: F1, name: 'Latest exchange rates (online)', path: '/settings/exchange-rates/latest', tag: 'NEW',
    desc: 'Today\'s market rates for the company currency (free source, no key). Nothing is saved – show them in the form, let the admin edit, then save with `PUT /settings`. 502 if the rate service is unreachable. Needs `settings.edit`. (Example shortened to 6 currencies; real response has ~160.)',
  });

  // ===== 2. Roles
  const F2 = '2. Roles & permissions';
  describe(F2, 'Admin only. Permissions are keys like `trips.start`; a role is a named set of keys.');
  await rec({ folder: F2, name: 'All permission keys', path: '/roles/permissions' });
  await rec({ folder: F2, name: 'List roles', path: '/roles' });
  await rec({ folder: F2, name: 'Get role', path: `/roles/${created.roles[3]}` });
  const tmpRole = await rec({ folder: F2, name: 'Create role', method: 'POST', path: '/roles', body: { name: `Helper ${S}`, permissions: ['trips.viewOwn', 'dashboard.driver'] }, setVar: { tempRoleId: 'data._id' } });
  const TR = tmpRole.json?.data?._id;
  if (TR) {
    created.roles.push(TR);
    useVar('tempRoleId', TR);
    await rec({ folder: F2, name: 'Update role permissions', method: 'PUT', path: `/roles/${TR}`, body: { permissions: ['trips.viewOwn', 'dashboard.driver', 'expenses.submit'] } });
    await rec({ folder: F2, name: 'Activate / deactivate role', method: 'PATCH', path: `/roles/${TR}/status`, body: { isActive: false } });
    await rec({ folder: F2, name: 'Delete role', method: 'DELETE', path: `/roles/${TR}` });
  }

  // ===== 3. Users
  const F3 = '3. Users';
  describe(F3, 'Login accounts (admin). A driver is a user (for login) + a driver profile (licence) – see "Drivers".');
  await rec({ folder: F3, name: 'Roles for the user form', path: '/users/roles' });
  const tmpUser = await rec({
    folder: F3, name: 'Create user', method: 'POST', path: '/users',
    body: { name: 'Karthik Temp', email: `karthik.${S.toLowerCase()}@example.com`, role: roleKeys.driver, password: PASS, phone: '9876500000' },
    setVar: { tempUserId: 'data._id' },
  });
  const TU = tmpUser.json?.data?._id;
  if (TU) created.users.push(TU), useVar('tempUserId', TU);
  await rec({ folder: F3, name: 'List users', path: `/users?search=${S.toLowerCase()}&page=1&limit=10`, desc: 'Query: `page`, `limit`, `search`, `role`, `status`, `sortBy`, `sortOrder`.' });
  await rec({ folder: F3, name: 'Get user', path: `/users/${users.driver.id}` });
  if (TU) {
    await rec({ folder: F3, name: 'Update user', method: 'PUT', path: `/users/${TU}`, body: { name: 'Karthik R', phone: '9876511111' } });
    await rec({ folder: F3, name: 'Reset user password (admin)', method: 'PATCH', path: `/users/${TU}/reset-password`, body: { password: 'Reset@12345' } });
    await rec({ folder: F3, name: 'Activate / deactivate user', method: 'PATCH', path: `/users/${TU}/status`, body: { isActive: false }, desc: 'A deactivated user gets 403 on their next request.' });
    await rec({ folder: F3, name: 'Delete user', method: 'DELETE', path: `/users/${TU}` });
  }

  // ===== 4. Vehicles
  const F4 = '4. Vehicles';
  describe(F4, 'Fleet registry. `fuelEfficiencyKmpl` (normal mileage) is used by the fuel red-flag check.');
  const veh = await rec({
    folder: F4, name: 'Create vehicle', method: 'POST', path: '/vehicles', tag: 'UPDATED',
    body: { registrationNumber: `TN01AB${S}`.slice(0, 18), name: 'Tata Winger', type: vtype.name, capacity: 12, currentOdometer: 1000, fuelEfficiencyKmpl: 12 },
    desc: 'New optional field `fuelEfficiencyKmpl` (0–100, km per litre).',
    setVar: { vehicleId: 'data._id' },
  });
  const V = useVar('vehicleId', veh.json.data._id);
  created.vehicles.push(V);
  await rec({ folder: F4, name: 'List vehicles', path: `/vehicles?search=${S}&page=1&limit=10`, desc: 'Query: `page`, `limit`, `search`, filters.' });
  await rec({ folder: F4, name: 'Get vehicle', path: `/vehicles/${V}` });
  await rec({ folder: F4, name: 'Update vehicle (mileage)', method: 'PUT', path: `/vehicles/${V}`, body: { fuelEfficiencyKmpl: 12 }, tag: 'UPDATED' });
  const va = await rec({ folder: F4, name: 'Upload vehicle documents', method: 'POST', path: `/vehicles/${V}/attachments`, files: { files: [PNG, 'rc-book.png'] }, desc: 'multipart, field `files` (several allowed).', setVar: { vehicleAttachmentId: 'data.attachments.0._id' } });
  const VA = va.json?.data?.attachments?.at(-1)?._id;
  if (VA) {
    useVar('vehicleAttachmentId', VA);
    await rec({ folder: F4, name: 'Download vehicle document', path: `/vehicles/${V}/attachments/${VA}` });
    await rec({ folder: F4, name: 'Delete vehicle document', method: 'DELETE', path: `/vehicles/${V}/attachments/${VA}` });
  }
  const veh2 = await call('POST', '/vehicles', { token: tokens.admin, body: { registrationNumber: `TN02CD${S}`.slice(0, 18), name: 'Spare Van', type: vtype.name, currentOdometer: 500 } });
  const V2 = useVar('tempVehicleId', veh2.json.data._id);
  created.vehicles.push(V2);
  await rec({ folder: F4, name: 'Activate / deactivate vehicle', method: 'PATCH', path: `/vehicles/${V2}/status`, body: { isActive: false } });
  await rec({ folder: F4, name: 'Delete vehicle', method: 'DELETE', path: `/vehicles/${V2}` });

  // ===== 5. Drivers
  const F5 = '5. Drivers';
  describe(F5, 'Driver profile (licence, phone) linked to a user account.');
  await rec({ folder: F5, name: 'Users that can be linked', path: '/drivers/linkable-users' });
  const d1 = await rec({
    folder: F5, name: 'Create driver', method: 'POST', path: '/drivers',
    body: { user: users.driver.id, phone: '9876543210', licenseNumber: `TN0120${S}`, licenseExpiryDate: hours(24 * 365), licenseClass: cls },
    setVar: { driverId: 'data._id' },
  });
  const D1 = useVar('driverId', d1.json.data._id);
  created.drivers.push(D1);
  await rec({ folder: F5, name: 'List drivers', path: `/drivers?search=Ravi&page=1&limit=10` });
  await rec({ folder: F5, name: 'Get driver', path: `/drivers/${D1}` });
  await rec({ folder: F5, name: 'Update driver', method: 'PUT', path: `/drivers/${D1}`, body: { phone: '9876543211' } });
  const da = await rec({ folder: F5, name: 'Upload driver documents', method: 'POST', path: `/drivers/${D1}/attachments`, files: { files: [PNG, 'licence.png'] } });
  const DA = da.json?.data?.attachments?.at(-1)?._id;
  if (DA) {
    useVar('driverAttachmentId', DA);
    await rec({ folder: F5, name: 'Download driver document', path: `/drivers/${D1}/attachments/${DA}` });
    await rec({ folder: F5, name: 'Delete driver document', method: 'DELETE', path: `/drivers/${D1}/attachments/${DA}` });
  }
  const d2 = await call('POST', '/drivers', { token: tokens.admin, body: { user: driver2.id, phone: '9876500002', licenseNumber: `TN0221${S}`, licenseExpiryDate: hours(24 * 365), licenseClass: cls } });
  const D2 = useVar('tempDriverId', d2.json.data._id);
  created.drivers.push(D2);
  await rec({ folder: F5, name: 'Activate / deactivate driver', method: 'PATCH', path: `/drivers/${D2}/status`, body: { isActive: false } });

  // ===== 6. Trips – dispatcher
  const F6 = '6. Trips – dispatcher';
  describe(F6, 'Create, assign, cancel. Trip numbers: `TRP-YYYYMM-NNNN`.\n\nStatus flow: Requested → (Pending Approval) → Assigned → Accepted → In Progress ⇄ Paused → Completed → Closed (after manager review).');
  const tripBody = (extra = {}) => ({
    tripTitle: 'Chennai to Vellore delivery', customerName: 'Sri Balaji Traders', customerPhone: '9840012345',
    pickupLocation: 'Chennai Central', destination: 'Vellore', purpose: 'Goods delivery', passengerCount: 2,
    scheduledStartTime: hours(1), expectedEndTime: hours(6), ...extra,
  });
  const q = `startTime=${encodeURIComponent(hours(1))}&endTime=${encodeURIComponent(hours(6))}`;
  await rec({ folder: F6, name: 'Available vehicles for a time slot', as: 'dispatcher', path: `/trips/available-vehicles?${q}` });
  await rec({ folder: F6, name: 'Available drivers for a time slot', as: 'dispatcher', path: `/trips/available-drivers?${q}` });
  await rec({ folder: F6, name: 'Check vehicle + driver availability', as: 'dispatcher', path: `/trips/availability-check?vehicleId=${V}&driverId=${D1}&${q}` });
  const t1 = await rec({
    folder: F6, name: 'Create trip (with vehicle + driver → Assigned)', as: 'dispatcher', method: 'POST', path: '/trips',
    body: tripBody({ vehicle: V, driver: D1 }),
    desc: 'With both `vehicle` and `driver` the trip is Assigned and the driver is notified. Without them it stays Requested. `requiresApproval: true` → Pending Approval.',
    setVar: { tripId: 'trip._id' },
  });
  const T1 = useVar('tripId', t1.json.trip._id);
  created.trips.push(T1);
  await rec({ folder: F6, name: 'List trips', as: 'dispatcher', path: `/trips?search=${t1.json.trip.tripNumber}&page=1&limit=10`, desc: 'Query: `page`, `limit`, `search`, `status`, `approvalStatus`, `vehicle`, `driver`, `from`, `to`.' });
  await rec({ folder: F6, name: 'Get trip', as: 'dispatcher', path: `/trips/${T1}`, tag: 'UPDATED', desc: 'Now also returns `startGeo`, `endGeo`, `startOdometerPhoto`, `endOdometerPhoto` and `events[].geo` (each geo: `{ lat, lng, accuracy, capturedAt, place }`).' });
  await rec({ folder: F6, name: 'Update trip', as: 'admin', method: 'PUT', path: `/trips/${T1}`, body: { tripTitle: 'Chennai to Vellore delivery (urgent)' } });
  await rec({ folder: F6, name: 'Trip stats', as: 'dispatcher', path: '/trips/dashboard/stats' });
  await rec({ folder: F6, name: 'Trip schedule (calendar)', as: 'dispatcher', path: `/trips/dashboard/schedule?${q}` });

  const t2 = await call('POST', '/trips', { token: tokens.dispatcher, body: tripBody({ scheduledStartTime: hours(30), expectedEndTime: hours(34) }) });
  const T2 = useVar('otherTripId', t2.json.trip._id);
  created.trips.push(T2);
  await rec({ folder: F6, name: 'Assign vehicle + driver', as: 'dispatcher', method: 'PATCH', path: `/trips/${T2}/assign`, body: { vehicle: V, driver: D1 } });
  await rec({ folder: F6, name: 'Reassign', as: 'dispatcher', method: 'PATCH', path: `/trips/${T2}/reassign`, body: { vehicle: V, driver: D1 } });
  await rec({ folder: F6, name: 'Cancel trip', as: 'dispatcher', method: 'PATCH', path: `/trips/${T2}/cancel`, body: { reason: 'Customer postponed' } });
  await rec({ folder: F6, name: 'Delete trip', as: 'admin', method: 'DELETE', path: `/trips/${T2}` });

  const t3 = await call('POST', '/trips', { token: tokens.dispatcher, body: tripBody({ requiresApproval: true, scheduledStartTime: hours(60), expectedEndTime: hours(62) }) });
  const t4 = await call('POST', '/trips', { token: tokens.dispatcher, body: tripBody({ requiresApproval: true, scheduledStartTime: hours(70), expectedEndTime: hours(72) }) });
  created.trips.push(t3.json.trip._id, t4.json.trip._id);
  useVar('approvalTripId', t3.json.trip._id);
  useVar('rejectTripId', t4.json.trip._id);
  const F6b = '7. Trips – manager';
  describe(F6b, 'Approve / reject trips that need approval, and close completed trips.');
  await rec({ folder: F6b, name: 'Approve trip', as: 'manager', method: 'PATCH', path: `/trips/${t3.json.trip._id}/approve` });
  await rec({ folder: F6b, name: 'Reject trip', as: 'manager', method: 'PATCH', path: `/trips/${t4.json.trip._id}/reject`, body: { reason: 'Vehicle needed elsewhere' } });

  // ===== 8. Driver app (core of the mobile app)
  const F8 = '8. Driver app – trips';
  describe(F8, [
    '**The main mobile flow.**',
    '1. `GET /trips/my-trips` → list',
    '2. Accept (or reject) an Assigned trip',
    '3. Start: multipart with `startingOdometer`, the odometer **photo** and phone **GPS** (`lat`, `lng`, `accuracy`)',
    '4. Journey updates with GPS, pause / resume',
    '5. Add expenses (see next folder)',
    '6. Complete: multipart with `endingOdometer`, photo and GPS',
    '',
    'GPS: send `lat`, `lng`, `accuracy` (metres) as form fields, or `geo` as JSON `{ "lat":…, "lng":…, "accuracy":… }`. The server stamps the time itself (phone clock is not trusted). If the phone cannot get a location, just leave the fields out – unless `settings.fraudChecks.requireLocation` is true, then the server answers 400.',
    'Photo: field `photo`, one image, max 10 MB. Required when `settings.fraudChecks.requireOdometerPhoto` is true (default).',
  ].join('\n'));
  await rec({ folder: F8, name: 'My trips', as: 'driver', path: '/trips/my-trips', desc: 'Optional `?status=Assigned`.' });
  const tr = await call('POST', '/trips', { token: tokens.dispatcher, body: tripBody({ vehicle: V, driver: D1, scheduledStartTime: hours(80), expectedEndTime: hours(82) }) });
  created.trips.push(tr.json.trip._id);
  useVar('rejectByDriverTripId', tr.json.trip._id);
  await rec({ folder: F8, name: 'Reject assigned trip (driver)', as: 'driver', method: 'PATCH', path: `/trips/${tr.json.trip._id}/driver-reject`, body: { reason: 'On leave that day' }, desc: 'Trip goes back to Requested and the dispatcher is notified.' });
  await rec({ folder: F8, name: 'Accept trip', as: 'driver', method: 'PATCH', path: `/trips/${T1}/accept` });
  await rec({
    folder: F8, name: 'Start trip (odometer photo + GPS)', as: 'driver', method: 'PATCH', path: `/trips/${T1}/start`, tag: 'UPDATED',
    form: { startingOdometer: 1000, ...CHENNAI }, files: { photo: [PNG, 'odometer-start.jpg'] },
    desc: 'Now **multipart/form-data**. Fields: `startingOdometer` (≥ vehicle reading), `lat`, `lng`, `accuracy`, file `photo`. Response `trip.startGeo` + `trip.startOdometerPhoto` (file name hidden). The place name (`startGeo.place`, e.g. "Royapuram, Chennai") is filled a few seconds later in the background.',
  });
  await rec({ folder: F8, name: 'View odometer photo', as: 'manager', path: `/trips/${T1}/odometer-photo/start`, tag: 'NEW', desc: '`:which` = `start` or `end`. Returns the image (binary). Allowed for the trip\'s driver and users with `trips.view` / `trips.viewAll`. Show it with an authenticated image request (send the Bearer header).' });
  await rec({
    folder: F8, name: 'Journey update with GPS', as: 'driver', method: 'PATCH', path: `/trips/${T1}/events`, tag: 'UPDATED',
    body: { eventType: 'location', location: 'Sriperumbudur toll', message: 'On schedule', geo: ON_ROUTE },
    desc: 'JSON. New optional `geo: { lat, lng, accuracy }`. `location` text is optional when `geo` is sent. These points form the route used by the off-route check.',
  });
  await rec({ folder: F8, name: 'Pause trip', as: 'driver', method: 'PATCH', path: `/trips/${T1}/pause` });
  await rec({ folder: F8, name: 'Resume trip', as: 'driver', method: 'PATCH', path: `/trips/${T1}/resume` });

  // ===== 9. Expenses – driver
  const F9 = '9. Driver app – expenses';
  describe(F9, [
    'Expense numbers: `EX-000001`. All submissions are **multipart/form-data**; receipt files go in `receipts` (several) or `receipt` (one), images or PDF.',
    `**New fields:** \`fuelLitres\` (required for fuel categories), GPS \`lat\`/\`lng\`/\`accuracy\`, and \`currency\` – the currency on the bill. If it differs from the company currency (${CUR}), the server converts with the admin's rate: \`amount\` becomes ${CUR}, and \`originalAmount\`, \`originalCurrency\`, \`exchangeRate\` keep the bill values. Only currencies in \`settings.exchangeRates\` are accepted (400 otherwise).`,
    'Drivers never see red flags or GPS in responses – those are only returned to reviewers.',
  ].join('\n\n'));
  const e1 = await rec({
    folder: F9, name: 'Add expense from trip', as: 'driver', method: 'POST', path: `/trips/${T1}/expenses`, tag: 'UPDATED',
    form: { category: OTHER_CAT, amount: 150, description: 'Toll plaza', ...ON_ROUTE }, files: { receipts: [PNG, 'toll.jpg'] },
    desc: 'Same as `POST /expenses` with the trip taken from the URL.',
    setVar: { expenseId: 'data._id' },
  });
  const EX1 = useVar('expenseId', e1.json.data._id);
  const e2 = await rec({
    folder: F9, name: 'Add fuel expense', as: 'driver', method: 'POST', path: '/expenses', tag: 'UPDATED',
    form: { trip: T1, category: FUEL, amount: 3600, fuelLitres: 30, description: 'Diesel', ...OFF_ROUTE }, files: { receipts: [PNG, 'fuel-bill.jpg'] },
    desc: '`fuelLitres` is required for fuel categories. (This example is deliberately padded, off-route and re-uses the toll receipt image, so the reviewer sees red flags – see folder 10.)',
    setVar: { fuelExpenseId: 'data._id' },
  });
  const EX2 = useVar('fuelExpenseId', e2.json.data._id);
  const e3 = await rec({
    folder: F9, name: 'Add expense in another currency', as: 'driver', method: 'POST', path: '/expenses', tag: 'NEW',
    form: { trip: T1, category: OTHER_CAT, amount: 100, currency: FOREIGN, description: 'Parking' }, files: { receipts: [PNG2, 'parking.jpg'] },
    desc: `\`amount\` is the bill amount in \`currency\` (${FOREIGN}). Response: \`amount\` 2500 ${CUR}, \`originalAmount\` 100, \`originalCurrency\` ${FOREIGN}, \`exchangeRate\` 25.`,
    setVar: { foreignExpenseId: 'data._id' },
  });
  useVar('foreignExpenseId', e3.json.data._id);
  await rec({ folder: F9, name: 'My expenses', as: 'driver', path: '/expenses?page=1&limit=10', desc: 'Drivers see only their own. Query: `page`, `limit`, `status`, `category`, `trip`, `from`, `to`, `search`.' });
  await rec({ folder: F9, name: 'Get expense', as: 'driver', path: `/expenses/${EX1}` });

  await rec({
    folder: F8, name: 'Complete trip (odometer photo + GPS)', as: 'driver', method: 'PATCH', path: `/trips/${T1}/complete`, tag: 'UPDATED',
    form: { endingOdometer: 1180, ...VELLORE }, files: { photo: [PNG2, 'odometer-end.jpg'] },
    desc: 'multipart: `endingOdometer`, `lat`, `lng`, `accuracy`, file `photo`. The server computes `totalDistance` and re-checks all the trip\'s expenses for red flags.',
  });
  await rec({ folder: F8, name: 'Trip history (audit)', as: 'driver', path: `/trips/${T1}/history` });
  await new Promise((r) => setTimeout(r, 4000)); // let the background place-name lookups finish

  // ===== 10. Expenses – accountant
  const F10 = '10. Expenses – accountant';
  describe(F10, [
    'Review queue. Approve needs at least one receipt; return / reject need a comment.',
    '**Red flags** (new, only for users with `expenses.view` / `expenses.review`): `flags[]` = `{ code, severity: high|medium|low, message, related }`, `flagCount` (high + medium), `geo`, `flagsCheckedAt`. Codes: `FUEL_OVER_NORMAL`, `FUEL_PRICE_MISMATCH`, `FUEL_LITRES_MISSING`, `DUPLICATE_RECEIPT`, `POSSIBLE_DUPLICATE`, `OFF_ROUTE`, `NO_LOCATION`. Flags never block anything – they tell the reviewer what to check.',
  ].join('\n\n'));
  await rec({ folder: F10, name: 'Review queue (pending)', as: 'accountant', path: `/expenses?status=Pending&trip=${T1}&page=1&limit=10` });
  await rec({ folder: F10, name: 'Red-flagged expenses only', as: 'accountant', path: `/expenses?flagged=true&trip=${T1}&page=1&limit=10`, tag: 'NEW', desc: '`flagged=true` → only expenses with `flagCount > 0`.' });
  await rec({ folder: F10, name: 'Get expense with red flags', as: 'accountant', path: `/expenses/${EX2}`, tag: 'UPDATED' });
  await rec({ folder: F10, name: 'Return for correction', as: 'accountant', method: 'PATCH', path: `/expenses/${EX1}/review`, body: { decision: 'return', comment: 'Please attach the clearer bill' } });
  const re = await rec({
    folder: F9, name: 'Correct & resubmit (returned expense)', as: 'driver', method: 'PUT', path: `/expenses/${EX1}`, tag: 'UPDATED',
    form: { amount: 150, description: 'Toll plaza (clear copy)' }, files: { receipts: [PNG2, 'toll-clear.jpg'] },
    desc: 'multipart. New files are ADDED to the existing ones. `currency` can be sent again; if unchanged the original rate is kept.',
  });
  const firstAtt = re.json?.data?.attachments?.[0]?._id;
  if (firstAtt) {
    useVar('attachmentId', firstAtt);
    await rec({ folder: F10, name: 'Download one receipt file', as: 'accountant', path: `/expenses/${EX1}/attachments/${firstAtt}` });
    await rec({ folder: F9, name: 'Remove a receipt file', as: 'driver', method: 'DELETE', path: `/expenses/${EX1}/attachments/${firstAtt}`, desc: 'Only while Pending / Returned.' });
  }
  await rec({ folder: F10, name: 'Download first receipt', as: 'accountant', path: `/expenses/${EX1}/receipt` });
  await rec({ folder: F10, name: 'Approve', as: 'accountant', method: 'PATCH', path: `/expenses/${EX1}/review`, body: { decision: 'approve', comment: 'Verified' } });
  await rec({ folder: F10, name: 'Reject', as: 'accountant', method: 'PATCH', path: `/expenses/${EX2}/review`, body: { decision: 'reject', comment: 'Fuel claimed is far above normal for this distance' } });
  await rec({ folder: F10, name: 'Record payment', as: 'accountant', method: 'PATCH', path: `/expenses/${EX1}/pay`, body: { method: 'Bank transfer', reference: 'UTR123456' } });
  await rec({ folder: F10, name: 'Reconcile', as: 'accountant', method: 'PATCH', path: `/expenses/${EX1}/reconcile`, body: { reconciled: true } });

  await rec({ folder: F6b, name: 'Review & close completed trip', as: 'manager', method: 'PATCH', path: `/trips/${T1}/review`, body: { notes: 'All good' } });
  await rec({ folder: F6b, name: 'Get trip (after completion, with GPS + place names)', as: 'manager', path: `/trips/${T1}`, tag: 'UPDATED' });

  // ===== 11. Maintenance
  const F11 = '11. Maintenance';
  describe(F11, 'Work orders (`WO-000001`): Requested → Inspecting → In Progress → Completed (or Cancelled). The vehicle cannot be assigned while in the workshop.');
  const wo = await rec({
    folder: F11, name: 'Raise work request', as: 'manager', method: 'POST', path: '/maintenance',
    body: { vehicle: V, title: 'Brake noise', maintenanceType: settings.maintenanceTypes[0], priority: 'High', symptoms: 'Squeal when braking' },
    setVar: { workOrderId: 'data._id' },
  });
  const WO = useVar('workOrderId', wo.json.data._id);
  await rec({ folder: F11, name: 'List work orders', as: 'mechanic', path: `/maintenance?vehicle=${V}&page=1&limit=10` });
  await rec({ folder: F11, name: 'Get work order', as: 'mechanic', path: `/maintenance/${WO}` });
  await rec({
    folder: F11, name: 'Inspect (with estimate)', as: 'mechanic', method: 'PATCH', path: `/maintenance/${WO}/inspect`,
    body: { odometer: 1200, diagnosis: 'Worn pads', labour: [{ description: 'Replace pads', hours: 2, rate: 400 }], parts: [{ name: 'Brake pads', quantity: 1, unitCost: 1800 }] },
  });
  await rec({ folder: F11, name: 'Update estimate', as: 'mechanic', method: 'PATCH', path: `/maintenance/${WO}/estimate`, body: { labour: [{ description: 'Replace pads', hours: 2, rate: 450 }], parts: [{ name: 'Brake pads', quantity: 1, unitCost: 1800 }] } });
  await rec({ folder: F11, name: 'Start work', as: 'mechanic', method: 'PATCH', path: `/maintenance/${WO}/start` });
  await rec({ folder: F11, name: 'Add progress note', as: 'mechanic', method: 'PATCH', path: `/maintenance/${WO}/progress`, body: { note: 'Pads replaced' } });
  await rec({ folder: F11, name: 'Complete work', as: 'mechanic', method: 'PATCH', path: `/maintenance/${WO}/complete`, body: { actualCost: 2600, serviceDetails: 'Front pads replaced, test driven', nextServiceKm: 11200 } });
  const wo2 = await call('POST', '/maintenance', { token: tokens.manager, body: { vehicle: V, title: 'AC check', maintenanceType: settings.maintenanceTypes[0], priority: 'Low' } });
  useVar('cancelWorkOrderId', wo2.json.data._id);
  await rec({ folder: F11, name: 'Cancel work order', as: 'mechanic', method: 'PATCH', path: `/maintenance/${wo2.json.data._id}/cancel`, body: { reason: 'Raised by mistake' } });

  // ===== 12. Dashboards
  const F12 = '12. Dashboards';
  describe(F12, 'One endpoint per role home screen. The mobile driver home uses `/dashboard/driver`.');
  await rec({ folder: F12, name: 'Driver dashboard', as: 'driver', path: '/dashboard/driver' });
  await rec({ folder: F12, name: 'Dispatch dashboard', as: 'dispatcher', path: '/dashboard/dispatch' });
  await rec({ folder: F12, name: 'Overview (manager)', as: 'manager', path: '/dashboard/overview' });
  await rec({ folder: F12, name: 'Finance dashboard', as: 'accountant', path: '/dashboard/finance' });
  await rec({ folder: F12, name: 'Maintenance dashboard', as: 'mechanic', path: '/dashboard/maintenance' });
  await rec({ folder: F12, name: 'Admin dashboard', as: 'admin', path: '/dashboard/admin' });

  // ===== 13. Notifications
  const F13 = '13. Notifications';
  describe(F13, 'In-app notifications for the logged-in user. `link` is a web route (e.g. `/trips/driver`); map it to a mobile screen. Use `entityType` + `entityId` to open the record.');
  const n = await rec({ folder: F13, name: 'My notifications', as: 'driver', path: '/notifications?limit=10', desc: 'Query: `limit`, `unread=true`. Response includes `unreadCount` for the badge.', setVar: { notificationId: 'notifications.0._id' } });
  const N = n.json?.notifications?.[0]?._id;
  if (N) {
    useVar('notificationId', N);
    await rec({ folder: F13, name: 'Mark one as read', as: 'driver', method: 'PATCH', path: `/notifications/${N}/read` });
    await rec({ folder: F13, name: 'Mark all as read', as: 'driver', method: 'POST', path: '/notifications/mark-all-read' });
    await rec({ folder: F13, name: 'Delete notification', as: 'driver', method: 'DELETE', path: `/notifications/${N}` });
  }

  // ===== 14. Reports
  const F14 = '14. Reports';
  describe(F14, 'Report keys come from `GET /reports`. Export returns CSV.');
  await rec({ folder: F14, name: 'List reports', as: 'manager', path: '/reports' });
  await rec({ folder: F14, name: 'Run a report', as: 'manager', path: '/reports/cost-per-trip' });
  await rec({ folder: F14, name: 'Export report (CSV)', as: 'accountant', path: '/reports/cost-per-trip/export' });

  // ===== 15. Audit
  const F15 = '15. Audit log';
  describe(F15, 'Admin only (`audit.view`). Read-only history of every change.');
  await rec({ folder: F15, name: 'Audit log', path: `/audit-logs?search=${t1.json.trip.tripNumber}&limit=5` });
  await rec({ folder: F15, name: 'Audit filters', path: '/audit-logs/facets' });

  await rec({ folder: '0. Health & Auth', name: 'Logout', as: 'driver', method: 'POST', path: '/auth/logout', desc: 'Records the logout. The app must also delete its saved token.' });
}

// ------------------------------------------------------------------ write files
const NEW_SUMMARY = `
## What changed (anti-fraud Phase 1 + currency)

| | Endpoint | Change |
|---|---|---|
| ✏️ | \`PATCH /trips/:id/start\` | **multipart** now: \`startingOdometer\`, \`lat\`/\`lng\`/\`accuracy\`, file \`photo\` (odometer photo) |
| ✏️ | \`PATCH /trips/:id/complete\` | **multipart** now: \`endingOdometer\`, GPS, file \`photo\` |
| ✏️ | \`PATCH /trips/:id/events\` | optional \`geo: { lat, lng, accuracy }\` |
| 🆕 | \`GET /trips/:id/odometer-photo/:which\` | start / end odometer image |
| ✏️ | \`GET /trips/:id\` | \`startGeo\`, \`endGeo\`, \`startOdometerPhoto\`, \`endOdometerPhoto\`, \`events[].geo\` (geo has \`place\` e.g. "Royapuram, Chennai") |
| ✏️ | \`POST /expenses\`, \`POST /trips/:id/expenses\`, \`PUT /expenses/:id\` | \`fuelLitres\` (required for fuel), GPS, \`currency\` (bill currency, converted) |
| ✏️ | Expense responses | \`originalAmount\`, \`originalCurrency\`, \`exchangeRate\`; reviewers also get \`flags\`, \`flagCount\`, \`geo\`, \`flagsCheckedAt\` |
| 🆕 | \`GET /expenses?flagged=true\` | only red-flagged expenses |
| ✏️ | \`GET /settings\` | \`fraudChecks\`, \`exchangeRates\`, \`exchangeRatesUpdatedAt\` (non-admins get only \`requireOdometerPhoto\` / \`requireLocation\`) |
| ✏️ | \`PUT /settings\` | accepts \`fraudChecks\`, \`exchangeRates\`; \`company.currency\` can be any ISO currency |
| 🆕 | \`GET /settings/exchange-rates/latest\` | today's online rates (admin) |
| ✏️ | Vehicles | \`fuelEfficiencyKmpl\` (normal km per litre) |

## How to use
1. Import this collection **and** the environment file, select the environment.
2. Fill \`adminEmail\` / \`adminPassword\` (and the other role logins) in the environment.
3. Run the **Login** requests – tokens are saved automatically.
4. Create requests save their ids (\`tripId\`, \`expenseId\` …) automatically, so later requests work in order.

Every request has a saved **example response** recorded from the real server.
All responses: \`{ "success": true, "data": … }\` (trips use \`trip\` / \`trips\`, notifications use \`notifications\`). Errors: \`{ "success": false, "message": "…" }\` with 400 / 401 / 403 / 404 / 409.
`;

function write() {
  const ORDER = [...folders.keys()].sort((a, b) => parseInt(a) - parseInt(b));
  const vars = new Set(['baseUrl', ...ROLES.map((r) => `${r}Token`), ...idVars.values(), 'tempRoleId', 'tempUserId', 'vehicleId', 'driverId', 'tripId', 'expenseId']);
  const collection = {
    info: {
      name: 'Fleet Management API',
      description: `REST API for the fleet management web + mobile apps.\n\nBase URL: \`{{baseUrl}}\` (e.g. \`http://localhost:5000/api\` or your deployed HTTPS URL).\nGenerated ${new Date().toISOString().slice(0, 10)} by \`npm run docs:postman\`.\n${NEW_SUMMARY}`,
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    item: ORDER.map((name) => ({ name, description: folders.get(name).description || '', item: folders.get(name).item })),
    variable: [...vars].map((key) => ({ key, value: key === 'baseUrl' ? BASE : '' })),
  };
  const environment = {
    name: 'Fleet Management – local',
    values: [
      { key: 'baseUrl', value: BASE, enabled: true },
      ...ROLES.flatMap((r) => [
        { key: `${r}Email`, value: '', enabled: true },
        { key: `${r}Password`, value: '', type: 'secret', enabled: true },
      ]),
    ],
    _postman_variable_scope: 'environment',
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'FleetManagement.postman_collection.json'), JSON.stringify(collection, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'FleetManagement.postman_environment.json'), JSON.stringify(environment, null, 2));
  const count = ORDER.reduce((n, f) => n + folders.get(f).item.length, 0);
  console.log(`Wrote ${count} requests in ${ORDER.length} folders to ${OUT_DIR}`);
}

async function cleanup() {
  if (restoreSettings) await call('PUT', '/settings', { token: tokens.admin, body: restoreSettings });
  const tripIds = created.trips.filter(Boolean);
  const expenseIds = (await Expense.find({ trip: { $in: tripIds } }).select('_id').lean()).map((e) => e._id);
  const workOrderIds = (await WorkOrder.find({ vehicle: { $in: created.vehicles } }).select('_id').lean()).map((w) => w._id);
  await Promise.all([
    Expense.deleteMany({ trip: { $in: tripIds } }),
    WorkOrder.deleteMany({ vehicle: { $in: created.vehicles } }),
    Notification.deleteMany({ recipient: { $in: created.users } }),
    Notification.deleteMany({ entityId: { $in: [...tripIds, ...created.vehicles, ...expenseIds, ...workOrderIds] } }),
  ]);
  await Trip.deleteMany({ $or: [{ _id: { $in: tripIds } }, { vehicle: { $in: created.vehicles } }] });
  await Driver.deleteMany({ _id: { $in: created.drivers } });
  await Vehicle.deleteMany({ _id: { $in: created.vehicles } });
  await User.deleteMany({ _id: { $in: created.users } });
  await Role.deleteMany({ _id: { $in: created.roles } });
}

await connectDB();
try {
  await run();
  write();
} catch (err) {
  console.error('\nFailed. Is the server running (npm run dev)?\n', err);
  process.exitCode = 1;
} finally {
  await cleanup();
  if (problems.length) {
    console.log(`\n${problems.length} request(s) did not return 2xx and were left out:`);
    problems.forEach((p) => console.log('  ' + p));
    process.exitCode = 1;
  }
  await disconnectDB();
}
