import { Router } from 'express';
import * as userController from '../controllers/user.controller.js';
import { protect } from '../middleware/auth.js';
import { auditTrail } from '../middleware/auditTrail.js';
import { requirePermission } from '../middleware/permission.js';
import { validate } from '../middleware/validate.js';
import {
  createUserRules,
  resetPasswordRules,
  statusRules,
  updateUserRules,
  userIdRule,
} from '../validators/user.validator.js';

const router = Router();

// Access is controlled by the role's permissions (Roles UI), not hardcoded roles.
router.use(protect);

router.get('/roles', requirePermission('users.view'), userController.listRoles);
router.get('/', requirePermission('users.view'), userController.listUsers);
router.post('/', requirePermission('users.create'), auditTrail('user.create', 'user'), createUserRules, validate, userController.createUser);
router.get('/:id', requirePermission('users.view'), userIdRule, validate, userController.getUser);
router.put('/:id', requirePermission('users.edit'), auditTrail('user.update', 'user'), updateUserRules, validate, userController.updateUser);
router.delete('/:id', requirePermission('users.delete'), auditTrail('user.delete', 'user'), userIdRule, validate, userController.deleteUser);
router.patch('/:id/status', requirePermission('users.status'), auditTrail('user.status', 'user'), statusRules, validate, userController.setUserStatus);
router.patch(
  '/:id/reset-password',
  requirePermission('users.resetPassword'),
  auditTrail('user.reset_password', 'user'),
  resetPasswordRules,
  validate,
  userController.resetUserPassword,
);

export default router;
