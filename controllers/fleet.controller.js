import * as vehicleService from '../services/vehicle.service.js';
import * as driverService from '../services/driver.service.js';
import { audit } from '../services/audit.service.js';

// ------------------------------------------------------------------ vehicles
export async function listVehicles(req, res) {
  const { items, meta } = await vehicleService.listVehicles(req.query);
  res.json({ success: true, data: items, meta });
}

export async function getVehicle(req, res) {
  res.json({ success: true, data: await vehicleService.getVehicle(req.params.id) });
}

export async function createVehicle(req, res) {
  const v = await vehicleService.createVehicle(req.user, req.body);
  await audit(req, { action: 'vehicle.create', entityType: 'vehicle', entityId: v._id, entityLabel: v.registrationNumber, summary: `Registered vehicle ${v.registrationNumber}`, after: v });
  res.status(201).json({ success: true, message: 'Vehicle registered', data: v });
}

export async function updateVehicle(req, res) {
  const { before, after } = await vehicleService.updateVehicle(req.user, req.params.id, req.body);
  await audit(req, { action: 'vehicle.update', entityType: 'vehicle', entityId: after._id, entityLabel: after.registrationNumber, summary: `Updated vehicle ${after.registrationNumber}`, before, after });
  res.json({ success: true, message: 'Vehicle updated', data: after });
}

export async function setVehicleStatus(req, res) {
  const v = await vehicleService.setVehicleActive(req.user, req.params.id, req.body.isActive);
  await audit(req, { action: v.isActive ? 'vehicle.activate' : 'vehicle.deactivate', entityType: 'vehicle', entityId: v._id, entityLabel: v.registrationNumber, summary: `${v.isActive ? 'Activated' : 'Deactivated'} vehicle ${v.registrationNumber}` });
  res.json({ success: true, message: v.isActive ? 'Vehicle activated' : 'Vehicle deactivated', data: v });
}

export async function deleteVehicle(req, res) {
  const v = await vehicleService.deleteVehicle(req.params.id);
  await audit(req, { action: 'vehicle.delete', entityType: 'vehicle', entityId: v._id, entityLabel: v.registrationNumber, summary: `Deleted vehicle ${v.registrationNumber}`, before: v });
  res.json({ success: true, message: 'Vehicle deleted' });
}

// ------------------------------------------------------------------- drivers
export async function listDrivers(req, res) {
  const { items, meta } = await driverService.listDrivers(req.query);
  res.json({ success: true, data: items, meta });
}

export async function getDriver(req, res) {
  res.json({ success: true, data: await driverService.getDriver(req.params.id) });
}

export async function linkableUsers(_req, res) {
  res.json({ success: true, data: await driverService.linkableUsers() });
}

export async function createDriver(req, res) {
  const d = await driverService.createDriver(req.user, req.body);
  await audit(req, { action: 'driver.create', entityType: 'driver', entityId: d._id, entityLabel: d.fullName, summary: `Registered driver ${d.fullName}`, after: d });
  res.status(201).json({ success: true, message: 'Driver registered', data: d });
}

export async function updateDriver(req, res) {
  const { before, after } = await driverService.updateDriver(req.user, req.params.id, req.body);
  await audit(req, { action: 'driver.update', entityType: 'driver', entityId: after._id, entityLabel: after.fullName, summary: `Updated driver ${after.fullName}`, before, after });
  res.json({ success: true, message: 'Driver updated', data: after });
}

export async function setDriverStatus(req, res) {
  const d = await driverService.setDriverActive(req.user, req.params.id, req.body.isActive);
  await audit(req, { action: d.isActive ? 'driver.activate' : 'driver.deactivate', entityType: 'driver', entityId: d._id, entityLabel: d.fullName, summary: `${d.isActive ? 'Activated' : 'Deactivated'} driver ${d.fullName}` });
  res.json({ success: true, message: d.isActive ? 'Driver activated' : 'Driver deactivated', data: d });
}

export async function deleteDriver(req, res) {
  const d = await driverService.deleteDriver(req.params.id);
  await audit(req, { action: 'driver.delete', entityType: 'driver', entityId: d._id, entityLabel: d.fullName, summary: `Deleted driver ${d.fullName}`, before: d });
  res.json({ success: true, message: 'Driver deleted' });
}
