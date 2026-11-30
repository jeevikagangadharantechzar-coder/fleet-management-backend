import '../config/env.js';
import { connectDB, disconnectDB } from '../config/db.js';
import User from '../models/User.js';
import Vehicle from '../models/Vehicle.js';
import Driver from '../models/Driver.js';
import Trip from '../models/Trip.js';
import Notification from '../models/Notification.js';
import * as tripService from '../services/trip.service.js';
import * as availabilityService from '../services/availability.service.js';
import { VEHICLE_STATUS, DRIVER_STATUS, ROLES } from '../utils/constants.js';

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`  ✓ ${message}`);
    passed += 1;
  } else {
    console.error(`  ✗ ${message}`);
    failed += 1;
  }
}

async function runTests() {
  console.log('\n--- STARTING PHASE 3 COMPREHENSIVE AUTOMATED TESTS ---\n');
  await connectDB();

  // Clean test artifacts
  await Trip.deleteMany({ customerName: 'Test Automation Customer' });
  await Vehicle.deleteMany({ registrationNumber: { $in: ['TEST-VEH-01', 'TEST-VEH-02'] } });
  await Driver.deleteMany({ licenseNumber: { $in: ['DL-TEST-VALID-01', 'DL-TEST-EXPIRED-01'] } });

  const admin = await User.findOne({ role: ROLES.SUPER_ADMIN });
  const manager = await User.findOne({ role: ROLES.FLEET_MANAGER });
  const dispatcher = await User.findOne({ role: ROLES.DISPATCHER });
  const driverUser = await User.findOne({ email: 'driver@fleet.local' });

  // 1. Create Test Vehicles
  const validVehicle = await Vehicle.create({
    registrationNumber: 'TEST-VEH-01',
    name: 'Volvo FH16 Prime Mover',
    type: 'Truck',
    capacity: 2,
    currentOdometer: 12000,
    status: VEHICLE_STATUS.AVAILABLE,
    documents: [
      {
        documentType: 'Fitness Certificate',
        documentNumber: 'FC-999',
        expiryDate: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
        isValid: true,
      },
    ],
    createdBy: admin._id,
  });

  const maintenanceVehicle = await Vehicle.create({
    registrationNumber: 'TEST-VEH-02',
    name: 'Tata Ultra Delivery Van',
    type: 'Van',
    capacity: 3,
    status: VEHICLE_STATUS.UNDER_MAINTENANCE,
    createdBy: admin._id,
  });

  // 2. Create Test Drivers
  const validDriver = await Driver.create({
    user: driverUser._id,
    fullName: 'David Driver',
    phone: '+91 9876543210',
    licenseNumber: 'DL-TEST-VALID-01',
    licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
    status: DRIVER_STATUS.AVAILABLE,
    createdBy: admin._id,
  });

  const expiredDriverUser = await User.create({
    name: 'Expired Driver User',
    email: 'expired_driver@fleet.local',
    role: ROLES.DRIVER,
    password: 'Demo@12345',
  }).catch(() => User.findOne({ email: 'expired_driver@fleet.local' }));

  const expiredDriver = await Driver.create({
    user: expiredDriverUser._id,
    fullName: 'Expired Driver',
    phone: '+91 9876543211',
    licenseNumber: 'DL-TEST-EXPIRED-01',
    licenseExpiryDate: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000), // Expired 10 days ago
    status: DRIVER_STATUS.AVAILABLE,
    createdBy: admin._id,
  });

  // TEST 1: Dispatcher creates trip request
  const tripStartTime = new Date(Date.now() + 2 * 60 * 60 * 1000);
  const tripEndTime = new Date(Date.now() + 6 * 60 * 60 * 1000);

  const trip1 = await tripService.createTrip(dispatcher, {
    tripTitle: 'Intercity Cargo Transfer',
    customerName: 'Test Automation Customer',
    customerPhone: '+91 9988776655',
    pickupLocation: 'Distribution Center Hub A',
    destination: 'Regional Warehouse B',
    scheduledStartTime: tripStartTime,
    expectedEndTime: tripEndTime,
    vehicle: validVehicle._id,
    driver: validDriver._id,
    purpose: 'Deliver high-priority supply batch',
    passengerCount: 1,
    requiresApproval: true,
  });

  assert(trip1 && trip1.tripNumber.startsWith('TRP-'), 'Trip number auto-generated correctly');
  assert(trip1.status === 'Pending Approval', 'Approval requirement sets status to Pending Approval');
  assert(trip1.approvalStatus === 'Pending', 'Trip approval status is Pending');

  // TEST 2: Vehicle availability check detects overlapping slot
  try {
    await availabilityService.validateVehicleAvailability(validVehicle._id, tripStartTime, tripEndTime);
    assert(false, 'Expected conflicting vehicle assignment to throw error');
  } catch (err) {
    assert(err.statusCode === 409, 'Conflict detected (409) for overlapping vehicle assignment');
  }

  // TEST 3: Driver availability check detects overlapping slot
  try {
    await availabilityService.validateDriverAvailability(validDriver._id, tripStartTime, tripEndTime);
    assert(false, 'Expected conflicting driver assignment to throw error');
  } catch (err) {
    assert(err.statusCode === 409, 'Conflict detected (409) for overlapping driver assignment');
  }

  // TEST 4: Expired driving licence blocks assignment
  try {
    await availabilityService.validateDriverAvailability(
      expiredDriver._id,
      new Date(Date.now() + 24 * 60 * 60 * 1000),
      new Date(Date.now() + 30 * 60 * 60 * 1000)
    );
    assert(false, 'Expected expired license check to throw error');
  } catch (err) {
    assert(err.message.includes('expired'), 'Blocked assignment for expired driving licence');
  }

  // TEST 5: Vehicle under maintenance blocks assignment
  try {
    await availabilityService.validateVehicleAvailability(
      maintenanceVehicle._id,
      new Date(Date.now() + 24 * 60 * 60 * 1000),
      new Date(Date.now() + 30 * 60 * 60 * 1000)
    );
    assert(false, 'Expected under-maintenance check to throw error');
  } catch (err) {
    assert(err.message.includes('maintenance'), 'Blocked assignment for vehicle under maintenance');
  }

  // TEST 6: Manager approves trip
  const approvedTrip = await tripService.approveTrip(manager, trip1._id);
  assert(approvedTrip.approvalStatus === 'Approved', 'Manager approved trip successfully');
  assert(approvedTrip.status === 'Assigned', 'Trip status advanced to Assigned');

  // TEST 7: Notification delivered to driver
  const notif = await Notification.findOne({ recipient: driverUser._id, entityId: trip1._id });
  assert(notif && notif.type === 'trip_assigned', 'Driver received notification for trip assignment');

  // TEST 8: Driver views assigned trip and accepts
  const acceptedTrip = await tripService.driverAcceptTrip(driverUser, trip1._id);
  assert(acceptedTrip.status === 'Accepted', 'Driver accepted trip successfully');
  assert(acceptedTrip.acceptedAt !== null, 'Accepted timestamp recorded');

  // TEST 9: Driver starts trip with starting odometer
  const startedTrip = await tripService.driverStartTrip(driverUser, trip1._id, { startingOdometer: 12050 });
  assert(startedTrip.status === 'In Progress', 'Driver started trip');
  assert(startedTrip.startingOdometer === 12050, 'Starting odometer recorded');

  const runningVehicle = await Vehicle.findById(validVehicle._id);
  assert(runningVehicle.status === VEHICLE_STATUS.ON_TRIP, 'Vehicle status updated to on_trip');

  // TEST 10: Driver pauses trip
  const pausedTrip = await tripService.driverPauseTrip(driverUser, trip1._id);
  assert(pausedTrip.status === 'Paused', 'Trip status updated to Paused');

  // TEST 11: Driver resumes trip
  const resumedTrip = await tripService.driverResumeTrip(driverUser, trip1._id);
  assert(resumedTrip.status === 'In Progress', 'Trip status resumed to In Progress');

  // TEST 12: Invalid ending odometer rejected
  try {
    await tripService.driverCompleteTrip(driverUser, trip1._id, { endingOdometer: 11000 });
    assert(false, 'Expected odometer validation to reject lower ending odometer');
  } catch (err) {
    assert(err.message.includes('cannot be less than starting odometer'), 'Ending odometer < starting odometer rejected');
  }

  // TEST 13: Driver completes trip with valid ending odometer
  const completedTrip = await tripService.driverCompleteTrip(driverUser, trip1._id, { endingOdometer: 12280 });
  assert(completedTrip.status === 'Completed', 'Trip marked as Completed');
  assert(completedTrip.totalDistance === 230, 'Total distance calculated accurately (12280 - 12050 = 230 km)');

  const freedVehicle = await Vehicle.findById(validVehicle._id);
  assert(freedVehicle.status === VEHICLE_STATUS.AVAILABLE, 'Vehicle status reset to available after completion');
  assert(freedVehicle.currentOdometer === 12280, 'Vehicle current odometer updated to ending odometer');

  // TEST 14: Audit History
  assert(completedTrip.statusHistory.length >= 4, 'Audit history preserves status transitions');
  assert(completedTrip.approvalHistory.length >= 1, 'Audit history records manager approval');

  // Clean test documents
  await Trip.deleteMany({ customerName: 'Test Automation Customer' });
  await Vehicle.deleteMany({ registrationNumber: { $in: ['TEST-VEH-01', 'TEST-VEH-02'] } });
  await Driver.deleteMany({ licenseNumber: { $in: ['DL-TEST-VALID-01', 'DL-TEST-EXPIRED-01'] } });

  console.log(`\n--- TEST RUN RESULTS: ${passed} PASSED, ${failed} FAILED ---\n`);

  await disconnectDB();
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch(async (err) => {
  console.error('Test execution failed:', err);
  await disconnectDB();
  process.exit(1);
});
