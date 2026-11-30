import mongoose from 'mongoose';

const roleSchema = new mongoose.Schema(
  {
    // Stable identifier stored on users (User.role). Never changes after creation.
    key: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[a-z][a-z0-9_]{1,49}$/, 'Invalid role key'],
    },
    name: { type: String, required: [true, 'Role name is required'], trim: true, minlength: 2, maxlength: 50 },
    description: { type: String, trim: true, maxlength: 200, default: '' },
    // Permission keys from the catalog (config/permissions.js)
    permissions: { type: [String], default: [] },
    isSystem: { type: Boolean, default: false },
    // Inactive roles grant nothing: their users are signed out and cannot log in.
    isActive: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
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

roleSchema.index({ name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

const Role = mongoose.model('Role', roleSchema);
export default Role;
