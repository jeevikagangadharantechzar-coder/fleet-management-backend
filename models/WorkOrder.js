import mongoose from 'mongoose';

// Work order lifecycle:
//   Requested -> Inspecting -> In Progress -> Completed (vehicle released, ready)
//          \-------------\----------\-> Cancelled
export const WORK_ORDER_STATUS = Object.freeze({
  REQUESTED: 'Requested',
  INSPECTING: 'Inspecting',
  IN_PROGRESS: 'In Progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
});
// Work orders in these states keep the vehicle off the road
export const OFF_ROAD_STATUSES = [WORK_ORDER_STATUS.INSPECTING, WORK_ORDER_STATUS.IN_PROGRESS];
export const OPEN_STATUSES = [WORK_ORDER_STATUS.REQUESTED, WORK_ORDER_STATUS.INSPECTING, WORK_ORDER_STATUS.IN_PROGRESS];
export const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];

const lineSchema = {
  labour: new mongoose.Schema(
    {
      description: { type: String, required: true, trim: true, maxlength: 200 },
      hours: { type: Number, min: 0, default: 0 },
      rate: { type: Number, min: 0, default: 0 },
    },
    { _id: false },
  ),
  part: new mongoose.Schema(
    {
      name: { type: String, required: true, trim: true, maxlength: 120 },
      quantity: { type: Number, min: 0, default: 1 },
      unitCost: { type: Number, min: 0, default: 0 },
    },
    { _id: false },
  ),
};

const workOrderSchema = new mongoose.Schema(
  {
    woNumber: { type: String, required: true, unique: true, trim: true },
    vehicle: { type: mongoose.Schema.Types.ObjectId, ref: 'Vehicle', required: true, index: true },
    requestType: { type: String, enum: ['Scheduled', 'Reported issue'], default: 'Reported issue' },
    maintenanceType: { type: String, required: true, trim: true, maxlength: 60 }, // from Settings.maintenanceTypes
    priority: { type: String, enum: PRIORITIES, default: 'Medium' },
    title: { type: String, required: [true, 'Title is required'], trim: true, maxlength: 150 },
    symptoms: { type: String, trim: true, maxlength: 1000 },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    scheduledDate: Date,
    // Inspection
    odometer: { type: Number, min: 0 },
    diagnosis: { type: String, trim: true, maxlength: 1000 },
    // Work order (estimate)
    labour: [lineSchema.labour],
    parts: [lineSchema.part],
    estimate: { type: Number, min: 0, default: 0 }, // computed from labour + parts
    // Completion
    actualCost: { type: Number, min: 0 },
    serviceDetails: { type: String, trim: true, maxlength: 1000 },
    nextServiceKm: { type: Number, min: 0 },
    status: { type: String, enum: Object.values(WORK_ORDER_STATUS), default: WORK_ORDER_STATUS.REQUESTED, index: true },
    progress: [
      {
        note: { type: String, trim: true, maxlength: 500 },
        by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        at: { type: Date, default: Date.now },
      },
    ],
    startedAt: Date,
    completedAt: Date,
    completedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    cancelReason: { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: true, versionKey: false },
);

workOrderSchema.index({ status: 1, createdAt: -1 });

// Estimate always equals the sum of its labour + parts lines.
workOrderSchema.pre('save', function computeEstimate() {
  const labour = (this.labour || []).reduce((s, l) => s + (l.hours || 0) * (l.rate || 0), 0);
  const parts = (this.parts || []).reduce((s, p) => s + (p.quantity || 0) * (p.unitCost || 0), 0);
  this.estimate = Math.round((labour + parts) * 100) / 100;
});

const WorkOrder = mongoose.model('WorkOrder', workOrderSchema);
export default WorkOrder;
