import { body, param, query } from 'express-validator';

export const validateCreateTrip = [
  body('tripTitle').trim().notEmpty().withMessage('Trip title is required'),
  body('customerName').trim().notEmpty().withMessage('Customer name is required'),
  body('customerPhone').trim().notEmpty().withMessage('Customer phone is required'),
  body('pickupLocation').trim().notEmpty().withMessage('Pickup location is required'),
  body('destination').trim().notEmpty().withMessage('Destination is required'),
  body('purpose').trim().notEmpty().withMessage('Trip purpose is required'),
  body('scheduledStartTime').isISO8601().withMessage('Valid scheduled start time is required'),
  body('expectedEndTime').isISO8601().withMessage('Valid expected end time is required'),
  body('passengerCount').optional().isInt({ min: 0 }).withMessage('Passenger count must be a non-negative integer'),
  body('vehicle').optional({ checkFalsy: true }).isMongoId().withMessage('Invalid vehicle ID'),
  body('driver').optional({ checkFalsy: true }).isMongoId().withMessage('Invalid driver ID'),
];

export const validateUpdateTrip = [
  param('id').isMongoId().withMessage('Invalid trip ID'),
  body('tripTitle').optional().trim().notEmpty().withMessage('Trip title cannot be empty'),
  body('customerName').optional().trim().notEmpty().withMessage('Customer name cannot be empty'),
  body('scheduledStartTime').optional().isISO8601().withMessage('Valid start time required'),
  body('expectedEndTime').optional().isISO8601().withMessage('Valid end time required'),
];

export const validateAssignTrip = [
  param('id').isMongoId().withMessage('Invalid trip ID'),
  body('vehicle').optional({ checkFalsy: true }).isMongoId().withMessage('Invalid vehicle ID'),
  body('driver').optional({ checkFalsy: true }).isMongoId().withMessage('Invalid driver ID'),
];

export const validateRejectTrip = [
  param('id').isMongoId().withMessage('Invalid trip ID'),
  body('reason').trim().notEmpty().withMessage('Rejection reason is required'),
];

export const validateCancelTrip = [
  param('id').isMongoId().withMessage('Invalid trip ID'),
  body('reason').trim().notEmpty().withMessage('Cancellation reason is required'),
];

export const validateStartTrip = [
  param('id').isMongoId().withMessage('Invalid trip ID'),
  body('startingOdometer').isNumeric().withMessage('Starting odometer reading is required'),
];

export const validateCompleteTrip = [
  param('id').isMongoId().withMessage('Invalid trip ID'),
  body('endingOdometer').isNumeric().withMessage('Ending odometer reading is required'),
];

export const validateAddExpense = [
  param('id').isMongoId().withMessage('Invalid trip ID'),
  body('expenseType').isIn(['Fuel', 'Toll', 'Parking', 'Maintenance', 'Food', 'Other']).withMessage('Valid expense type is required'),
  body('amount').isFloat({ min: 0.01 }).withMessage('Expense amount must be a positive number'),
  body('description').optional().trim(),
];
