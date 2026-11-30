import * as userService from '../services/user.service.js';
import { roleOptions } from '../utils/roleCache.js';

// GET /api/users?page=&limit=&search=&role=&status=&sortBy=&sortOrder=
export async function listUsers(req, res) {
  const { items, meta } = await userService.listUsers(req.query);
  res.json({ success: true, data: items, meta });
}

// GET /api/users/roles  -> role options for dropdowns
export async function listRoles(_req, res) {
  res.json({ success: true, data: roleOptions() });
}

// GET /api/users/:id
export async function getUser(req, res) {
  const user = await userService.getUser(req.params.id);
  res.json({ success: true, data: user });
}

// POST /api/users
export async function createUser(req, res) {
  const user = await userService.createUser(req.body, req.user);
  res.status(201).json({ success: true, message: 'User created successfully', data: user });
}

// PUT /api/users/:id
export async function updateUser(req, res) {
  const user = await userService.updateUser(req.params.id, req.body, req.user);
  res.json({ success: true, message: 'User updated successfully', data: user });
}

// PATCH /api/users/:id/status
export async function setUserStatus(req, res) {
  const user = await userService.setUserStatus(req.params.id, req.body.isActive, req.user);
  res.json({
    success: true,
    message: `User ${user.isActive ? 'activated' : 'deactivated'} successfully`,
    data: user,
  });
}

// DELETE /api/users/:id
export async function deleteUser(req, res) {
  const user = await userService.deleteUser(req.params.id, req.user);
  res.json({ success: true, message: 'User deleted successfully', data: user });
}

// PATCH /api/users/:id/reset-password
export async function resetUserPassword(req, res) {
  await userService.resetUserPassword(req.params.id, req.body.password, req.user);
  res.json({ success: true, message: 'Password reset successfully' });
}
