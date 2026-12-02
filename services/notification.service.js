import Notification from '../models/Notification.js';
import User from '../models/User.js';
import Role from '../models/Role.js';
import { ROLES } from '../utils/constants.js';
import { emitToUsers } from '../realtime/socket.js';

/*
 * In-app notifications. Delivery is pluggable: every notification is stored
 * in MongoDB (the in-app channel); email/SMS/push channels can be added in
 * `deliver()` later without touching callers.
 *
 * Recipients are chosen by PERMISSION, not by role name, so custom roles that
 * are granted e.g. "trips.approve" receive approval requests too.
 */

const DEFAULT_LINKS = {
  // Trips and expenses have their own pages (older ?open= links still redirect there)
  trip: (id) => `/trips/${id}`,
  expense: (id) => `/expenses/${id}`,
  work_order: (id) => `/maintenance?open=${id}`,
};

function buildLink(entityType, entityId, link) {
  if (link) return link;
  const make = DEFAULT_LINKS[entityType];
  return make && entityId ? make(entityId) : undefined;
}

async function deliver(records) {
  if (!records.length) return [];
  const docs = await Notification.insertMany(records, { ordered: false });
  // Push each new notification to its recipient's open sessions (WebSocket).
  for (const doc of docs) emitToUsers(doc.recipient, 'notification:new', doc.toObject());
  return docs;
}

function toRecords(recipients, { title, message, type = 'system_alert', entityType = 'system', entityId, link }) {
  const href = buildLink(entityType, entityId, link);
  return [...new Set(recipients.map(String))].map((recipient) => ({ recipient, title, message, type, entityType, entityId, link: href }));
}

// Never let a notification failure break the business action that triggered it.
async function safely(fn) {
  try {
    return await fn();
  } catch (err) {
    console.error('Notification delivery failed:', err.message);
    return null;
  }
}

/** One recipient (user id). */
export function createNotification({ recipient, ...payload }) {
  if (!recipient) return null;
  return safely(() => deliver(toRecords([recipient._id || recipient], payload)));
}

/** Several recipients (user ids). */
export function notifyUsers(recipients, payload, { exclude } = {}) {
  const list = recipients.filter(Boolean).map((r) => String(r._id || r)).filter((id) => id !== String(exclude || ''));
  return safely(() => deliver(toRecords(list, payload)));
}

/** Active users whose role holds ANY of the permission keys (Super Admin always included). */
export async function usersWithPermission(keys) {
  const list = Array.isArray(keys) ? keys : [keys];
  const roles = await Role.find({
    $or: [{ permissions: { $in: list }, isActive: { $ne: false } }, { key: ROLES.SUPER_ADMIN }],
  })
    .select('key')
    .lean();
  const users = await User.find({ role: { $in: roles.map((r) => r.key) }, isActive: true }).select('_id').lean();
  return users.map((u) => u._id);
}

export function notifyPermission(keys, payload, { exclude } = {}) {
  return safely(async () => notifyUsers(await usersWithPermission(keys), payload, { exclude }));
}

// ----------------------------------------------------------------- queries

export async function getUserNotifications(userId, { limit = 30, unreadOnly = false } = {}) {
  const n = Math.min(Math.max(Number(limit) || 30, 1), 100);
  const filter = { recipient: userId, ...(unreadOnly && { isRead: false }) };
  const [items, unreadCount] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).limit(n).lean(),
    Notification.countDocuments({ recipient: userId, isRead: false }),
  ]);
  return { items, unreadCount };
}

export async function markNotificationAsRead(id, userId) {
  const doc = await Notification.findOneAndUpdate({ _id: id, recipient: userId }, { isRead: true, readAt: new Date() }, { returnDocument: 'after' });
  if (doc) {
    // Keeps the user's other tabs in sync; the exact unread count travels with the event (no extra API call).
    const unreadCount = await Notification.countDocuments({ recipient: userId, isRead: false });
    emitToUsers(userId, 'notification:read', { id: String(doc._id), unreadCount });
  }
  return doc;
}

export async function markAllNotificationsAsRead(userId) {
  const result = await Notification.updateMany({ recipient: userId, isRead: false }, { isRead: true, readAt: new Date() });
  emitToUsers(userId, 'notification:read-all', {});
  return result;
}

/** Remove notifications about records that no longer exist (call when deleting a record). */
export function removeNotificationsFor(entityIds) {
  const ids = [].concat(entityIds).filter(Boolean);
  if (!ids.length) return null;
  return safely(() => Notification.deleteMany({ entityId: { $in: ids } }));
}

export function deleteNotification(id, userId) {
  return Notification.deleteOne({ _id: id, recipient: userId });
}
