import { Router } from 'express';
import { auditTrail } from '../middleware/auditTrail.js';
import { uploadOdometerPhoto, uploadReceipt } from '../middleware/upload.js';
import { forViewer, submitExpense } from '../services/expense.service.js';
import { protect } from '../middleware/auth.js';
import { requirePermission, requireAnyPermission } from '../middleware/permission.js';
import { validate } from '../middleware/validate.js';
import * as tripValidator from '../validators/trip.validator.js';
import * as tripController from '../controllers/trip.controller.js';

const router = Router();

router.use(protect);

// Driver specific routes
router.get(
  '/my-trips',
  requireAnyPermission('trips.viewOwn', 'trips.view'),
  tripController.getDriverTrips
);

router.patch(
  '/:id/accept',
  auditTrail('trip.accept', 'trip'),
  requirePermission('trips.accept'),
  tripController.driverAcceptTrip
);

router.patch(
  '/:id/driver-reject',
  auditTrail('trip.driver_reject', 'trip'),
  requirePermission('trips.accept'),
  tripValidator.validateRejectTrip,
  validate,
  tripController.driverRejectTrip
);

router.patch(
  '/:id/start',
  auditTrail('trip.start', 'trip'),
  requirePermission('trips.start'),
  uploadOdometerPhoto, // multipart: startingOdometer, lat/lng/accuracy, "photo"
  tripValidator.validateStartTrip,
  validate,
  tripController.driverStartTrip
);

router.patch(
  '/:id/pause',
  auditTrail('trip.pause', 'trip'),
  requirePermission('trips.pause'),
  tripController.driverPauseTrip
);

router.patch(
  '/:id/resume',
  auditTrail('trip.resume', 'trip'),
  requirePermission('trips.pause'),
  tripController.driverResumeTrip
);

router.patch(
  '/:id/complete',
  auditTrail('trip.complete', 'trip'),
  requirePermission('trips.complete'),
  uploadOdometerPhoto, // multipart: endingOdometer, lat/lng/accuracy, "photo"
  tripValidator.validateCompleteTrip,
  validate,
  tripController.driverCompleteTrip
);

// Availability routes
router.get(
  '/available-vehicles',
  requireAnyPermission('trips.create', 'trips.assign'),
  tripController.getAvailableVehicles
);

router.get(
  '/available-drivers',
  requireAnyPermission('trips.create', 'trips.assign'),
  tripController.getAvailableDrivers
);

router.get(
  '/availability-check',
  requireAnyPermission('trips.create', 'trips.assign'),
  tripController.checkAvailability
);

// Dashboard & Schedule routes
router.get(
  '/dashboard/stats',
  requireAnyPermission('trips.view', 'trips.viewAll'),
  tripController.getTripStats
);

router.get(
  '/dashboard/schedule',
  requireAnyPermission('trips.view', 'trips.viewAll'),
  tripController.getTripSchedule
);

// Main Trip routes
router.get(
  '/',
  requireAnyPermission('trips.view', 'trips.viewAll'),
  tripController.listTrips
);

router.post(
  '/',
  auditTrail('trip.create', 'trip'),
  requirePermission('trips.create'),
  tripValidator.validateCreateTrip,
  validate,
  tripController.createTrip
);

router.get(
  '/:id',
  requireAnyPermission('trips.view', 'trips.viewAll', 'trips.viewOwn'),
  tripController.getTripById
);

router.get(
  '/:id/history',
  requireAnyPermission('trips.view', 'trips.viewAll', 'trips.viewOwn'),
  tripController.getTripAuditHistory
);

router.get(
  '/:id/odometer-photo/:which',
  requireAnyPermission('trips.view', 'trips.viewAll', 'trips.viewOwn'),
  tripController.getOdometerPhoto
);

// Trip expenses live in the Expense module (receipts, accountant review).
router.post('/:id/expenses', requirePermission('expenses.submit'), uploadReceipt, async (req, res) => {
  const e = await submitExpense(req.user, { ...req.body, category: req.body.category || req.body.expenseType, trip: req.params.id }, req.uploadedFiles);
  res.status(201).json({ success: true, message: 'Expense submitted for review', data: forViewer(req.user, e) });
});

router.put(
  '/:id',
  auditTrail('trip.update', 'trip'),
  requirePermission('trips.edit'),
  tripValidator.validateUpdateTrip,
  validate,
  tripController.updateTrip
);

router.delete(
  '/:id',
  auditTrail('trip.delete', 'trip'),
  requirePermission('trips.delete'),
  tripController.deleteTrip
);

// Assignment & Approval routes
router.patch(
  '/:id/assign',
  auditTrail('trip.assign', 'trip'),
  requirePermission('trips.assign'),
  tripValidator.validateAssignTrip,
  validate,
  tripController.assignTrip
);

router.patch(
  '/:id/reassign',
  auditTrail('trip.reassign', 'trip'),
  requirePermission('trips.assign'),
  tripValidator.validateAssignTrip,
  validate,
  tripController.assignTrip
);

router.patch(
  '/:id/approve',
  auditTrail('trip.approve', 'trip'),
  requirePermission('trips.approve'),
  tripController.approveTrip
);

router.patch(
  '/:id/reject',
  auditTrail('trip.reject', 'trip'),
  requirePermission('trips.reject'),
  tripValidator.validateRejectTrip,
  validate,
  tripController.rejectTrip
);

router.patch(
  '/:id/cancel',
  auditTrail('trip.cancel', 'trip'),
  requirePermission('trips.cancel'),
  tripValidator.validateCancelTrip,
  validate,
  tripController.cancelTrip
);

// Driver journey updates and manager review
router.patch('/:id/events', requirePermission('trips.start'), auditTrail('trip.journey_update', 'trip'), tripController.addTripEvent);
router.patch('/:id/review', requirePermission('trips.approve'), auditTrail('trip.review', 'trip'), tripController.reviewTrip);

export default router;
