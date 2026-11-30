import env from '../config/env.js';
import AppError from '../utils/AppError.js';

export function notFound(req, _res, next) {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
}

// Converts known library errors into clean AppErrors.
function normalizeError(err) {
  if (err instanceof AppError) return err;

  if (err.name === 'CastError') {
    return new AppError(`Invalid value for ${err.path}`, 400);
  }
  if (err.code === 11000) {
    const field = Object.keys(err.keyValue || {})[0] || 'field';
    return new AppError(`A record with this ${field} already exists.`, 409);
  }
  if (err.name === 'ValidationError') {
    const details = Object.values(err.errors).map((e) => ({ field: e.path, message: e.message }));
    return new AppError('Validation failed', 422, details);
  }
  if (err.name === 'TokenExpiredError') {
    return new AppError('Your session has expired. Please log in again.', 401);
  }
  if (err.name === 'JsonWebTokenError') {
    return new AppError('Invalid authentication token.', 401);
  }
  if (err.type === 'entity.parse.failed') {
    return new AppError('Malformed JSON in request body.', 400);
  }
  if (err.type === 'entity.too.large') {
    return new AppError('Request body is too large.', 413);
  }
  return null;
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  const known = normalizeError(err);
  const statusCode = known?.statusCode || 500;

  if (statusCode >= 500) {
    console.error(err);
  }

  res.status(statusCode).json({
    success: false,
    message: known ? known.message : 'Something went wrong on the server.',
    ...(known?.details && { errors: known.details }),
    ...(!env.isProduction && statusCode >= 500 && { stack: err.stack }),
  });
}
