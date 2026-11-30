import { Router } from 'express';
import { protect } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permission.js';
import { getSettings, updateSettings } from '../services/settings.service.js';
import { auditFacets, listAudit } from '../services/audit.service.js';

/*
 * Company settings + audit log.
 *   GET  /api/settings          any signed-in user (option lists for forms)
 *   PUT  /api/settings          settings.edit
 *   GET  /api/audit-logs        audit.view   (read-only – entries are immutable)
 */
export const settingsRouter = Router();
settingsRouter.use(protect);
settingsRouter.get('/', async (_req, res) => {
  res.json({ success: true, data: await getSettings() });
});
settingsRouter.put('/', requirePermission('settings.edit'), async (req, res) => {
  const data = await updateSettings(req.user, req.body, { ip: req.ip });
  res.json({ success: true, message: 'Settings saved', data });
});

export const auditRouter = Router();
auditRouter.use(protect, requirePermission('audit.view'));
auditRouter.get('/', async (req, res) => {
  const { items, meta } = await listAudit(req.query);
  res.json({ success: true, data: items, meta });
});
auditRouter.get('/facets', async (_req, res) => {
  res.json({ success: true, data: await auditFacets() });
});
