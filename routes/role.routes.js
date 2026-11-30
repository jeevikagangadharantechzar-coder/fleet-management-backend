import { Router } from 'express';
import * as roleController from '../controllers/role.controller.js';
import { protect } from '../middleware/auth.js';
import { auditTrail } from '../middleware/auditTrail.js';
import { requirePermission } from '../middleware/permission.js';
import { validate } from '../middleware/validate.js';
import { createRoleRules, roleIdRule, roleStatusRules, updateRoleRules } from '../validators/role.validator.js';

const router = Router();

router.use(protect);

router.get('/', requirePermission('roles.view'), roleController.listRoles);
router.get('/permissions', requirePermission('roles.view'), roleController.listPermissions);
router.get('/:id', requirePermission('roles.view'), roleIdRule, validate, roleController.getRole);
router.post('/', requirePermission('roles.create'), auditTrail('role.create', 'role'), createRoleRules, validate, roleController.createRole);
router.put('/:id', requirePermission('roles.edit'), auditTrail('role.update_permissions', 'role'), updateRoleRules, validate, roleController.updateRole);
router.patch('/:id/status', requirePermission('roles.status'), auditTrail('role.status', 'role'), roleStatusRules, validate, roleController.setRoleStatus);
router.delete('/:id', requirePermission('roles.delete'), auditTrail('role.delete', 'role'), roleIdRule, validate, roleController.deleteRole);

export default router;
