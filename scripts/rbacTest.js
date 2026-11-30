// End-to-end check of dynamic roles, permission grants and per-area dashboards
// against the RUNNING server. Creates its own role + user; relies on no seeded grants.
// 1) npm run dev   2) in another terminal: npm run test:rbac
import { connectDB, disconnectDB } from '../config/db.js';
import User from '../models/User.js';
import Role from '../models/Role.js';
import { ADMIN, call, check, loginAs, summary } from './lib/testClient.js';

const stamp = Date.now();
const testEmail = `rbac.${stamp}@fleet.local`;
const testPassword = 'Rbac@12345';
let roleId;

async function run() {
  const admin = await loginAs(ADMIN.email, ADMIN.password);
  const A = admin.token;
  check('super admin gets every permission', admin.permissions.includes('roles.edit') && admin.permissions.includes('dashboard.admin'));
  check('user has a readable role name', admin.user.roleName === 'Super Admin', admin.user.roleName);
  check('/auth/me returns permissions', Array.isArray((await call('GET', '/auth/me', { token: A })).json.data?.permissions));

  // Catalog: definitions only, grouped by module, includes per-area dashboards
  const perms = await call('GET', '/roles/permissions', { token: A });
  const keys = (perms.json.data || []).flatMap((m) => m.permissions.map((p) => p.key));
  check('permission catalog grouped by module', perms.status === 200 && keys.includes('users.create'), perms.status);
  check(
    'separate dashboard permissions exist',
    ['dashboard.overview', 'dashboard.admin', 'dashboard.dispatch', 'dashboard.driver'].every((k) => keys.includes(k)),
  );
  check('vehicle and driver permissions are separate from trips', keys.includes('vehicles.create') && keys.includes('drivers.create'));

  const roles = await call('GET', '/roles', { token: A });
  const sys = (roles.json.data || []).filter((r) => r.isSystem);
  check('7 built-in roles exist', sys.length === 7, sys.length);

  // Validation
  check('unknown permission key -> 400', (await call('POST', '/roles', { token: A, body: { name: `Bad ${stamp}`, permissions: ['nope.x'] } })).status === 400);
  check('missing role name -> 422', (await call('POST', '/roles', { token: A, body: { name: '', permissions: [] } })).status === 422);

  // A new role starts with NO permissions – nothing is granted automatically
  const created = await call('POST', '/roles', { token: A, body: { name: `Auditor ${stamp}`, description: 'Test role', permissions: [] } });
  roleId = created.json.data?._id;
  const roleKey = created.json.data?.key;
  check('create custom role -> 201 with no permissions', created.status === 201 && created.json.data?.permissions.length === 0, created.json);
  check('duplicate role name (case-insensitive) -> 409', (await call('POST', '/roles', { token: A, body: { name: `auditor ${stamp}`, permissions: [] } })).status === 409);

  const newUser = await call('POST', '/users', { token: A, body: { name: 'RBAC Tester', email: testEmail, role: roleKey, password: testPassword } });
  check('create user with custom role -> 201', newUser.status === 201, newUser.json);
  check(
    'user with non-existent role -> 400',
    (await call('POST', '/users', { token: A, body: { name: 'Ghost', email: `ghost.${stamp}@fleet.local`, role: 'no_such_role', password: testPassword } })).status === 400,
  );

  let tester = await loginAs(testEmail, testPassword);
  const T = tester.token;
  check('ungranted role -> empty permission list', tester.permissions.length === 0, tester.permissions);
  check('ungranted role -> every dashboard 403', (await Promise.all(['overview', 'admin', 'dispatch', 'driver'].map((d) => call('GET', `/dashboard/${d}`, { token: T })))).every((r) => r.status === 403));
  check('ungranted role -> /users 403', (await call('GET', '/users', { token: T })).status === 403);

  // Grant permissions from the "Permissions" modal (PUT /roles/:id)
  const grant = (permissions) => call('PUT', `/roles/${roleId}`, { token: A, body: { permissions } });
  check('grant permissions -> 200', (await grant(['dashboard.overview', 'dashboard.driver', 'users.view'])).status === 200);
  tester = await loginAs(testEmail, testPassword);
  check('granted permissions returned at login', tester.permissions.sort().join() === 'dashboard.driver,dashboard.overview,users.view', tester.permissions);
  check('granted -> can list users', (await call('GET', '/users', { token: T })).status === 200);
  check('not granted -> cannot create users -> 403', (await call('POST', '/users', { token: T, body: { name: 'X Y', email: `x.${stamp}@fleet.local`, role: 'driver', password: testPassword } })).status === 403);

  const overview = await call('GET', '/dashboard/overview', { token: T });
  check('overview dashboard granted -> 200, admin activity hidden', overview.status === 200 && overview.json.data?.recentActivity === null, overview.status);
  check('admin dashboard not granted -> 403', (await call('GET', '/dashboard/admin', { token: T })).status === 403);
  const drv = await call('GET', '/dashboard/driver', { token: T });
  check('driver dashboard for a user with no driver profile -> linked:false', drv.status === 200 && drv.json.data?.linked === false, drv.json);

  // Admin + dispatch dashboards return live figures (super admin)
  const adm = await call('GET', '/dashboard/admin', { token: A });
  const byStatusSum = Object.values(adm.json.data?.trips.byStatus || {}).reduce((s, n) => s + n, 0);
  check('admin dashboard: trip total equals sum of statuses', adm.status === 200 && adm.json.data.trips.total === byStatusSum, adm.json.data?.trips);
  check('admin dashboard: users total = active + inactive', adm.json.data?.users.total === adm.json.data?.users.active + adm.json.data?.users.inactive);
  const dis = await call('GET', '/dashboard/dispatch', { token: A });
  check('dispatch dashboard returns live KPIs', dis.status === 200 && typeof dis.json.data?.kpis.availableVehicles === 'number', dis.status);

  // Revoking applies on the very next request
  await grant(['dashboard.overview']);
  check('revoked permission takes effect immediately -> 403', (await call('GET', '/users', { token: T })).status === 403);

  // Lock-out guard: a role holding roles.edit cannot remove it from itself
  await grant(['roles.view', 'roles.edit']);
  const self = await call('PUT', `/roles/${roleId}`, { token: T, body: { permissions: ['roles.view'] } });
  check('cannot remove "Edit roles" from own role -> 400', self.status === 400, self.status);

  // Guards on built-in roles
  const superRole = sys.find((r) => r.key === 'super_admin');
  check('Super Admin role cannot be changed -> 400', (await call('PUT', `/roles/${superRole._id}`, { token: A, body: { permissions: [] } })).status === 400);
  const driverRole = sys.find((r) => r.key === 'driver');
  check('built-in role cannot be renamed -> 400', (await call('PUT', `/roles/${driverRole._id}`, { token: A, body: { name: 'Chauffeur' } })).status === 400);
  check('Super Admin role cannot be deleted -> 400', (await call('DELETE', `/roles/${superRole._id}`, { token: A })).status === 400);
  check('role with users cannot be deleted -> 409', (await call('DELETE', `/roles/${roleId}`, { token: A })).status === 409);

  await User.deleteOne({ email: testEmail });
  check('delete unused custom role -> 200', (await call('DELETE', `/roles/${roleId}`, { token: A })).status === 200);
  roleId = null;
}

await connectDB();
try {
  await run();
} catch (err) {
  console.error('\nRBAC test crashed. Is the server running (npm run dev)?\n', err.message);
  process.exitCode = 1;
} finally {
  await User.deleteOne({ email: testEmail });
  if (roleId) await Role.deleteOne({ _id: roleId });
  summary();
  await disconnectDB();
}
