import mongoose from 'mongoose';

// Synced from config/permissions.js on server start – not edited by users.
const permissionSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, trim: true }, // e.g. "users.create"
    module: { type: String, required: true, trim: true },
    moduleLabel: { type: String, required: true, trim: true },
    action: { type: String, required: true, trim: true },
    label: { type: String, required: true, trim: true },
    description: { type: String, trim: true },
    order: { type: Number, default: 0 },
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

permissionSchema.index({ module: 1, order: 1 });

const Permission = mongoose.model('Permission', permissionSchema);
export default Permission;
