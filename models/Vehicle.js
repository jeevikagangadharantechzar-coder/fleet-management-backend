import mongoose from 'mongoose';
import { VEHICLE_STATUS } from '../utils/constants.js';
import { attachmentSchema } from './attachment.js';

const vehicleSchema = new mongoose.Schema(
  {
    registrationNumber: {
      type: String,
      required: [true, 'Vehicle registration number is required'],
      unique: true,
      trim: true,
      uppercase: true,
    },
    name: {
      type: String,
      required: [true, 'Vehicle model or name is required'],
      trim: true,
    },
    type: {
      type: String,
      required: [true, 'Vehicle type is required'],
      trim: true,
    },
    capacity: {
      type: Number,
      default: 4,
      min: [1, 'Capacity must be at least 1'],
    },
    cargoCapacityKg: {
      type: Number,
      default: 0,
      min: [0, 'Cargo capacity cannot be negative'],
    },
    currentOdometer: {
      type: Number,
      default: 0,
      min: [0, 'Odometer reading cannot be negative'],
    },
    // Normal mileage (km per litre). Used to flag fuel claims far above what the distance needs.
    fuelEfficiencyKmpl: {
      type: Number,
      min: [0, 'Mileage cannot be negative'],
      max: [100, 'Mileage looks wrong (over 100 km/L)'],
    },
    status: {
      type: String,
      enum: Object.values(VEHICLE_STATUS),
      default: VEHICLE_STATUS.AVAILABLE,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    // Licence class a driver needs for this vehicle (copied from the vehicle type in Settings)
    requiredLicenceClass: { type: String, trim: true, uppercase: true, default: '' },
    // Service history / next-service threshold (updated when a work order is completed)
    lastServiceDate: { type: Date },
    lastServiceKm: { type: Number, min: 0 },
    nextServiceKm: { type: Number, min: 0 },
    notes: { type: String, trim: true, maxlength: 500 },
    documents: [
      {
        documentType: { type: String, required: true },
        documentNumber: { type: String, required: true },
        expiryDate: { type: Date, required: true },
        isValid: { type: Boolean, default: true },
      },
    ],
    // Uploaded files: RC, insurance, permit scans, photos …
    attachments: [attachmentSchema],
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
  },
  {
    timestamps: true,
  }
);

vehicleSchema.index({ status: 1, isActive: 1 });

const Vehicle = mongoose.model('Vehicle', vehicleSchema);

export default Vehicle;
