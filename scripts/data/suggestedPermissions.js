/*
 * OPTIONAL starting point for role permissions – applied ONLY when you run
 * `npm run seed:permissions`. The app never applies it on its own; every
 * grant remains editable (or removable) in Role Management → Permissions.
 */
export const SUGGESTED_PERMISSIONS = {
  company_admin: [
    'dashboard.overview', 'dashboard.admin', 'users.view', 'users.create', 'users.edit', 'users.status', 'users.resetPassword', 'users.delete',
    'roles.view', 'roles.create', 'roles.edit', 'roles.status', 'roles.delete', 'vehicles.view', 'vehicles.create', 'vehicles.edit', 'vehicles.delete',
    'drivers.view', 'drivers.create', 'drivers.edit', 'drivers.delete', 'trips.view', 'trips.viewAll', 'expenses.view',
    'maintenance.view', 'reports.view', 'reports.export', 'settings.edit', 'audit.view',
  ],
  fleet_manager: [
    'dashboard.overview', 'dashboard.dispatch', 'vehicles.view', 'vehicles.edit', 'drivers.view', 'drivers.edit',
    'trips.view', 'trips.viewAll', 'trips.create', 'trips.edit', 'trips.assign', 'trips.approve', 'trips.reject', 'trips.cancel',
    'maintenance.view', 'maintenance.request', 'maintenance.cancel', 'expenses.view', 'reports.view', 'reports.export',
  ],
  dispatcher: ['dashboard.dispatch', 'vehicles.view', 'drivers.view', 'trips.view', 'trips.viewAll', 'trips.create', 'trips.edit', 'trips.assign', 'trips.cancel'],
  driver: ['dashboard.driver', 'trips.viewOwn', 'trips.accept', 'trips.start', 'trips.pause', 'trips.complete', 'expenses.submit', 'maintenance.request'],
  accountant: ['dashboard.finance', 'trips.view', 'expenses.view', 'expenses.review', 'expenses.approveHigh', 'expenses.pay', 'reports.view', 'reports.export'],
  maintenance_staff: ['dashboard.maintenance', 'vehicles.view', 'maintenance.view', 'maintenance.request', 'maintenance.work', 'maintenance.cancel'],
};
