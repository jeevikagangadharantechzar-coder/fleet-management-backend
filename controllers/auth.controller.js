import * as authService from '../services/auth.service.js';
import { audit, recordAudit } from '../services/audit.service.js';
import { getPermissions } from '../utils/roleCache.js';

// The client uses this list only to show/hide UI – every API still checks.
const permissionsOf = (user) => [...getPermissions(user.role)];

// POST /api/auth/login
export async function login(req, res) {
  let result;
  try {
    result = await authService.login(req.body.email, req.body.password);
  } catch (err) {
    await recordAudit({ action: 'auth.login_failed', entityType: 'auth', entityLabel: String(req.body.email || ''), summary: `Failed sign-in for ${req.body.email}`, ip: req.ip, userAgent: req.get('user-agent') });
    throw err;
  }
  const { token, user } = result;
  await recordAudit({ actor: user, action: 'auth.login', entityType: 'user', entityId: user._id, entityLabel: user.email, summary: `${user.name} signed in`, ip: req.ip, userAgent: req.get('user-agent') });
  res.json({ success: true, message: 'Login successful', data: { token, user, permissions: permissionsOf(user) } });
}

// GET /api/auth/me
export async function getMe(req, res) {
  res.json({ success: true, data: { user: req.user, permissions: permissionsOf(req.user) } });
}

// PUT /api/auth/change-password
export async function changePassword(req, res) {
  const { token, user } = await authService.changePassword(
    req.user._id,
    req.body.currentPassword,
    req.body.newPassword,
  );
  await audit(req, { action: 'auth.change_password', entityType: 'user', entityId: user._id, entityLabel: user.email, summary: `${user.name} changed their password` });
  res.json({ success: true, message: 'Password changed successfully', data: { token, user, permissions: permissionsOf(user) } });
}

// POST /api/auth/logout
// JWTs are stateless: the client deletes its token. The endpoint exists so the
// frontend has one consistent place to call (and for audit logging in Phase 8).
export async function logout(req, res) {
  await audit(req, { action: 'auth.logout', entityType: 'user', entityId: req.user._id, entityLabel: req.user.email, summary: `${req.user.name} signed out` });
  res.json({ success: true, message: 'Logged out' });
}
