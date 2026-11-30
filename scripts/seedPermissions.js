// OPTIONAL: grants the suggested permissions in scripts/data/suggestedPermissions.js
// to the built-in roles (adds to whatever is already granted; removes nothing).
//   npm run seed:permissions
import '../config/env.js';
import { connectDB, disconnectDB } from '../config/db.js';
import Role from '../models/Role.js';
import { PERMISSION_KEYS } from '../config/permissions.js';
import { SUGGESTED_PERMISSIONS } from './data/suggestedPermissions.js';

await connectDB();
try {
  for (const [key, perms] of Object.entries(SUGGESTED_PERMISSIONS)) {
    const valid = perms.filter((p) => PERMISSION_KEYS.includes(p));
    const r = await Role.updateOne({ key }, { $addToSet: { permissions: { $each: valid } } });
    console.log(`  ${key.padEnd(18)} ${r.matchedCount ? `${valid.length} suggested permissions granted` : 'role not found'}`);
  }
  console.log('\nDone. Restart the API (or save any role) so running servers pick up the change.');
} finally {
  await disconnectDB();
}
