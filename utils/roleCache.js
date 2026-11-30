import { ROLES } from './constants.js';
import { PERMISSION_KEYS } from '../config/permissions.js';

/*
 * In-memory snapshot of the roles collection: key → { name, permissions }.
 * Loaded at start-up and reloaded after every role change, so permission
 * checks on each request never hit the database. (Single API process; with
 * several processes this would move to a shared cache or change stream.)
 */
let roles = new Map();

export function loadRoles(list) {
  roles = new Map(
    list.map((r) => [r.key, { name: r.name, permissions: new Set(r.permissions), isActive: r.isActive !== false }]),
  );
}

export function hasRole(key) {
  return roles.has(key);
}

// Super Admin can never be deactivated. Unknown roles count as inactive.
export function isRoleActive(key) {
  if (key === ROLES.SUPER_ADMIN) return true;
  return roles.get(key)?.isActive === true;
}

export function getRoleName(key) {
  return roles.get(key)?.name || key;
}

// Super Admin always holds every permission, whatever is stored.
// A deactivated role grants nothing.
export function getPermissions(key) {
  if (key === ROLES.SUPER_ADMIN) return new Set(PERMISSION_KEYS);
  const role = roles.get(key);
  return role?.isActive ? role.permissions : new Set();
}

export function roleOptions() {
  return [...roles.entries()]
    .map(([value, r]) => ({ value, label: r.isActive ? r.name : `${r.name} (inactive)`, isActive: r.isActive }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
