import * as notificationService from '../services/notification.service.js';
import AppError from '../utils/AppError.js';

// GET /api/notifications?limit=&unread=true  -> { notifications, unreadCount }
export async function getNotifications(req, res) {
  const { items, unreadCount } = await notificationService.getUserNotifications(req.user._id, {
    limit: req.query.limit,
    unreadOnly: req.query.unread === 'true',
  });
  res.json({ success: true, notifications: items, unreadCount });
}

// PATCH /api/notifications/:id/read
export async function markAsRead(req, res) {
  const notification = await notificationService.markNotificationAsRead(req.params.id, req.user._id);
  if (!notification) throw new AppError('Notification not found.', 404);
  res.json({ success: true, notification });
}

// POST /api/notifications/mark-all-read
export async function markAllAsRead(req, res) {
  const r = await notificationService.markAllNotificationsAsRead(req.user._id);
  res.json({ success: true, message: 'All notifications marked as read', updated: r.modifiedCount });
}

// DELETE /api/notifications/:id
export async function remove(req, res) {
  const r = await notificationService.deleteNotification(req.params.id, req.user._id);
  if (!r.deletedCount) throw new AppError('Notification not found.', 404);
  res.json({ success: true, message: 'Notification deleted' });
}
