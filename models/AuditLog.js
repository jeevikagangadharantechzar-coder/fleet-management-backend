import mongoose from 'mongoose';

/*
 * Immutable audit trail. Entries can only be created – every update/delete
 * query on this model is rejected, and no API route modifies them.
 */
const auditLogSchema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    actorName: { type: String, trim: true },
    actorRole: { type: String, trim: true },
    action: { type: String, required: true, trim: true, index: true }, // e.g. "trip.assign", "user.create", "auth.login"
    entityType: { type: String, trim: true, index: true },
    entityId: { type: mongoose.Schema.Types.ObjectId, index: true },
    entityLabel: { type: String, trim: true }, // human reference, e.g. trip number
    summary: { type: String, trim: true, maxlength: 500 },
    before: { type: mongoose.Schema.Types.Mixed },
    after: { type: mongoose.Schema.Types.Mixed },
    ip: { type: String, trim: true },
    userAgent: { type: String, trim: true, maxlength: 300 },
    at: { type: Date, default: Date.now, index: true },
  },
  { versionKey: false },
);

auditLogSchema.index({ at: -1 });

const immutable = function blockMutation() {
  throw new Error('Audit log entries are immutable.');
};
for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'deleteOne', 'deleteMany', 'findOneAndDelete', 'findOneAndReplace']) {
  auditLogSchema.pre(op, immutable);
}

const AuditLog = mongoose.model('AuditLog', auditLogSchema);
export default AuditLog;
