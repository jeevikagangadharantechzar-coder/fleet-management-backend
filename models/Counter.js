import mongoose from 'mongoose';

// Atomic sequence counters for human-readable IDs (EX-000001, WO-000001…).
const counterSchema = new mongoose.Schema({ _id: { type: String, required: true }, seq: { type: Number, default: 0 } }, { versionKey: false });
const Counter = mongoose.models.Counter || mongoose.model('Counter', counterSchema);

/** nextCode('EX') -> "EX-000001". One atomic $inc per call, safe under concurrency. */
export async function nextCode(prefix, width = 6) {
  const c = await Counter.findByIdAndUpdate(prefix, { $inc: { seq: 1 } }, { returnDocument: 'after', upsert: true });
  return `${prefix}-${String(c.seq).padStart(width, '0')}`;
}

export default Counter;
