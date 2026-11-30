import { Router } from 'express';
import { protect } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permission.js';
import { REPORTS, runReport, toCsv } from '../services/report.service.js';
import { audit } from '../services/audit.service.js';

/*
 *  GET /api/reports                          reports.view   list of reports
 *  GET /api/reports/:key?from=&to=           reports.view   JSON
 *  GET /api/reports/:key/export?from=&to=    reports.export CSV download
 */
const router = Router();
router.use(protect);

router.get('/', requirePermission('reports.view'), (_req, res) => {
  res.json({ success: true, data: Object.entries(REPORTS).map(([key, r]) => ({ key, title: r.title })) });
});

router.get('/:key', requirePermission('reports.view'), async (req, res) => {
  res.json({ success: true, data: await runReport(req.params.key, req.query) });
});

router.get('/:key/export', requirePermission('reports.export'), async (req, res) => {
  const report = await runReport(req.params.key, req.query);
  await audit(req, { action: 'report.export', entityType: 'report', entityLabel: report.title, summary: `Exported ${report.title} (${report.rows.length} rows)` });
  const day = (d) => d.toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.key}_${day(report.from)}_${day(report.to)}.csv"`);
  res.send(toCsv(report.rows));
});

export default router;
