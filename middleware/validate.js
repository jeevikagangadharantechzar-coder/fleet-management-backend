import { validationResult } from 'express-validator';
import AppError from '../utils/AppError.js';

// Runs after an array of express-validator rules and stops the request with
// a 422 response that lists every invalid field.
export function validate(req, _res, next) {
  const result = validationResult(req);
  if (result.isEmpty()) return next();

  const errors = result.array().map((e) => ({ field: e.path, message: e.msg }));
  throw new AppError('Validation failed', 422, errors);
}

export default validate;
