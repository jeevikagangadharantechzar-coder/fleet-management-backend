import { Router } from 'express';
import { body, param } from 'express-validator';
import { protect } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permission.js';
import { validate } from '../middleware/validate.js';
import * as svc from '../services/maintenance.service.js';
import { audit } from '../services/audit.service.js';

/*
 *  GET    /api/maintenance                 maintenance.view
 *  GET    /api/maintenance/:id             maintenance.view
 *  POST   /api/maintenance                 maintenance.request   work request (scheduled / reported issue)
 *  PATCH  /api/maintenance/:id/inspect     maintenance.work      odometer, symptoms, diagnosis, labour, parts
 *  PATCH  /api/maintenance/:id/estimate    maintenance.work      labour, parts
 *  PATCH  /api/maintenance/:id/start       maintenance.work
 *  PATCH  /api/maintenance/:id/progress    maintenance.work      note, parts
 *  PATCH  /api/maintenance/:id/complete    maintenance.work      actualCost, serviceDetails, nextServiceKm
 *  PATCH  /api/maintenance/:id/cancel      maintenance.cancel    reason
 */
const router = Router();
router.use(protect);
const id = [param('id').isMongoId().withMessage('Invalid work order id')];

const act = (perm, action, fn, rules = []) => [
  requirePermission(perm),
  id,
  ...rules,
  validate,
  async (req, res) => {
    const wo = await fn(req.user, req.params.id, req.body);
    await audit(req, { action: `work_order.${action}`, entityType: 'work_order', entityId: wo._id, entityLabel: wo.woNumber, summary: `${wo.woNumber} → ${wo.status}` });
    res.json({ success: true, message: `Work order ${wo.status.toLowerCase()}`, data: await svc.getWorkOrder(wo._id) });
  },
];

router.get('/', requirePermission('maintenance.view'), async (req, res) => {
  const { items, meta } = await svc.listWorkOrders(req.query);
  res.json({ success: true, data: items, meta });
});
router.get('/:id', requirePermission('maintenance.view'), id, validate, async (req, res) => {
  res.json({ success: true, data: await svc.getWorkOrder(req.params.id) });
});
router.post(
  '/',
  requirePermission('maintenance.request'),
  body('vehicle').isMongoId().withMessage('Select a vehicle'),
  body('title').isString().trim().isLength({ min: 3, max: 150 }).withMessage('Title must be 3-150 characters'),
  body('maintenanceType').isString().trim().notEmpty().withMessage('Maintenance type is required'),
  body('scheduledDate').optional({ values: 'falsy' }).isISO8601().withMessage('Invalid date'),
  validate,
  async (req, res) => {
    const wo = await svc.createWorkOrder(req.user, req.body);
    await audit(req, { action: 'work_order.create', entityType: 'work_order', entityId: wo._id, entityLabel: wo.woNumber, summary: `Requested ${wo.woNumber}: ${wo.title}`, after: wo });
    res.status(201).json({ success: true, message: 'Work request created', data: await svc.getWorkOrder(wo._id) });
  },
);
router.patch('/:id/inspect', ...act('maintenance.work', 'inspect', svc.inspectWorkOrder, [body('odometer').isFloat({ min: 0 }).withMessage('Odometer reading is required')]));
router.patch('/:id/estimate', ...act('maintenance.work', 'estimate', svc.updateEstimate));
router.patch('/:id/start', ...act('maintenance.work', 'start', svc.startWorkOrder));
router.patch('/:id/progress', ...act('maintenance.work', 'progress', svc.addProgress, [body('note').isString().trim().notEmpty().withMessage('Note is required')]));
router.patch('/:id/complete', ...act('maintenance.work', 'complete', svc.completeWorkOrder, [body('actualCost').isFloat({ min: 0 }).withMessage('Actual cost is required')]));
router.patch('/:id/cancel', ...act('maintenance.cancel', 'cancel', svc.cancelWorkOrder, [body('reason').isString().trim().notEmpty().withMessage('Reason is required')]));

export default router;
