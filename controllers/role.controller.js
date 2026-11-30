import * as roleService from '../services/role.service.js';

// GET /api/roles
export async function listRoles(_req, res) {
  res.json({ success: true, data: await roleService.listRoles() });
}

// GET /api/roles/permissions  -> catalog grouped by module
export async function listPermissions(_req, res) {
  res.json({ success: true, data: await roleService.listPermissions() });
}

// GET /api/roles/:id
export async function getRole(req, res) {
  res.json({ success: true, data: await roleService.getRole(req.params.id) });
}

// POST /api/roles
export async function createRole(req, res) {
  const role = await roleService.createRole(req.user, req.body);
  res.status(201).json({ success: true, message: 'Role created', data: role });
}

// PUT /api/roles/:id
export async function updateRole(req, res) {
  const role = await roleService.updateRole(req.user, req.params.id, req.body);
  res.json({ success: true, message: 'Role updated', data: role });
}

// PATCH /api/roles/:id/status  { isActive }
export async function setRoleStatus(req, res) {
  const role = await roleService.setRoleStatus(req.user, req.params.id, req.body.isActive);
  res.json({ success: true, message: `Role ${role.isActive ? 'activated' : 'deactivated'}`, data: role });
}

// DELETE /api/roles/:id
export async function deleteRole(req, res) {
  const role = await roleService.deleteRole(req.params.id);
  res.json({ success: true, message: 'Role deleted', data: role });
}
