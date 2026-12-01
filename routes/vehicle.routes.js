import { Router } from 'express';
import { body, param } from 'express-validator';
import { protect } from '../middleware/auth.js';
import { requireAnyPermission, requirePermission } from '../middleware/permission.js';
import { validate } from '../middleware/validate.js';
import { uploadDocuments } from '../middleware/upload.js';
import * as c from '../controllers/fleet.controller.js';
import { attachmentHandlers } from '../controllers/attachment.controller.js';
import Vehicle from '../models/Vehicle.js';

const files = attachmentHandlers({ Model: Vehicle, entityType: 'vehicle', labelOf: (v) => v.registrationNumber });

const router = Router();
router.use(protect);

const id = [param('id').isMongoId().withMessage('Invalid vehicle id')];
const fields = (optional) => {
  const f = (rule) => (optional ? rule.optional() : rule);
  return [
    f(body('registrationNumber').isString().trim().isLength({ min: 4, max: 20 }).withMessage('Registration number must be 4-20 characters')),
    f(body('name').isString().trim().isLength({ min: 2, max: 80 }).withMessage('Model / name is required')),
    f(body('type').isString().trim().notEmpty().withMessage('Vehicle type is required')),
    body('capacity').optional().isInt({ min: 1, max: 200 }).withMessage('Seating capacity must be 1-200').toInt(),
    body('cargoCapacityKg').optional().isFloat({ min: 0 }).withMessage('Cargo capacity cannot be negative').toFloat(),
    body('currentOdometer').optional().isFloat({ min: 0 }).withMessage('Odometer cannot be negative').toFloat(),
    body('fuelEfficiencyKmpl').optional({ values: 'falsy' }).isFloat({ min: 0, max: 100 }).withMessage('Mileage must be between 0 and 100 km/L').toFloat(),
    body('nextServiceKm').optional({ values: 'null' }).isFloat({ min: 0 }).withMessage('Next service km cannot be negative').toFloat(),
    body('documents').optional().isArray().withMessage('documents must be a list'),
  ];
};

router.get('/', requirePermission('vehicles.view'), c.listVehicles);
router.get('/:id', requirePermission('vehicles.view'), id, validate, c.getVehicle);
router.post('/', requirePermission('vehicles.create'), fields(false), validate, c.createVehicle);
router.put('/:id', requirePermission('vehicles.edit'), id, fields(true), validate, c.updateVehicle);
router.patch('/:id/status', requirePermission('vehicles.edit'), id, body('isActive').isBoolean().toBoolean(), validate, c.setVehicleStatus);
router.delete('/:id', requirePermission('vehicles.delete'), id, validate, c.deleteVehicle);

// Attachments (RC, insurance, permit scans, photos …). Registering a vehicle uploads its files right after creating it.
const attId = [...id, param('attId').isMongoId().withMessage('Invalid attachment id')];
router.post('/:id/attachments', requireAnyPermission('vehicles.create', 'vehicles.edit'), id, validate, uploadDocuments, files.upload);
router.get('/:id/attachments/:attId', requirePermission('vehicles.view'), attId, validate, files.download);
router.delete('/:id/attachments/:attId', requirePermission('vehicles.edit'), attId, validate, files.remove);

export default router;
