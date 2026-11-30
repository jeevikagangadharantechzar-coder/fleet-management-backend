import { Router } from 'express';
import { param } from 'express-validator';
import { protect } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import * as notificationController from '../controllers/notification.controller.js';

const router = Router();
const idRule = [param('id').isMongoId().withMessage('Invalid notification id'), validate];

// Every signed-in user can read and manage only their OWN notifications.
router.use(protect);
router.get('/', notificationController.getNotifications);
router.post('/mark-all-read', notificationController.markAllAsRead);
router.patch('/:id/read', idRule, notificationController.markAsRead);
router.delete('/:id', idRule, notificationController.remove);

export default router;
