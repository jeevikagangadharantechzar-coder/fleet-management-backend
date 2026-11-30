import * as dashboardService from '../services/dashboard.service.js';
import * as views from '../services/dashboardViews.service.js';

// GET /api/dashboard/overview   (dashboard.overview)
export async function getOverview(req, res) {
  const data = await dashboardService.getOverview(req.user);
  res.json({ success: true, data });
}

// GET /api/dashboard/admin      (dashboard.admin)
export async function getAdmin(_req, res) {
  res.json({ success: true, data: await views.getAdminDashboard() });
}

// GET /api/dashboard/dispatch   (dashboard.dispatch)
export async function getDispatch(_req, res) {
  res.json({ success: true, data: await views.getDispatchDashboard() });
}

// GET /api/dashboard/finance    (dashboard.finance)
export async function getFinance(_req, res) {
  res.json({ success: true, data: await views.getFinanceDashboard() });
}

// GET /api/dashboard/maintenance (dashboard.maintenance)
export async function getMaintenance(_req, res) {
  res.json({ success: true, data: await views.getMaintenanceDashboard() });
}

// GET /api/dashboard/driver     (dashboard.driver)
export async function getDriver(req, res) {
  res.json({ success: true, data: await views.getDriverDashboard(req.user) });
}
