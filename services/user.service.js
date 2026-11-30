import User from '../models/User.js';
import Driver from '../models/Driver.js';
import Trip from '../models/Trip.js';
import Expense from '../models/Expense.js';
import WorkOrder from '../models/WorkOrder.js';
import Notification from '../models/Notification.js';
import AppError from '../utils/AppError.js';
import { ROLES } from '../utils/constants.js';
import { hasRole, isRoleActive } from '../utils/roleCache.js';
import { buildPageMeta, escapeRegex, getPagination } from '../utils/pagination.js';
import { disconnectUser } from '../realtime/socket.js';

const SORTABLE = ['name', 'email', 'role', 'createdAt', 'lastLoginAt'];

// Roles are dynamic: the role must exist in the roles collection.
function assertRoleExists(role) {
  if (!hasRole(role)) throw new AppError('The selected role does not exist.', 400);
  if (!isRoleActive(role)) throw new AppError('The selected role is deactivated. Activate it in Role Management first.', 400);
}

// Only a Super Admin can create, edit or assign the Super Admin role.
function assertCanManage(actor, targetRole) {
  if (targetRole === ROLES.SUPER_ADMIN && actor.role !== ROLES.SUPER_ADMIN) {
    throw new AppError('Only a Super Admin can manage Super Admin accounts.', 403);
  }
}

// Prevents the system from being left with no active Super Admin.
async function assertNotLastSuperAdmin(user) {
  if (user.role !== ROLES.SUPER_ADMIN) return;
  const count = await User.countDocuments({ role: ROLES.SUPER_ADMIN, isActive: true });
  if (count <= 1) {
    throw new AppError('At least one active Super Admin must remain.', 400);
  }
}

async function findUserOrFail(id) {
  const user = await User.findById(id);
  if (!user) throw new AppError('User not found.', 404);
  return user;
}

export async function listUsers(query) {
  const { page, limit, skip } = getPagination(query);
  const filter = {};

  const search = typeof query.search === 'string' ? query.search.trim() : '';
  if (search) {
    const regex = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ name: regex }, { email: regex }, { phone: regex }];
  }
  if (typeof query.role === 'string' && hasRole(query.role)) {
    filter.role = query.role;
  }
  if (query.status === 'active') filter.isActive = true;
  if (query.status === 'inactive') filter.isActive = false;

  const sortField = SORTABLE.includes(query.sortBy) ? query.sortBy : 'createdAt';
  const sortOrder = query.sortOrder === 'asc' ? 1 : -1;

  const [items, total] = await Promise.all([
    User.find(filter)
      .sort({ [sortField]: sortOrder })
      .skip(skip)
      .limit(limit)
      .populate('createdBy', 'name email'),
    User.countDocuments(filter),
  ]);

  return { items, meta: buildPageMeta(total, page, limit) };
}

export async function getUser(id) {
  const user = await User.findById(id).populate('createdBy updatedBy', 'name email');
  if (!user) throw new AppError('User not found.', 404);
  return user;
}

export async function createUser(data, actor) {
  assertRoleExists(data.role);
  assertCanManage(actor, data.role);

  const user = await User.create({
    name: data.name,
    email: data.email,
    phone: data.phone,
    role: data.role,
    password: data.password,
    isActive: data.isActive ?? true,
    createdBy: actor._id,
    updatedBy: actor._id,
  });
  return user;
}

export async function updateUser(id, data, actor) {
  const user = await findUserOrFail(id);

  assertCanManage(actor, user.role);

  if (data.role && data.role !== user.role) {
    assertRoleExists(data.role);
    assertCanManage(actor, data.role);
    if (user._id.equals(actor._id)) {
      throw new AppError('You cannot change your own role.', 400);
    }
    await assertNotLastSuperAdmin(user);
  }

  for (const field of ['name', 'email', 'phone', 'role']) {
    if (data[field] !== undefined) user[field] = data[field];
  }
  user.updatedBy = actor._id;
  await user.save();
  return user;
}

export async function setUserStatus(id, isActive, actor) {
  const user = await findUserOrFail(id);
  assertCanManage(actor, user.role);

  if (user._id.equals(actor._id)) {
    throw new AppError('You cannot change the status of your own account.', 400);
  }
  if (!isActive && user.isActive) {
    await assertNotLastSuperAdmin(user);
  }

  user.isActive = isActive;
  user.updatedBy = actor._id;
  await user.save();
  if (!isActive) disconnectUser(user._id); // close their live notification connection too
  return user;
}

export async function resetUserPassword(id, password, actor) {
  const user = await findUserOrFail(id);
  assertCanManage(actor, user.role);

  user.password = password; // hashed by the pre-save hook, invalidates old tokens
  user.updatedBy = actor._id;
  await user.save();
  disconnectUser(user._id); // old sessions lose their live connection as well
  return user;
}

/*
 * Permanently delete a user. Only allowed when the account has no history
 * (driver profile, trips, expenses, work orders) – otherwise those records
 * would lose who created / drove / approved them. Such users should be
 * deactivated instead. Audit log entries keep the actor's name.
 */
export async function deleteUser(id, actor) {
  const user = await findUserOrFail(id);
  assertCanManage(actor, user.role);

  if (user._id.equals(actor._id)) {
    throw new AppError('You cannot delete your own account.', 400);
  }
  await assertNotLastSuperAdmin(user);

  const uid = user._id;
  const [driver, trip, expense, workOrder] = await Promise.all([
    Driver.exists({ user: uid }),
    Trip.exists({ $or: [{ submittedBy: uid }, { createdBy: uid }, { assignedBy: uid }, { approvedBy: uid }, { reviewedBy: uid }] }),
    Expense.exists({ $or: [{ submittedBy: uid }, { reviewedBy: uid }, { 'payment.paidBy': uid }, { reconciledBy: uid }] }),
    WorkOrder.exists({ $or: [{ requestedBy: uid }, { assignedTo: uid }, { completedBy: uid }] }),
  ]);
  if (driver) {
    throw new AppError('This user is linked to a driver profile. Delete the driver in Drivers first, or deactivate the user instead.', 409);
  }
  if (trip || expense || workOrder) {
    throw new AppError('This user has trip, expense or maintenance history and cannot be deleted. Deactivate the account instead.', 409);
  }

  await Notification.deleteMany({ recipient: uid });
  await user.deleteOne();
  disconnectUser(uid);
  return { _id: uid, name: user.name, email: user.email };
}
