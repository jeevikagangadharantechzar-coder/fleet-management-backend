import jwt from 'jsonwebtoken';
import env from '../config/env.js';

export function signToken(user) {
  const payload = { id: user._id.toString(), role: user.role, tv: user.tokenVersion ?? 0 };
  return jwt.sign(payload, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn,
  });
}

export function verifyToken(token) {
  return jwt.verify(token, env.jwtSecret);
}
