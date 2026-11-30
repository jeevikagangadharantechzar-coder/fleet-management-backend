// Removes every granted permission from all roles except Super Admin, so a
// Super Admin can choose each role's access from Role Management.
//   npm run rbac:clear            (asks nothing – run it only when you mean it)
import '../config/env.js';
import { connectDB, disconnectDB } from '../config/db.js';
import Role from '../models/Role.js';
import { ROLES } from '../utils/constants.js';

await connectDB();
try {
  const before = await Role.find({ key: { $ne: ROLES.SUPER_ADMIN } }).select('key permissions').lean();
  const res = await Role.updateMany({ key: { $ne: ROLES.SUPER_ADMIN } }, { $set: { permissions: [] } });
  for (const r of before) console.log(`  ${r.key.padEnd(20)} ${r.permissions.length} → 0`);
  console.log(`\nCleared permissions on ${res.modifiedCount} role(s). Super Admin keeps full access.`);
  console.log('Restart the API (or edit any role) so the change is picked up.');
} finally {
  await disconnectDB();
}
