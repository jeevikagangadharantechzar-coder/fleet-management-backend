// Explains why a login fails, using the same database the server uses (.env).
// Usage: node scripts/checkLogin.js <email> <password> [--reset]
//   --reset  sets that user's password to <password> (hashed properly) if it does not match.
import '../config/env.js';
import mongoose from 'mongoose';
import { connectDB, disconnectDB } from '../config/db.js';
import User from '../models/User.js';

const [email, password] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const reset = process.argv.includes('--reset');

if (!email || !password) {
  console.log('Usage: node scripts/checkLogin.js <email> <password> [--reset]');
  process.exit(1);
}

async function run() {
  await connectDB();
  console.log(`Database in use: "${mongoose.connection.name}"`);

  const normalized = email.trim().toLowerCase();
  const user = await User.findOne({ email: normalized }).select('+password');
  if (!user) {
    const total = await User.countDocuments();
    const similar = await User.find({ email: new RegExp(normalized.split('@')[0], 'i') }).select('email').lean();
    console.log(`User NOT found for "${normalized}" in this database (${total} users total).`);
    if (similar.length) console.log('Similar emails:', similar.map((u) => JSON.stringify(u.email)).join(', '));
    console.log('-> The server is likely connected to a different database than the one you checked.');
    return;
  }

  const hash = user.password || '';
  const looksHashed = /^\$2[aby]\$\d{2}\$/.test(hash);
  console.log(`User found: ${user.email} | role=${user.role} | isActive=${user.isActive}`);
  console.log(`Stored password is ${looksHashed ? 'a bcrypt hash' : 'NOT a bcrypt hash (plain text / wrong format)'}`);

  const ok = looksHashed && (await user.comparePassword(password));
  console.log(`Password matches: ${ok}`);

  if (!ok && reset) {
    user.password = password; // pre-save hook hashes it
    await user.save({ validateModifiedOnly: true });
    console.log('Password reset done. Try logging in again.');
  } else if (!ok) {
    console.log('-> Run again with --reset to set this password.');
  }
}

run()
  .catch((err) => console.error(err))
  .finally(() => disconnectDB());
