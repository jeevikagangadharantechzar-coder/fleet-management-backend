import AppError from '../utils/AppError.js';
import { getPermissions } from '../utils/roleCache.js';

/*
 * Permission checks (run after `protect`). Access is decided by the user's
 * role's CURRENT permissions, so changes made in the Roles UI apply on the
 * very next request – no re-login needed.
 *
 *   requirePermission('users.create')            – needs every listed key
 *   requireAnyPermission('trips.viewAll', 'trips.viewOwn') – needs at least one
 */
export function userCan(user, key) {
  return !!user && getPermissions(user.role).has(key);
}

export function requirePermission(...keys) {
  return (req, _res, next) => {
    if (!keys.every((k) => userCan(req.user, k))) {
      throw new AppError('You do not have permission to perform this action.', 403);
    }
    next();
  };
}

export function requireAnyPermission(...keys) {
  return (req, _res, next) => {
    if (!keys.some((k) => userCan(req.user, k))) {
      throw new AppError('You do not have permission to perform this action.', 403);
    }
    next();
  };
}
