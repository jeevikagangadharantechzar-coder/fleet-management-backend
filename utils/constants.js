// System role keys. In Phase 2 a Role collection is added with these
// same keys, so permissions can be configured per role from the UI.
export const ROLES = Object.freeze({
  SUPER_ADMIN: 'super_admin',
  COMPANY_ADMIN: 'company_admin',
  FLEET_MANAGER: 'fleet_manager',
  DISPATCHER: 'dispatcher',
  DRIVER: 'driver',
  ACCOUNTANT: 'accountant',
  MAINTENANCE_STAFF: 'maintenance_staff',
});

export const ROLE_VALUES = Object.values(ROLES);

export const ROLE_LABELS = Object.freeze({
  super_admin: 'Super Admin',
  company_admin: 'Company Admin',
  fleet_manager: 'Fleet Manager',
  dispatcher: 'Dispatcher',
  driver: 'Driver',
  accountant: 'Accountant',
  maintenance_staff: 'Maintenance Staff',
});

// ---------------------------------------------------------------------------
// Domain status keys. Defined now so the dashboard and every later module
// (Phase 3+) share one source of truth for status values.
// ---------------------------------------------------------------------------
export const VEHICLE_STATUS = Object.freeze({
  AVAILABLE: 'available',
  ASSIGNED: 'assigned',
  ON_TRIP: 'on_trip',
  UNDER_MAINTENANCE: 'under_maintenance',
  INACTIVE: 'inactive',
});

export const DRIVER_STATUS = Object.freeze({
  AVAILABLE: 'available',
  ON_TRIP: 'on_trip',
  ON_LEAVE: 'on_leave',
  INACTIVE: 'inactive',
});

// Trip status values exactly as stored on trip documents.
export const TRIP_STATUS = Object.freeze({
  REQUESTED: 'Requested',
  PENDING_APPROVAL: 'Pending Approval',
  ASSIGNED: 'Assigned',
  ACCEPTED: 'Accepted',
  IN_PROGRESS: 'In Progress',
  PAUSED: 'Paused',
  COMPLETED: 'Completed',
  AWAITING_REVIEW: 'Awaiting Review',
  APPROVED: 'Approved',
  CLOSED: 'Closed', // reviewed by a manager after completion
  CANCELLED: 'Cancelled',
  REJECTED: 'Rejected',
});

export const ACTIVE_TRIP_STATUSES = [
  TRIP_STATUS.ASSIGNED,
  TRIP_STATUS.ACCEPTED,
  TRIP_STATUS.IN_PROGRESS,
  TRIP_STATUS.PAUSED,
];

export const EXPENSE_STATUS = Object.freeze({
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  CORRECTION_REQUESTED: 'correction_requested',
});

export const MAINTENANCE_STATUS = Object.freeze({
  SCHEDULED: 'scheduled',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
});

// MongoDB collection names the Phase 3+ Mongoose models will use
// (Mongoose pluralises model names: Vehicle -> vehicles, Maintenance -> maintenances).
export const COLLECTIONS = Object.freeze({
  VEHICLES: 'vehicles',
  DRIVERS: 'drivers',
  TRIPS: 'trips',
  EXPENSES: 'expenses',
  MAINTENANCE: 'maintenances',
  DOCUMENTS: 'documents',
});

export const PAGINATION = Object.freeze({
  DEFAULT_LIMIT: 10,
  MAX_LIMIT: 100,
});
