import AuditLog from '../models/AuditLog.js';
import { buildPageMeta, escapeRegex, getPagination } from '../utils/pagination.js';
import { getRoleName } from '../utils/roleCache.js';
import { dateRange } from '../utils/dateRange.js';

// Fields never written to the audit trail
const SECRET = new Set(['password', 'tokenVersion', '__v']);

function clean(value, depth = 0) {
  if (value == null || depth > 4) return value ?? undefined;
  if (value instanceof Date) return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => clean(v, depth + 1));
  if (typeof value === 'object') {
    const src = typeof value.toObject === 'function' ? value.toObject() : value;
    if (src._bsontype === 'ObjectId' || src._bsontype === 'ObjectID') return String(src);
    const out = {};
    for (const [k, v] of Object.entries(src)) if (!SECRET.has(k)) out[k] = clean(v, depth + 1);
    return out;
  }
  return value;
}

// Keep only the fields that changed (top level), so entries stay small and readable.
function diff(before, after) {
  if (!before || !after) return { before: clean(before), after: clean(after) };
  const b = clean(before);
  const a = clean(after);
  const keys = new Set([...Object.keys(b), ...Object.keys(a)]);
  const outB = {};
  const outA = {};
  for (const k of keys) {
    if (['updatedAt', 'createdAt', 'updatedBy'].includes(k)) continue;
    if (JSON.stringify(b[k]) !== JSON.stringify(a[k])) {
      outB[k] = b[k];
      outA[k] = a[k];
    }
  }
  return { before: outB, after: outA };
}

/** Writes one audit entry. Never throws – auditing must not break the action. */
export async function recordAudit({ actor, action, entityType, entityId, entityLabel, summary, before, after, ip, userAgent }) {
  try {
    const changes = diff(before, after);
    await AuditLog.create({
      actor: actor?._id,
      actorName: actor?.name,
      actorRole: actor?.role ? getRoleName(actor.role) : undefined,
      action,
      entityType,
      entityId: entityId || undefined,
      entityLabel,
      summary,
      before: changes.before,
      after: changes.after,
      ip,
      userAgent,
    });
  } catch (err) {
    console.error('Audit write failed:', err.message);
  }
}

/** Express helper: audit(req, {...}) fills actor/ip/userAgent from the request. */
export function audit(req, entry) {
  return recordAudit({ actor: req.user, ip: req.ip, userAgent: req.get?.('user-agent'), ...entry });
}

export async function listAudit(query) {
  const { page, limit, skip } = getPagination(query);
  const filter = {};
  if (query.action) filter.action = new RegExp(`^${escapeRegex(String(query.action))}`);
  if (query.entityType) filter.entityType = String(query.entityType);
  if (query.actor) filter.actor = query.actor;
  if (query.search) {
    const rx = new RegExp(escapeRegex(String(query.search)), 'i');
    filter.$or = [{ summary: rx }, { actorName: rx }, { entityLabel: rx }, { action: rx }];
  }
  const at = dateRange(query.from, query.to);
  if (at) {
    filter.at = at;
  }
  const [items, total] = await Promise.all([AuditLog.find(filter).sort({ at: -1 }).skip(skip).limit(limit).lean(), AuditLog.countDocuments(filter)]);
  return { items, meta: buildPageMeta(total, page, limit) };
}

export async function auditFacets() {
  const [actions, entityTypes] = await Promise.all([AuditLog.distinct('action'), AuditLog.distinct('entityType')]);
  return { actions: actions.sort(), entityTypes: entityTypes.filter(Boolean).sort() };
}
