import { PAGINATION } from './constants.js';

// Reads ?page & ?limit safely and returns values for skip/limit queries.
export function getPagination(query) {
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const limit = Math.min(
    Math.max(parseInt(query.limit, 10) || PAGINATION.DEFAULT_LIMIT, 1),
    PAGINATION.MAX_LIMIT,
  );
  return { page, limit, skip: (page - 1) * limit };
}

export function buildPageMeta(total, page, limit) {
  return {
    total,
    page,
    limit,
    totalPages: Math.max(Math.ceil(total / limit), 1),
  };
}

// Escapes user input before using it inside a RegExp (prevents ReDoS / regex injection).
export function escapeRegex(value = '') {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
