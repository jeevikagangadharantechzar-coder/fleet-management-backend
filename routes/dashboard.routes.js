import { Router } from 'express';
import * as dashboardController from '../controllers/dashboard.controller.js';
import { protect } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permission.js';

const router = Router();

// One dashboard per area, each granted separately from Role Management.
router.use(protect);
router.get('/overview', requirePermission('dashboard.overview'), dashboardController.getOverview);
router.get('/admin', requirePermission('dashboard.admin'), dashboardController.getAdmin);
router.get('/dispatch', requirePermission('dashboard.dispatch'), dashboardController.getDispatch);
router.get('/driver', requirePermission('dashboard.driver'), dashboardController.getDriver);
router.get('/finance', requirePermission('dashboard.finance'), dashboardController.getFinance);
router.get('/maintenance', requirePermission('dashboard.maintenance'), dashboardController.getMaintenance);

export default router;
