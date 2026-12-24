class HttpError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }

  static badRequest(message, code = 'BAD_REQUEST', details = null) {
    return new HttpError(400, code, message, details);
  }

  static unauthorized(message = 'Authentication is required.', code = 'UNAUTHENTICATED') {
    return new HttpError(401, code, message);
  }

  static forbidden(message = 'You do not have permission for this action.', code = 'FORBIDDEN') {
    return new HttpError(403, code, message);
  }

  static notFound(message = 'Resource not found.', code = 'NOT_FOUND') {
    return new HttpError(404, code, message);
  }

  static conflict(message = 'Resource conflict.', code = 'CONFLICT') {
    return new HttpError(409, code, message);
  }

  static payloadTooLarge(message = 'File exceeds the maximum allowed size.', code = 'FILE_TOO_LARGE') {
    return new HttpError(413, code, message);
  }

  static unsupportedMediaType(message = 'Unsupported or invalid file format.', code = 'INVALID_FILE_TYPE') {
    return new HttpError(415, code, message);
  }

  static serviceUnavailable(message = 'Service temporarily unavailable.', code = 'SERVICE_UNAVAILABLE') {
    return new HttpError(503, code, message);
  }
}

module.exports = HttpError;
