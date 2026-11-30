// Creates the first Super Admin (from .env). With --demo, also creates one
// user for each role so every role can be tested.
// Usage: npm run seed   |   npm run seed:demo
import '../config/env.js';
import { connectDB, disconnectDB } from '../config/db.js';
import User from '../models/User.js';
import { ROLES } from '../utils/constants.js';
import Role from '../models/Role.js';
import { bootstrapRbac } from '../services/role.service.js';
import { seedDemoFleet } from './seedDemoFleet.js';
import { DEMO_EXTRA_USERS } from './data/demoFleet.js';

const DEMO_USERS = [
  { name: 'Company Admin', email: 'admin@fleet.local', role: ROLES.COMPANY_ADMIN },
  { name: 'Fleet Manager', email: 'manager@fleet.local', role: ROLES.FLEET_MANAGER },
  { name: 'Dispatcher', email: 'dispatcher@fleet.local', role: ROLES.DISPATCHER },
  { name: 'Driver User', email: 'driver@fleet.local', role: ROLES.DRIVER },
  { name: 'Accountant', email: 'accountant@fleet.local', role: ROLES.ACCOUNTANT },
  { name: 'Maintenance Staff', email: 'maintenance@fleet.local', role: ROLES.MAINTENANCE_STAFF },
];

async function upsertUser({ name, email, role, password, phone }, createdBy) {
  const existing = await User.findOne({ email });
  if (existing) {
    console.log(`  exists   ${email} (${existing.role})`);
    return existing;
  }
  const user = await User.create({ name, email, role, password, phone, createdBy });
  console.log(`  created  ${email} (${role})`);
  return user;
}

async function seed() {
  await connectDB();
  // Permission catalog + built-in roles (also synced automatically on server start)
  await bootstrapRbac();
  console.log('  roles and permissions synced');

  const admin = await upsertUser({
    name: process.env.SEED_ADMIN_NAME || 'Super Admin',
    email: (process.env.SEED_ADMIN_EMAIL || 'superadmin@fleet.local').toLowerCase(),
    password: process.env.SEED_ADMIN_PASSWORD || 'Admin@12345',
    role: ROLES.SUPER_ADMIN,
  });

  if (process.argv.includes('--demo')) {
    const password = process.env.SEED_DEMO_PASSWORD || 'Demo@12345';
    for (const demo of [...DEMO_USERS, ...DEMO_EXTRA_USERS]) {
      if (!(await Role.exists({ key: demo.role }))) {
        console.log(`  skipped  ${demo.email} (role ${demo.role} was deleted)`);
        continue;
      }
      await upsertUser({ ...demo, password }, admin._id);
    }
    // Sample vehicles, drivers, trips, expenses and a work order (no permissions are granted)
    await seedDemoFleet(admin);
  }

  await disconnectDB();
  console.log('Seeding finished.');
}

seed().catch(async (err) => {
  console.error(err);
  await disconnectDB();
  process.exit(1);
});
