import { audit } from '../services/audit.service.js';

/*
 * auditTrail('trip.assign', 'trip') – records an audit entry after the request
 * finishes successfully (status < 400). The entity id comes from :id or the
 * created record in the JSON response; the request body (minus secrets) is
 * stored as the "after" value.
 */
export function auditTrail(action, entityType) {
  return (req, res, next) => {
    const json = res.json.bind(res);
    let payload;
    res.json = (body) => {
      payload = body;
      return json(body);
    };
    res.on('finish', () => {
      if (res.statusCode >= 400) return;
      const record = payload?.data || payload?.trip || payload?.user || {};
      const entityId = req.params.id || record._id;
      const label = record.tripNumber || record.email || record.name || record.key || undefined;
      const { password, currentPassword, newPassword, ...after } = req.body || {};
      audit(req, {
        action,
        entityType,
        entityId,
        entityLabel: label,
        summary: payload?.message || action,
        after: Object.keys(after).length ? after : undefined,
      });
    });
    next();
  };
}
