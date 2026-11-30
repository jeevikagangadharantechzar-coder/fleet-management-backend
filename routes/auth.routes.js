import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import * as authController from '../controllers/auth.controller.js';
import { protect } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { changePasswordRules, loginRules } from '../validators/auth.validator.js';

const router = Router();

// Slows down password-guessing: 10 failed attempts per IP per 15 minutes.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Too many login attempts. Try again in 15 minutes.' },
});

router.post('/login', loginLimiter, loginRules, validate, authController.login);
router.get('/me', protect, authController.getMe);
router.put('/change-password', protect, changePasswordRules, validate, authController.changePassword);
router.post('/logout', protect, authController.logout);

export default router;
