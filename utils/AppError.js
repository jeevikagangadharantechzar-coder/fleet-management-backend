// Operational error with an HTTP status code. Thrown from controllers and
// services, then converted to a JSON response by the central error handler.
export default class AppError extends Error {
  constructor(message, statusCode = 500, details) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}
