import mongoose from 'mongoose';

/*
 * Company settings – ONE document for the whole (single-company) system.
 * Every option list and business threshold used by forms and validations is
 * stored here and edited in Settings by an authorised admin. The values in
 * `default` are only the starting point created on first run.
 */
const vehicleTypeSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 40 },
    // Licence class a driver must hold to drive this type (optional)
    licenceClass: { type: String, trim: true, uppercase: true, maxlength: 20, default: '' },
  },
  { _id: false },
);

// Fraud-check defaults. Exported so older settings documents (saved before these
// existed) still get every value – see settings.service.js.
export const FRAUD_DEFAULTS = Object.freeze({
  fuelPricePerLitre: 0, // today's fuel price; 0 = price check off
  fuelPriceTolerancePct: 10, // litres x price may differ from the amount by this much
  fuelEfficiencyTolerancePct: 30, // fuel claimed may exceed the normal need by this much
  offRouteKm: 15, // an expense this far off the recorded route is flagged
  requireOdometerPhoto: true, // start / complete need a photo of the odometer
  requireLocation: false, // start / complete / expenses are refused without phone GPS
});

// 1 unit of `currency` = `rate` units of the company currency (e.g. AED 1 = INR 25.37)
const exchangeRateSchema = new mongoose.Schema(
  {
    currency: { type: String, required: true, trim: true, uppercase: true, maxlength: 3 },
    rate: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const settingsSchema = new mongoose.Schema(
  {
    _id: { type: String, default: 'company' },
    company: {
      name: { type: String, trim: true, maxlength: 120, default: 'FleetPro' },
      email: { type: String, trim: true, lowercase: true, maxlength: 120, default: '' },
      phone: { type: String, trim: true, maxlength: 30, default: '' },
      address: { type: String, trim: true, maxlength: 300, default: '' },
      currency: { type: String, trim: true, uppercase: true, maxlength: 3, default: 'INR' },
    },
    vehicleTypes: {
      type: [vehicleTypeSchema],
      default: [
        { name: 'Car', licenceClass: 'LMV' },
        { name: 'Van', licenceClass: 'LMV' },
        { name: 'Pickup', licenceClass: 'LMV' },
        { name: 'Truck', licenceClass: 'HMV' },
        { name: 'Bus', licenceClass: 'HMV' },
      ],
    },
    licenceClasses: { type: [String], default: ['LMV', 'HMV', 'MCWG', 'TRANS'] },
    vehicleDocumentTypes: { type: [String], default: ['Registration (RC)', 'Insurance', 'Pollution (PUC)', 'Fitness', 'Permit'] },
    expenseCategories: { type: [String], default: ['Fuel', 'Toll', 'Parking', 'Food', 'Repairs', 'Other'] },
    maintenanceTypes: { type: [String], default: ['Scheduled service', 'Repair', 'Breakdown', 'Inspection', 'Tyres', 'Accident'] },
    trips: {
      // When true, every new trip goes to a manager for approval first
      requireApproval: { type: Boolean, default: false },
    },
    expenses: {
      // A receipt must be attached before an expense can be approved
      receiptRequired: { type: Boolean, default: true },
      // Expenses above this amount need the "approve high-value expenses" permission
      highValueThreshold: { type: Number, min: 0, default: 5000 },
      // Max file size for receipts (MB)
      maxReceiptMb: { type: Number, min: 1, max: 20, default: 5 },
    },
    // Currencies expenses may be recorded in (besides the company currency), with their rate.
    // Cleared when the company currency changes, because every rate is relative to it.
    exchangeRates: { type: [exchangeRateSchema], default: [] },
    exchangeRatesUpdatedAt: Date,
    fraudChecks: {
      fuelPricePerLitre: { type: Number, min: 0, default: FRAUD_DEFAULTS.fuelPricePerLitre },
      fuelPriceTolerancePct: { type: Number, min: 0, max: 100, default: FRAUD_DEFAULTS.fuelPriceTolerancePct },
      fuelEfficiencyTolerancePct: { type: Number, min: 0, max: 300, default: FRAUD_DEFAULTS.fuelEfficiencyTolerancePct },
      offRouteKm: { type: Number, min: 1, max: 500, default: FRAUD_DEFAULTS.offRouteKm },
      requireOdometerPhoto: { type: Boolean, default: FRAUD_DEFAULTS.requireOdometerPhoto },
      requireLocation: { type: Boolean, default: FRAUD_DEFAULTS.requireLocation },
    },
    maintenance: {
      // Default distance between services (km) for the next-service calculation
      serviceIntervalKm: { type: Number, min: 100, default: 10000 },
      // Flag "service due" this many km before the next service
      serviceDueWarningKm: { type: Number, min: 0, default: 500 },
    },
    // Days before expiry at which licences / documents are flagged
    alertWindows: { type: [Number], default: [30, 15, 7] },
    // Keys of built-in roles an admin deleted, so server start does not recreate them.
    // Creating a role with the same name brings it back. Managed by Role Management only.
    removedSystemRoles: { type: [String], default: [] },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, versionKey: false },
);

const Settings = mongoose.model('Settings', settingsSchema);
export default Settings;
