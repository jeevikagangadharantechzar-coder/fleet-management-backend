// Shared helpers for the end-to-end test scripts (run against the live server).
import '../../config/env.js';

export const BASE = `http://localhost:${process.env.PORT || 5000}/api`;

export const ADMIN = {
  email: (process.env.SEED_ADMIN_EMAIL || 'superadmin@fleet.local').toLowerCase(),
  password: process.env.SEED_ADMIN_PASSWORD || 'Admin@12345',
};

const results = { passed: 0, failed: 0 };

export async function call(method, path, { token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

export function check(name, condition, info = '') {
  if (condition) {
    results.passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    results.failed += 1;
    console.log(`  FAIL  ${name} ${typeof info === 'string' ? info : JSON.stringify(info)}`);
  }
}

export async function loginAs(email, password) {
  const r = await call('POST', '/auth/login', { body: { email, password } });
  if (r.status !== 200) throw new Error(`Login failed for ${email}: ${r.status} ${JSON.stringify(r.json)}`);
  return r.json.data;
}

export function summary() {
  console.log(`\n${results.passed} passed, ${results.failed} failed`);
  process.exitCode = results.failed ? 1 : 0;
}
