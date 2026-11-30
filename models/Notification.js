import mongoose from 'mongoose';

/*
 * In-app notification (stored in MongoDB). `type` is a free event code
 * (e.g. "trip_assigned", "expense_approved") so new modules can add events
 * without schema changes – an unknown type can never block a notification.
 * `link` is the in-app page the notification opens.
 */
const notificationSchema = new mongoose.Schema(
  {
    recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    message: { type: String, required: true, trim: true, maxlength: 1000 },
    type: { type: String, trim: true, default: 'system_alert', maxlength: 60 },
    entityType: { type: String, trim: true, default: 'system', maxlength: 40 }, // trip, expense, work_order, vehicle, driver, user…
    entityId: { type: mongoose.Schema.Types.ObjectId },
    link: { type: String, trim: true, maxlength: 300 },
    isRead: { type: Boolean, default: false, index: true },
    readAt: { type: Date },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.__v;
        return ret;
      },
    },
  },
);

notificationSchema.index({ recipient: 1, isRead: 1, createdAt: -1 });

const Notification = mongoose.model('Notification', notificationSchema);
export default Notification;
