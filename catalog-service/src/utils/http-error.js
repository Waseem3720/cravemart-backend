class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    if (details) this.details = details;
  }

  static badRequest(message, details) {
    return new HttpError(400, 'BAD_REQUEST', message, details);
  }

  static validation(message, details) {
    return new HttpError(422, 'VALIDATION_ERROR', message, details);
  }

  static unauthorized(message = 'Authentication is required.') {
    return new HttpError(401, 'UNAUTHENTICATED', message);
  }

  static forbidden(message = 'You do not have permission for this action.') {
    return new HttpError(403, 'FORBIDDEN', message);
  }

  static notFound(message = 'Resource not found.') {
    return new HttpError(404, 'NOT_FOUND', message);
  }

  static conflict(message = 'Resource already exists.') {
    return new HttpError(409, 'CONFLICT', message);
  }
}

module.exports = HttpError;
