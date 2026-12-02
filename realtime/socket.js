import { Server } from 'socket.io';
import env from '../config/env.js';
import User from '../models/User.js';
import { verifyToken } from '../utils/jwt.js';
import { isRoleActive } from '../utils/roleCache.js';

/*
 * Real-time channel (Socket.IO over WebSocket).
 *
 * Every connection is authenticated with the same JWT as the REST API and
 * joins a private room `user:<id>`. Services push events to users with
 * `emitToUsers()`; nothing is broadcast to everyone.
 *
 * Events sent to the browser:
 *   notification:new       – a notification document was created for this user
 *   notification:read      – { id }  one notification was marked read (sync other tabs)
 *   notification:read-all  – all of this user's notifications were marked read
 *   data:changed           – { entity } records of this kind changed (trips, expenses, ...);
 *                            open pages showing that kind reload once. Carries no data.
 */

let io = null;

export function initRealtime(server) {
  io = new Server(server, {
    cors: { origin: env.clientUrls, credentials: true },
    // Plain WebSocket only: no HTTP long-polling requests in the logs.
    transports: ['websocket'],
  });

  // Same checks as the `protect` middleware: valid token, user exists, active, token not revoked.
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error('Authentication required'));
      const decoded = verifyToken(token);
      const user = await User.findById(decoded.id).select('_id role isActive tokenVersion').lean();
      if (!user || !user.isActive || !isRoleActive(user.role) || (decoded.tv ?? 0) !== (user.tokenVersion ?? 0)) {
        return next(new Error('Session is no longer valid'));
      }
      socket.data.userId = String(user._id);
      return next();
    } catch {
      return next(new Error('Invalid or expired token'));
    }
  });

  io.on('connection', (socket) => {
    socket.join(`user:${socket.data.userId}`);
  });

  return io;
}

/** Send an event to one or more users (ids or documents). Never throws. */
export function emitToUsers(userIds, event, payload) {
  if (!io) return;
  const rooms = [...new Set([].concat(userIds).filter(Boolean).map((u) => `user:${String(u._id || u)}`))];
  if (rooms.length) io.to(rooms).emit(event, payload);
}

/** Send an event to every signed-in session. */
export function broadcast(event, payload) {
  io?.emit(event, payload);
}

/*
 * Express middleware: after any successful create/update/delete under /api,
 * tell connected clients which kind of record changed. This replaces timed
 * polling – pages call the API again only when something really changed.
 */
const SILENT = new Set(['auth', 'notifications']); // own events / no shared data
export function announceChanges(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const entity = req.path.split('/')[1];
  if (entity && !SILENT.has(entity)) {
    res.on('finish', () => {
      if (res.statusCode < 400) broadcast('data:changed', { entity });
    });
  }
  return next();
}

/** Drop every open connection of a user (e.g. after deactivation or a password change). */
export function disconnectUser(userId) {
  if (!io) return;
  io.in(`user:${String(userId)}`).disconnectSockets(true);
}
