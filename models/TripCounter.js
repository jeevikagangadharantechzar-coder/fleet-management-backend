import mongoose from 'mongoose';

const tripCounterSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  seq: { type: Number, default: 0 },
});

const TripCounter = mongoose.model('TripCounter', tripCounterSchema);

export async function getNextTripNumber() {
  const now = new Date();
  const yearMonth = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  const counterId = `TRP-${yearMonth}`;

  const counter = await TripCounter.findByIdAndUpdate(
    counterId,
    { $inc: { seq: 1 } },
    { returnDocument: 'after', upsert: true }
  );

  return `${counterId}-${String(counter.seq).padStart(4, '0')}`;
}

export default TripCounter;
