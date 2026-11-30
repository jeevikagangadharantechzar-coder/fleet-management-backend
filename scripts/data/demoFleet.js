/*
 * DEMO DATA ONLY – sample records for trying the app (npm run seed:demo).
 * Nothing in the application reads this file; dashboards are computed from
 * whatever is in the database. Dates are relative to "now" so the sample stays
 * meaningful whenever it is loaded.
 */
const DAY = 24 * 3600 * 1000;
const H = 3600 * 1000;
export const at = (ms) => new Date(Date.now() + ms);

export const DEMO_EXTRA_USERS = [{ name: 'Second Driver', email: 'driver2@fleet.local', role: 'driver', phone: '9800000002' }];

// `type` must exist in Settings → Vehicle types (defaults include these).
export const DEMO_VEHICLES = [
  { registrationNumber: 'DEMO-VAN-01', name: 'Cargo Van', type: 'Van', capacity: 3, cargoCapacityKg: 1200, currentOdometer: 18250, nextServiceKm: 20000, docs: [['Insurance', 'INS-DEMO-01', 200], ['Pollution (PUC)', 'PUC-DEMO-01', 12]] },
  { registrationNumber: 'DEMO-CAR-02', name: 'Sedan', type: 'Car', capacity: 4, cargoCapacityKg: 300, currentOdometer: 9620, nextServiceKm: 10000, docs: [['Insurance', 'INS-DEMO-02', 140]] },
  { registrationNumber: 'DEMO-TRK-03', name: 'Medium Truck', type: 'Truck', capacity: 2, cargoCapacityKg: 7000, currentOdometer: 64100, nextServiceKm: 70000, docs: [['Insurance', 'INS-DEMO-03', 90], ['Fitness', 'FIT-DEMO-03', 25]] },
  { registrationNumber: 'DEMO-PCK-04', name: 'Pickup', type: 'Pickup', capacity: 2, cargoCapacityKg: 900, currentOdometer: 31050, nextServiceKm: 40000, docs: [] },
];

// Driver profiles for driver-role users (by email).
export const DEMO_DRIVERS = [
  { email: 'driver@fleet.local', phone: '9800000001', licenseNumber: 'DEMO-DL-0001', licenceDays: 400, licenseClass: ['LMV', 'HMV'] },
  { email: 'driver2@fleet.local', phone: '9800000002', licenseNumber: 'DEMO-DL-0002', licenceDays: 20, licenseClass: ['LMV'] },
];

// Trips in different states. vehicle/driver refer to the lists above.
export const DEMO_TRIPS = [
  { key: 'closed', title: 'Warehouse restock', customer: 'Demo Retail', from: 'Central Depot', to: 'North Warehouse', start: -3 * DAY, hours: 5, vehicle: 'DEMO-VAN-01', driver: 'driver@fleet.local', status: 'Closed', startOdo: 17980, endOdo: 18250 },
  { key: 'active', title: 'Client delivery', customer: 'Demo Foods', from: 'North Warehouse', to: 'City Market', start: -1 * H, hours: 4, vehicle: 'DEMO-TRK-03', driver: 'driver@fleet.local', status: 'In Progress', startOdo: 64100 },
  { key: 'assigned', title: 'Airport pickup', customer: 'Demo Travels', from: 'Head Office', to: 'Airport', start: 1 * DAY, hours: 3, vehicle: 'DEMO-CAR-02', driver: 'driver2@fleet.local', status: 'Assigned' },
  { key: 'requested', title: 'Equipment transfer', customer: 'Demo Builders', from: 'Yard', to: 'Site 7', start: 2 * DAY, hours: 6, status: 'Requested' },
];

// Expenses on the closed trip (one approved, one waiting for review).
export const DEMO_EXPENSES = [
  { trip: 'closed', category: 'Fuel', amount: 2850, status: 'Approved', description: 'Diesel refill' },
  { trip: 'closed', category: 'Toll', amount: 340, status: 'Pending', description: 'Highway toll' },
];

export const DEMO_WORK_ORDERS = [{ vehicle: 'DEMO-CAR-02', title: 'Scheduled 10,000 km service', maintenanceType: 'Scheduled service', requestType: 'Scheduled', priority: 'Medium', symptoms: 'Service due soon' }];

export const DEMO_MARK = 'DEMO-'; // every demo vehicle/licence starts with this – used by seed:reset
export { DAY, H };
