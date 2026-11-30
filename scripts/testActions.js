import '../config/env.js';
import { loginAs, call, ADMIN } from './lib/testClient.js';

async function testActions() {
  try {
    const admin = await loginAs(ADMIN.email, ADMIN.password);
    console.log('Admin logged in successfully');

    const tripsRes = await call('GET', '/trips', { token: admin.token });
    console.log('GET /trips status:', tripsRes.status, 'total trips:', tripsRes.json?.trips?.length);

    const trip = tripsRes.json?.trips?.[0];
    if (!trip) {
      console.log('No trips exist to test');
      return;
    }
    console.log('Selected trip for testing:', trip._id, trip.tripNumber, 'Current status:', trip.status);

    const start = trip.scheduledStartTime || trip.startTime;
    const end = trip.expectedEndTime || trip.endTime;

    const vRes = await call('GET', `/trips/available-vehicles?startTime=${start}&endTime=${end}&excludeTripId=${trip._id}`, { token: admin.token });
    console.log('Available vehicles API status:', vRes.status, 'Vehicles:', vRes.json?.vehicles?.length);

    const dRes = await call('GET', `/trips/available-drivers?startTime=${start}&endTime=${end}&excludeTripId=${trip._id}`, { token: admin.token });
    console.log('Available drivers API status:', dRes.status, 'Drivers:', dRes.json?.drivers?.length);

    const veh = vRes.json?.vehicles?.[0];
    const drv = dRes.json?.drivers?.[0];

    if (veh && drv) {
      console.log('Attempting assign with vehicle:', veh.registrationNumber, 'driver:', drv.fullName);
      const assignRes = await call('PATCH', `/trips/${trip._id}/assign`, {
        token: admin.token,
        body: { vehicle: veh._id, driver: drv._id },
      });
      console.log('Assign API status:', assignRes.status, assignRes.json);
    }

    console.log('Attempting cancel on trip:', trip._id);
    const cancelRes = await call('PATCH', `/trips/${trip._id}/cancel`, {
      token: admin.token,
      body: { reason: 'Test cancellation check' },
    });
    console.log('Cancel API status:', cancelRes.status, cancelRes.json);

  } catch (err) {
    console.error('Test error:', err);
  }
}

testActions();

