import User from '../models/User.js';
import AppError from '../utils/AppError.js';
import { signToken } from '../utils/jwt.js';
import { isRoleActive } from '../utils/roleCache.js';

export async function login(email, password) {
  const user = await User.findOne({ email }).select('+password');

  // Same message for unknown email and wrong password, so attackers can't probe for accounts.
  if (!user || !(await user.comparePassword(password))) {
    throw new AppError('Invalid email or password.', 401);
  }
  if (!user.isActive) {
    throw new AppError('Your account has been deactivated. Contact the administrator.', 403);
  }
  if (!isRoleActive(user.role)) {
    throw new AppError('Your role has been deactivated. Contact the administrator.', 403);
  }

  user.lastLoginAt = new Date();
  await user.save({ validateModifiedOnly: true });

  return { token: signToken(user), user };
}

export async function changePassword(userId, currentPassword, newPassword) {
  const user = await User.findById(userId).select('+password');
  if (!user) throw new AppError('User not found.', 404);

  if (!(await user.comparePassword(currentPassword))) {
    throw new AppError('Current password is incorrect.', 400);
  }
  if (currentPassword === newPassword) {
    throw new AppError('New password must be different from the current password.', 400);
  }

  user.password = newPassword;
  await user.save();

  // Issue a fresh token because older tokens are now invalid.
  return { token: signToken(user), user };
}
