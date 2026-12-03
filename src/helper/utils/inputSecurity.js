import { ApiError } from '../../errors/ApiError.js';

export const pickFields = (payload, fields) => Object.fromEntries(
  fields.filter((field) => Object.hasOwn(payload, field)).map((field) => [field, payload[field]])
);

export const literalSearch = (value) => {
  if (typeof value !== 'string' || value.length > 100) throw new ApiError(400, 'Search must be text of 100 characters or fewer');
  return new RegExp(value.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
};

const inspectKeys = (value, depth = 0) => {
  if (depth > 8) throw new ApiError(400, 'Request is too deeply nested');
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (key.startsWith('$') || /[.\[\]]/.test(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) {
      throw new ApiError(400, 'Request contains an unsupported field');
    }
    inspectKeys(child, depth + 1);
  }
};

export const validateInputShape = (req, res, next) => {
  try {
    if (req.body != null && (typeof req.body !== 'object' || Array.isArray(req.body))) throw new ApiError(400, 'Request body must be an object');
    inspectKeys(req.body);
    inspectKeys(req.query);
    if (Object.values(req.query || {}).some((value) => typeof value !== 'string')) throw new ApiError(400, 'Query parameters must be single text values');
    if (req.query.search !== undefined) literalSearch(req.query.search);
    next();
  } catch (error) { next(error); }
};
