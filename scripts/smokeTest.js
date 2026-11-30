// End-to-end check of Phase 1 against the RUNNING server.
// 1) npm run dev   2) in another terminal: npm run test:auth
import '../config/env.js';
import { connectDB, disconnectDB } from '../config/db.js';
import User from '../models/User.js';

const BASE = `http://localhost:${process.env.PORT || 5000}/api`;
const ADMIN = {
  email: (process.env.SEED_ADMIN_EMAIL || 'superadmin@fleet.local').toLowerCase(),
  password: process.env.SEED_ADMIN_PASSWORD || 'Admin@12345',
};
const testEmail = `smoke.${Date.now()}@fleet.local`;

let passed = 0;
let failed = 0;

async function call(method, path, { token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

function check(name, condition, info = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${name} ${info}`);
  }
}

async function run() {
  console.log(`Testing ${BASE}\n`);

  const health = await call('GET', '/health');
  check('health endpoint reports DB connected', health.json.database === 'connected', JSON.stringify(health.json));

  const bad = await call('POST', '/auth/login', { body: { email: ADMIN.email, password: 'wrong-Pass1' } });
  check('login with wrong password -> 401', bad.status === 401, bad.status);

  const invalid = await call('POST', '/auth/login', { body: { email: 'not-an-email', password: '' } });
  check('login with invalid input -> 422', invalid.status === 422, invalid.status);

  const injection = await call('POST', '/auth/login', { body: { email: { $gt: '' }, password: { $gt: '' } } });
  check('NoSQL injection attempt rejected', injection.status === 422, injection.status);

  const login = await call('POST', '/auth/login', { body: ADMIN });
  const adminToken = login.json.data?.token;
  check('super admin login -> 200 + token', login.status === 200 && !!adminToken, JSON.stringify(login.json));
  check('password hash never returned', login.json.data?.user && !('password' in login.json.data.user));

  const noToken = await call('GET', '/auth/me');
  check('GET /auth/me without token -> 401', noToken.status === 401, noToken.status);

  const badToken = await call('GET', '/auth/me', { token: 'abc.def.ghi' });
  check('GET /auth/me with invalid token -> 401', badToken.status === 401, badToken.status);

  const me = await call('GET', '/auth/me', { token: adminToken });
  check('GET /auth/me with token -> current user', me.json.data?.user?.email === ADMIN.email);

  const weak = await call('POST', '/users', {
    token: adminToken,
    body: { name: 'Weak', email: testEmail, role: 'driver', password: 'weak' },
  });
  check('create user with weak password -> 422', weak.status === 422, weak.status);

  const created = await call('POST', '/users', {
    token: adminToken,
    body: { name: 'Smoke Driver', email: testEmail, phone: '9876543210', role: 'driver', password: 'Driver@123' },
  });
  const newId = created.json.data?._id;
  check('create user -> 201', created.status === 201 && !!newId, JSON.stringify(created.json));

  const stored = await User.findById(newId).select('+password');
  check('password stored as bcrypt hash', stored?.password?.startsWith('$2') && stored.password !== 'Driver@123');

  const dup = await call('POST', '/users', {
    token: adminToken,
    body: { name: 'Dup', email: testEmail, role: 'driver', password: 'Driver@123' },
  });
  check('duplicate email -> 409', dup.status === 409, dup.status);

  const list = await call('GET', `/users?search=${encodeURIComponent('Smoke Driver')}`, { token: adminToken });
  check('list + search users', list.status === 200 && list.json.data?.some((u) => u._id === newId));

  const updated = await call('PUT', `/users/${newId}`, { token: adminToken, body: { name: 'Smoke Driver Edited' } });
  check('update user', updated.json.data?.name === 'Smoke Driver Edited', JSON.stringify(updated.json));

  const driverLogin = await call('POST', '/auth/login', { body: { email: testEmail, password: 'Driver@123' } });
  const driverToken = driverLogin.json.data?.token;
  check('new user can log in', driverLogin.status === 200 && !!driverToken);

  const forbidden = await call('GET', '/users', { token: driverToken });
  check('driver cannot access user management -> 403', forbidden.status === 403, forbidden.status);

  const self = await call('PATCH', `/users/${login.json.data.user._id}/status`, {
    token: adminToken,
    body: { isActive: false },
  });
  check('admin cannot deactivate own account -> 400', self.status === 400, self.status);

  await call('PATCH', `/users/${newId}/status`, { token: adminToken, body: { isActive: false } });
  const blocked = await call('POST', '/auth/login', { body: { email: testEmail, password: 'Driver@123' } });
  check('deactivated user cannot log in -> 403', blocked.status === 403, blocked.status);

  const oldTokenBlocked = await call('GET', '/auth/me', { token: driverToken });
  check('deactivated user token rejected -> 403', oldTokenBlocked.status === 403, oldTokenBlocked.status);

  await call('PATCH', `/users/${newId}/status`, { token: adminToken, body: { isActive: true } });
  await call('PATCH', `/users/${newId}/reset-password`, { token: adminToken, body: { password: 'NewPass@123' } });
  const afterReset = await call('GET', '/auth/me', { token: driverToken });
  check('token issued before password reset is rejected -> 401', afterReset.status === 401, afterReset.status);

  const relogin = await call('POST', '/auth/login', { body: { email: testEmail, password: 'NewPass@123' } });
  const tokenA = relogin.json.data?.token;
  check('login with reset password works', relogin.status === 200 && !!tokenA);

  const wrongCurrent = await call('PUT', '/auth/change-password', {
    token: tokenA,
    body: { currentPassword: 'Wrong@123', newPassword: 'Changed@123' },
  });
  check('change password with wrong current password -> 400', wrongCurrent.status === 400, wrongCurrent.status);

  const changed = await call('PUT', '/auth/change-password', {
    token: tokenA,
    body: { currentPassword: 'NewPass@123', newPassword: 'Changed@123' },
  });
  const tokenB = changed.json.data?.token;
  check('change own password -> 200 + new token', changed.status === 200 && !!tokenB, JSON.stringify(changed.json));
  check('old token rejected after change', (await call('GET', '/auth/me', { token: tokenA })).status === 401);
  check('new token works after change', (await call('GET', '/auth/me', { token: tokenB })).status === 200);

  const notFound = await call('GET', '/does-not-exist');
  check('unknown route -> 404', notFound.status === 404, notFound.status);

  // Clean up the test user.
  await User.deleteOne({ _id: newId });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}

await connectDB();
try {
  await run();
} catch (err) {
  console.error('\nSmoke test crashed. Is the server running (npm run dev)?\n', err.message);
  process.exitCode = 1;
} finally {
  await disconnectDB();
}
