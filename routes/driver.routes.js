import { Router } from 'express';
import { body, param } from 'express-validator';
import { protect } from '../middleware/auth.js';
import { requireAnyPermission, requirePermission } from '../middleware/permission.js';
import { validate } from '../middleware/validate.js';
import { uploadDocuments } from '../middleware/upload.js';
import * as c from '../controllers/fleet.controller.js';
import { attachmentHandlers } from '../controllers/attachment.controller.js';
import Driver from '../models/Driver.js';

const files = attachmentHandlers({ Model: Driver, entityType: 'driver', labelOf: (d) => d.fullName });

const router = Router();
router.use(protect);

const id = [param('id').isMongoId().withMessage('Invalid driver id')];
const common = [
  // Empty = not provided (the driver's user phone is used), so only check values that were entered.
  body('phone').optional({ values: 'falsy' }).isString().trim().matches(/^[0-9+\-\s()]{7,20}$/).withMessage('Invalid phone number'),
  body('licenseExpiryDate').optional({ values: 'falsy' }).isISO8601().withMessage('Licence expiry must be a valid date'),
  body('licenseClass').optional().isArray().withMessage('Licence class must be a list'),
];

router.get('/', requirePermission('drivers.view'), c.listDrivers);
router.get('/linkable-users', requirePermission('drivers.create'), c.linkableUsers);
router.get('/:id', requirePermission('drivers.view'), id, validate, c.getDriver);
router.post(
  '/',
  requirePermission('drivers.create'),
  body('user').isMongoId().withMessage('Select the user account to link'),
  body('licenseNumber').isString().trim().isLength({ min: 5, max: 25 }).withMessage('Licence number must be 5-25 characters'),
  body('licenseExpiryDate').isISO8601().withMessage('Licence expiry date is required'),
  body('licenseClass').isArray({ min: 1 }).withMessage('Select at least one licence class'),
  ...common,
  validate,
  c.createDriver,
);
router.put('/:id', requirePermission('drivers.edit'), id, ...common, body('licenseNumber').optional({ values: 'falsy' }).isString().trim().isLength({ min: 5, max: 25 }).withMessage('Licence number must be 5-25 characters'), validate, c.updateDriver);
router.patch('/:id/status', requirePermission('drivers.edit'), id, body('isActive').isBoolean().toBoolean(), validate, c.setDriverStatus);
router.delete('/:id', requirePermission('drivers.delete'), id, validate, c.deleteDriver);

// Attachments (licence scan, ID proof, photo …). Registering a driver uploads its files right after creating it.
const attId = [...id, param('attId').isMongoId().withMessage('Invalid attachment id')];
router.post('/:id/attachments', requireAnyPermission('drivers.create', 'drivers.edit'), id, validate, uploadDocuments, files.upload);
router.get('/:id/attachments/:attId', requirePermission('drivers.view'), attId, validate, files.download);
router.delete('/:id/attachments/:attId', requirePermission('drivers.edit'), attId, validate, files.remove);

export default router;
