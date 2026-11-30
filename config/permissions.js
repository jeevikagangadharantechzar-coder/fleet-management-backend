import { ROLES } from '../utils/constants.js';

/*
 * Permission catalog – the single source of truth for every permission key.
 *
 * Each module registers its permissions here. On server start the catalog is
 * synced into the `permissions` collection (see services/role.service.js):
 * new keys are added, removed keys are deleted and pulled from every role.
 */
/*
 * NO DEFAULT GRANTS. Every role except Super Admin starts with no permissions;
 * a Super Admin (or anyone they allow to edit roles) chooses each role's
 * permissions in Role Management. The catalog only DEFINES what can be
 * granted - it never decides who gets it.
 */
export const PERMISSION_MODULES = [
  {
    module: 'dashboard',
    label: 'Dashboards',
    permissions: [
      { action: 'overview', label: 'Fleet overview dashboard', description: 'Company-wide fleet, trip, expense and maintenance statistics.' },
      { action: 'admin', label: 'Administration dashboard', description: 'Users, roles, trip totals and recent system activity.' },
      { action: 'dispatch', label: 'Dispatch dashboard', description: 'Trips today, unassigned and assigned trips, available vehicles and drivers.' },
      { action: 'driver', label: 'Driver dashboard', description: 'The driver\'s own pending, active and completed trips.' },
      { action: 'finance', label: 'Finance dashboard', description: 'Expense review queue, approvals, payments and monthly totals.' },
      { action: 'maintenance', label: 'Maintenance dashboard', description: 'Open work orders, vehicles in service and service-due vehicles.' },
    ],
  },
  {
    module: 'users',
    label: 'User management',
    permissions: [
      { action: 'view', label: 'View users', description: 'List and open user accounts.' },
      { action: 'create', label: 'Create users', description: 'Add new user accounts.' },
      { action: 'edit', label: 'Edit users', description: 'Change user details and roles.' },
      { action: 'status', label: 'Activate / deactivate', description: 'Enable or disable user accounts.' },
      { action: 'resetPassword', label: 'Reset passwords', description: 'Set a new password for another user.' },
      { action: 'delete', label: 'Delete users', description: 'Permanently remove user accounts that have no trip, expense or maintenance history.' },
    ],
  },
  {
    module: 'roles',
    label: 'Roles & permissions',
    permissions: [
      { action: 'view', label: 'View roles', description: 'See roles and the permissions they grant.' },
      { action: 'create', label: 'Create roles', description: 'Add custom roles.' },
      { action: 'edit', label: 'Edit roles & grant permissions', description: 'Change a role\'s details and choose its permissions.' },
      { action: 'status', label: 'Activate / deactivate roles', description: 'Turn a role off (its users are signed out and blocked) or back on.' },
      { action: 'delete', label: 'Delete roles', description: 'Remove roles that have no users (built-in roles too, except Super Admin).' },
    ],
  },
  {
    module: 'vehicles',
    label: 'Vehicles',
    permissions: [
      { action: 'view', label: 'View vehicles', description: 'List and open vehicle records.' },
      { action: 'create', label: 'Register vehicles', description: 'Add new vehicles to the fleet.' },
      { action: 'edit', label: 'Edit vehicles', description: 'Update vehicle details and documents.' },
      { action: 'delete', label: 'Delete vehicles', description: 'Remove vehicles that have no trip history.' },
    ],
  },
  {
    module: 'drivers',
    label: 'Drivers',
    permissions: [
      { action: 'view', label: 'View drivers', description: 'List and open driver records.' },
      { action: 'create', label: 'Register drivers', description: 'Add drivers and link them to user accounts.' },
      { action: 'edit', label: 'Edit drivers', description: 'Update driver and licence details.' },
      { action: 'delete', label: 'Delete drivers', description: 'Remove drivers that have no trip history.' },
    ],
  },
  {
    module: 'trips',
    label: 'Trip management',
    permissions: [
      { action: 'view', label: 'View trips', description: 'Browse and view trips.' },
      { action: 'viewAll', label: 'View all trips', description: 'See company-wide trips.' },
      { action: 'viewOwn', label: 'View assigned trips', description: 'View trips assigned to own account.' },
      { action: 'create', label: 'Create trips', description: 'Create and submit new trip requests.' },
      { action: 'edit', label: 'Edit trips', description: 'Update trip details.' },
      { action: 'delete', label: 'Delete trips', description: 'Delete draft or unstarted trips.' },
      { action: 'assign', label: 'Assign vehicle & driver', description: 'Assign or reassign vehicles and drivers.' },
      { action: 'approve', label: 'Approve trips', description: 'Approve pending trip requests.' },
      { action: 'reject', label: 'Reject trips', description: 'Reject trip requests with reason.' },
      { action: 'cancel', label: 'Cancel trips', description: 'Cancel existing trips.' },
      { action: 'accept', label: 'Accept trip (Driver)', description: 'Accept assigned trips.' },
      { action: 'start', label: 'Start trip (Driver)', description: 'Start an accepted trip and log starting odometer.' },
      { action: 'pause', label: 'Pause trip (Driver)', description: 'Pause an in-progress trip.' },
      { action: 'complete', label: 'Complete trip (Driver)', description: 'Complete trip and record ending odometer.' },
    ],
  },
  {
    module: 'expenses',
    label: 'Fuel & expenses',
    permissions: [
      { action: 'submit', label: 'Submit own expenses', description: 'Add expenses with receipts to own trips and fix returned ones.' },
      { action: 'view', label: 'View all expenses', description: 'See every expense and the review queue.' },
      { action: 'review', label: 'Review expenses', description: 'Approve, return for correction or reject expenses.' },
      { action: 'approveHigh', label: 'Approve high-value expenses', description: 'Approve expenses above the high-value threshold in Settings.' },
      { action: 'pay', label: 'Record payment & reconcile', description: 'Mark approved expenses as paid and reconciled.' },
    ],
  },
  {
    module: 'maintenance',
    label: 'Maintenance',
    permissions: [
      { action: 'view', label: 'View work orders', description: 'See all work orders and service history.' },
      { action: 'request', label: 'Request maintenance', description: 'Raise scheduled work or report a vehicle issue.' },
      { action: 'work', label: 'Perform maintenance', description: 'Inspect, estimate, carry out and complete work orders; release vehicles.' },
      { action: 'cancel', label: 'Cancel work orders', description: 'Cancel open work orders with a reason.' },
    ],
  },
  {
    module: 'reports',
    label: 'Reports',
    permissions: [
      { action: 'view', label: 'View reports', description: 'Cost per trip, utilisation, operating cost, expenses, service history.' },
      { action: 'export', label: 'Export reports', description: 'Download reports as CSV.' },
    ],
  },
  {
    module: 'settings',
    label: 'Settings',
    permissions: [{ action: 'edit', label: 'Edit company settings', description: 'Company profile, option lists, approval thresholds and alert windows.' }],
  },
  {
    module: 'audit',
    label: 'Audit log',
    permissions: [{ action: 'view', label: 'View audit log', description: 'Read the immutable record of every important change.' }],
  },
];

// Flat list: [{ key: 'trips.create', module, moduleLabel, action, label, description, order }]
export const PERMISSIONS = PERMISSION_MODULES.flatMap((m, mi) =>
  m.permissions.map((p, pi) => ({
    key: `${m.module}.${p.action}`,
    module: m.module,
    moduleLabel: m.label,
    action: p.action,
    label: p.label,
    description: p.description,
    order: mi * 100 + pi,
  })),
);

export const PERMISSION_KEYS = PERMISSIONS.map((p) => p.key);

// Built-in roles. Keys never change (business rules reference them);
// names, descriptions and permissions (except Super Admin's) are editable.
export const SYSTEM_ROLES = [
  { key: ROLES.SUPER_ADMIN, name: 'Super Admin', description: 'Full, unrestricted access to the whole system.' },
  { key: ROLES.COMPANY_ADMIN, name: 'Company Admin', description: 'Manages company-wide operations, users and roles.' },
  { key: ROLES.FLEET_MANAGER, name: 'Fleet Manager', description: 'Oversees vehicles, drivers, approvals and assignments.' },
  { key: ROLES.DISPATCHER, name: 'Dispatcher', description: 'Creates trip requests and assigns vehicles and drivers.' },
  { key: ROLES.DRIVER, name: 'Driver', description: 'Works on their own assigned trips.' },
  { key: ROLES.ACCOUNTANT, name: 'Accountant', description: 'Reviews expenses and financial reports.' },
  { key: ROLES.MAINTENANCE_STAFF, name: 'Maintenance Staff', description: 'Handles servicing, repairs and work orders.' },
];

// Permission keys that were renamed. Roles holding an old key get the new one
// on the next start, so existing grants survive catalog changes.
export const RENAMED_PERMISSIONS = {
  'dashboard.view': 'dashboard.overview',
  'dashboard.viewActivity': 'dashboard.admin',
};
