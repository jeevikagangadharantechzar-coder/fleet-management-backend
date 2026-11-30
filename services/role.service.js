import Role from '../models/Role.js';
import Permission from '../models/Permission.js';
import User from '../models/User.js';
import Settings from '../models/Settings.js';
import AppError from '../utils/AppError.js';
import { ROLES } from '../utils/constants.js';
import { loadRoles } from '../utils/roleCache.js';
import { disconnectUser } from '../realtime/socket.js';
import { PERMISSIONS, PERMISSION_KEYS, PERMISSION_MODULES, RENAMED_PERMISSIONS, SYSTEM_ROLES } from '../config/permissions.js';

export async function refreshRoleCache() {
  loadRoles(await Role.find().lean());
}

/*
 * Runs on every server start (idempotent):
 *  1. Sync the permission catalog (definitions) into the `permissions` collection.
 *  2. Create any missing built-in role WITHOUT permissions - admins grant them
 *     (except built-in roles an admin deliberately deleted).
 *  3. Carry renamed permission keys over, and strip keys that no longer exist.
 *  4. Load the role cache used by permission checks.
 * Role permissions are never seeded or overwritten here.
 */
export async function bootstrapRbac() {
  await Permission.bulkWrite(
    PERMISSIONS.map((p) => ({ updateOne: { filter: { key: p.key }, update: { $set: p }, upsert: true } })),
  );
  await Permission.deleteMany({ key: { $nin: PERMISSION_KEYS } });

  const removed = await removedSystemRoleKeys();
  for (const def of SYSTEM_ROLES) {
    if (def.key !== ROLES.SUPER_ADMIN && removed.includes(def.key)) continue;
    await Role.updateOne(
      { key: def.key },
      { $setOnInsert: { ...def, permissions: [] }, $set: { isSystem: true } },
      { upsert: true },
    );
  }

  for (const [from, to] of Object.entries(RENAMED_PERMISSIONS)) {
    await Role.updateMany({ permissions: from }, { $addToSet: { permissions: to } });
  }
  await Role.updateMany({}, { $pull: { permissions: { $nin: PERMISSION_KEYS } } });

  await refreshRoleCache();
}

async function removedSystemRoleKeys() {
  const s = await Settings.findById('company').select('removedSystemRoles').lean();
  return s?.removedSystemRoles || [];
}

// Permission catalog grouped by module, in catalog order.
export async function listPermissions() {
  const docs = await Permission.find().sort({ order: 1 }).lean();
  const byModule = new Map(PERMISSION_MODULES.map((m) => [m.module, { module: m.module, label: m.label, permissions: [] }]));
  for (const d of docs) {
    byModule.get(d.module)?.permissions.push({ key: d.key, action: d.action, label: d.label, description: d.description });
  }
  return [...byModule.values()].filter((m) => m.permissions.length);
}

function assertValidPermissions(keys) {
  const unknown = keys.filter((k) => !PERMISSION_KEYS.includes(k));
  if (unknown.length) throw new AppError(`Unknown permission(s): ${unknown.join(', ')}`, 400);
}

const slugify = (name) =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'role';

function present(role, userCount = 0) {
  const json = role.toJSON ? role.toJSON() : role;
  delete json.__v;
  // Super Admin's effective permissions are always the full catalog
  if (json.key === ROLES.SUPER_ADMIN) json.permissions = [...PERMISSION_KEYS];
  return { ...json, userCount };
}

export async function listRoles() {
  const [roles, counts] = await Promise.all([
    Role.find().sort({ createdAt: -1, _id: -1 }) /* newest first */.lean(),
    User.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]),
  ]);
  const countOf = new Map(counts.map((c) => [c._id, c.count]));
  return roles.map((r) => present(r, countOf.get(r.key) || 0));
}

export async function getRole(id) {
  const role = await Role.findById(id).lean();
  if (!role) throw new AppError('Role not found.', 404);
  return present(role, await User.countDocuments({ role: role.key }));
}

export async function createRole(actor, { name, description = '', permissions = [] }) {
  assertValidPermissions(permissions);
  const base = slugify(name);
  let key = /^[a-z]/.test(base) ? base : `role_${base}`;
  for (let n = 2; await Role.exists({ key }); n += 1) key = `${base}_${n}`;

  try {
    const role = await Role.create({
      key,
      name,
      description,
      permissions: [...new Set(permissions)],
      isSystem: false,
      isActive: true,
      createdBy: actor._id,
      updatedBy: actor._id,
    });
    // Re-creating a deleted built-in role (same key) brings it back for good.
    if (SYSTEM_ROLES.some((r) => r.key === key)) {
      await Settings.updateOne({ _id: 'company' }, { $pull: { removedSystemRoles: key } });
    }
    await refreshRoleCache();
    return present(role);
  } catch (err) {
    if (err.code === 11000) throw new AppError('A role with this name already exists.', 409);
    throw err;
  }
}

export async function updateRole(actor, id, data) {
  const role = await Role.findById(id);
  if (!role) throw new AppError('Role not found.', 404);

  if (role.key === ROLES.SUPER_ADMIN) {
    throw new AppError('The Super Admin role always has full access and cannot be changed.', 400);
  }
  if (role.isSystem && data.name !== undefined && data.name !== role.name) {
    throw new AppError('Built-in roles cannot be renamed.', 400);
  }

  if (data.permissions !== undefined) {
    assertValidPermissions(data.permissions);
    const next = [...new Set(data.permissions)];
    // Don't let someone remove their own ability to manage roles (lock-out).
    if (actor.role === role.key && !next.includes('roles.edit')) {
      throw new AppError('You cannot remove "Edit roles" from your own role – you would lose access to this page.', 400);
    }
    role.permissions = next;
  }
  if (data.name !== undefined) role.name = data.name;
  if (data.description !== undefined) role.description = data.description;
  role.updatedBy = actor._id;

  try {
    await role.save();
  } catch (err) {
    if (err.code === 11000) throw new AppError('A role with this name already exists.', 409);
    throw err;
  }
  await refreshRoleCache();
  return present(role, await User.countDocuments({ role: role.key }));
}

/*
 * Activate / deactivate a role. While inactive the role grants nothing:
 * its users are signed out (next request returns 401, live connection closed)
 * and cannot log in until the role is activated again.
 */
export async function setRoleStatus(actor, id, isActive) {
  const role = await Role.findById(id);
  if (!role) throw new AppError('Role not found.', 404);
  if (role.key === ROLES.SUPER_ADMIN) {
    throw new AppError('The Super Admin role cannot be deactivated.', 400);
  }
  if (!isActive && actor.role === role.key) {
    throw new AppError('You cannot deactivate your own role – you would be signed out immediately.', 400);
  }

  role.isActive = isActive;
  role.updatedBy = actor._id;
  await role.save();
  await refreshRoleCache();

  if (!isActive) {
    const users = await User.find({ role: role.key }).select('_id').lean();
    users.forEach((u) => disconnectUser(u._id));
  }
  return present(role, await User.countDocuments({ role: role.key }));
}

export async function deleteRole(id) {
  const role = await Role.findById(id);
  if (!role) throw new AppError('Role not found.', 404);
  if (role.key === ROLES.SUPER_ADMIN) throw new AppError('The Super Admin role cannot be deleted.', 400);

  const users = await User.countDocuments({ role: role.key });
  if (users > 0) {
    throw new AppError(`This role is assigned to ${users} user${users > 1 ? 's' : ''}. Move them to another role first.`, 409);
  }
  if (role.isSystem) {
    // Remember the deletion so the next server start does not recreate it.
    await Settings.updateOne(
      { _id: 'company' },
      { $addToSet: { removedSystemRoles: role.key } },
      { upsert: true, setDefaultsOnInsert: true },
    );
  }
  await role.deleteOne();
  await refreshRoleCache();
  return { _id: role._id, key: role.key, name: role.name };
}
