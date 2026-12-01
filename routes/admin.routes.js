import { Router } from 'express';
import { protect } from '../middleware/auth.js';
import { requirePermission, userCan } from '../middleware/permission.js';
import { fetchLatestRates, getSettings, updateSettings } from '../services/settings.service.js';
import { auditFacets, listAudit } from '../services/audit.service.js';

/*
 * Company settings + audit log.
 *   GET  /api/settings          any signed-in user (option lists for forms)
 *   PUT  /api/settings          settings.edit
 *   GET  /api/settings/exchange-rates/latest   settings.edit (suggested rates, not saved)
 *   GET  /api/audit-logs        audit.view   (read-only – entries are immutable)
 */
export const settingsRouter = Router();
settingsRouter.use(protect);
settingsRouter.get('/', async (req, res) => {
  const settings = await getSettings();
  if (userCan(req.user, 'settings.edit')) return res.json({ success: true, data: settings });
  // Everyone else gets the rules forms need, not the fraud-check thresholds (they'd show how to stay under them)
  const { requireOdometerPhoto, requireLocation } = settings.fraudChecks;
  res.json({ success: true, data: { ...settings, fraudChecks: { requireOdometerPhoto, requireLocation } } });
});
// Suggested rates from the internet – the admin edits / saves them with PUT /api/settings
settingsRouter.get('/exchange-rates/latest', requirePermission('settings.edit'), async (_req, res) => {
  res.json({ success: true, data: await fetchLatestRates() });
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
