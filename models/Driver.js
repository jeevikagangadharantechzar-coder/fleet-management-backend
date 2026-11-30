import mongoose from 'mongoose';
import { DRIVER_STATUS } from '../utils/constants.js';
import { attachmentSchema } from './attachment.js';

const driverSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Driver must be linked to a User account'],
      unique: true,
    },
    fullName: {
      type: String,
      required: [true, 'Driver full name is required'],
      trim: true,
    },
    phone: {
      type: String,
      required: [true, 'Phone number is required'],
      trim: true,
    },
    licenseNumber: {
      type: String,
      required: [true, 'Driving license number is required'],
      unique: true,
      trim: true,
      uppercase: true,
    },
    licenseExpiryDate: {
      type: Date,
      required: [true, 'License expiry date is required'],
    },
    licenseClass: {
      type: [String],
      default: ['LMV'], // Light Motor Vehicle, HMV (Heavy), MCWG (Motorcycle), etc.
    },
    status: {
      type: String,
      enum: Object.values(DRIVER_STATUS),
      default: DRIVER_STATUS.AVAILABLE,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    address: { type: String, trim: true, maxlength: 300 },
    emergencyContact: { type: String, trim: true, maxlength: 100 },
    notes: { type: String, trim: true, maxlength: 500 },
    // Uploaded files: licence scan, ID proof, photo …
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

driverSchema.index({ status: 1, isActive: 1 });
driverSchema.index({ licenseExpiryDate: 1 });

const Driver = mongoose.model('Driver', driverSchema);

export default Driver;
