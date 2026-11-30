import User from '../models/User.js';
import AppError from '../utils/AppError.js';
import { verifyToken } from '../utils/jwt.js';
import { isRoleActive } from '../utils/roleCache.js';

// Verifies the Bearer token and attaches the logged-in user to req.user.
export async function protect(req, _res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;

  if (!token) {
    throw new AppError('Authentication required. Please log in.', 401);
  }

  // jwt errors (expired / invalid) are converted to 401 by the error handler.
  const decoded = verifyToken(token);

  const user = await User.findById(decoded.id);
  if (!user) {
    throw new AppError('The user for this token no longer exists.', 401);
  }
  if (!user.isActive) {
    throw new AppError('Your account has been deactivated. Contact the administrator.', 403);
  }
  if (!isRoleActive(user.role)) {
    // 401 so the app signs the user out; the login screen then explains why.
    throw new AppError('Your role has been deactivated. Contact the administrator.', 401);
  }
  if ((decoded.tv ?? 0) !== (user.tokenVersion ?? 0)) {
    throw new AppError('Password was changed recently. Please log in again.', 401);
  }

  req.user = user;
  next();
}

// Access control is permission-based: see middleware/permission.js.
