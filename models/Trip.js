import mongoose from 'mongoose';
import { TRIP_STATUS } from '../utils/constants.js';
import { attachmentSchema, geoPointSchema, publicAttachment } from './attachment.js';

export const TRIP_APPROVAL_STATUS = Object.freeze({
  PENDING: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  NOT_REQUIRED: 'Not Required',
});

const stopSchema = new mongoose.Schema(
  {
    location: { type: String, required: true, trim: true },
    stopOrder: { type: Number, default: 1 },
    estimatedArrival: { type: Date },
    notes: { type: String, trim: true },
  },
  { _id: false }
);

const expenseSchema = new mongoose.Schema(
  {
    expenseType: {
      type: String,
      required: [true, 'Expense type is required'],
      enum: ['Fuel', 'Toll', 'Parking', 'Maintenance', 'Food', 'Other'],
      default: 'Fuel',
    },
    amount: {
      type: Number,
      required: [true, 'Expense amount is required'],
      min: [0.01, 'Expense amount must be positive'],
    },
    date: {
      type: Date,
      default: Date.now,
    },
    description: {
      type: String,
      trim: true,
    },
    submittedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: true }
);

const auditEntrySchema = new mongoose.Schema(
  {
    action: { type: String, required: true },
    performedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    timestamp: { type: Date, default: Date.now },
    details: { type: String },
    reason: { type: String },
    previousState: { type: mongoose.Schema.Types.Mixed },
    newState: { type: mongoose.Schema.Types.Mixed },
  },
  { _id: false }
);

const tripSchema = new mongoose.Schema(
  {
    tripNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    tripTitle: {
      type: String,
      required: [true, 'Trip title is required'],
      trim: true,
    },
    customerName: {
      type: String,
      required: [true, 'Customer name is required'],
      trim: true,
    },
    customerPhone: {
      type: String,
      required: [true, 'Customer phone number is required'],
      trim: true,
    },
    pickupLocation: {
      type: String,
      required: [true, 'Pickup location is required'],
      trim: true,
    },
    destination: {
      type: String,
      required: [true, 'Destination is required'],
      trim: true,
    },
    stops: [stopSchema],
    tripDate: {
      type: Date,
      required: [true, 'Trip date is required'],
    },
    scheduledStartTime: {
      type: Date,
      required: [true, 'Scheduled start time is required'],
    },
    expectedEndTime: {
      type: Date,
      required: [true, 'Expected end time is required'],
    },
    actualStartTime: {
      type: Date,
    },
    actualEndTime: {
      type: Date,
    },
    vehicle: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Vehicle',
      index: true,
    },
    driver: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Driver',
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    assignedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    tripType: {
      type: String,
      enum: ['Passenger', 'Cargo', 'Official', 'Maintenance', 'Emergency', 'Other'],
      default: 'Passenger',
    },
    purpose: {
      type: String,
      required: [true, 'Trip purpose is required'],
      trim: true,
    },
    passengerCount: {
      type: Number,
      default: 1,
      min: [0, 'Passenger count cannot be negative'],
    },
    cargoDescription: {
      type: String,
      trim: true,
    },
    startingOdometer: {
      type: Number,
      min: [0, 'Starting odometer cannot be negative'],
    },
    endingOdometer: {
      type: Number,
      min: [0, 'Ending odometer cannot be negative'],
    },
    // Phone GPS when the driver started / completed the trip
    startGeo: geoPointSchema,
    endGeo: geoPointSchema,
    // Photo of the odometer at start / end (served via GET /api/trips/:id/odometer-photo/:which)
    startOdometerPhoto: attachmentSchema,
    endOdometerPhoto: attachmentSchema,
    totalDistance: {
      type: Number,
      min: [0, 'Total distance cannot be negative'],
      default: 0,
    },
    tripNotes: {
      type: String,
      trim: true,
    },
    rejectionReason: {
      type: String,
      trim: true,
    },
    cancellationReason: {
      type: String,
      trim: true,
    },
    expenses: [expenseSchema],
    // Driver journey updates (driver-submitted location / notes, no continuous GPS)
    events: [
      {
        eventType: { type: String, enum: ['note', 'location', 'delay', 'fuel', 'issue'], default: 'note' },
        message: { type: String, trim: true, maxlength: 500 },
        location: { type: String, trim: true, maxlength: 200 },
        fuelLitres: { type: Number, min: 0 },
        geo: geoPointSchema, // phone GPS when the update was sent
        at: { type: Date, default: Date.now },
        by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      },
    ],
    // Manager review after the driver completes the trip
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
    reviewNotes: { type: String, trim: true, maxlength: 1000 },
    status: {
      type: String,
      enum: Object.values(TRIP_STATUS),
      default: TRIP_STATUS.REQUESTED,
      index: true,
    },
    approvalStatus: {
      type: String,
      enum: Object.values(TRIP_APPROVAL_STATUS),
      default: TRIP_APPROVAL_STATUS.NOT_REQUIRED,
      index: true,
    },
    acceptedAt: {
      type: Date,
    },
    completedAt: {
      type: Date,
    },
    // Audit histories
    assignmentHistory: [auditEntrySchema],
    approvalHistory: [auditEntrySchema],
    statusHistory: [auditEntrySchema],
  },
  {
    timestamps: true,
    toJSON: {
      // Stored file names stay on the server
      transform: (_d, r) => {
        for (const k of ['startOdometerPhoto', 'endOdometerPhoto']) if (r[k]) r[k] = publicAttachment(r[k]);
        return r;
      },
    },
  }
);

tripSchema.index({ tripDate: 1, scheduledStartTime: 1, expectedEndTime: 1 });
tripSchema.index({ vehicle: 1, scheduledStartTime: 1, expectedEndTime: 1 });
tripSchema.index({ driver: 1, scheduledStartTime: 1, expectedEndTime: 1 });

const Trip = mongoose.model('Trip', tripSchema);

export default Trip;
