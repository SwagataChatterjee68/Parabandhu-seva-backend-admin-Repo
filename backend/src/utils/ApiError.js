// A custom error type that carries an HTTP status code.
// Throw it anywhere and the central error handler turns it into JSON:
//   throw new ApiError(404, 'User not found');
//   throw new ApiError(401, 'Invalid email or password', undefined, 'INVALID_CREDENTIALS');
// `errorCode` is a stable machine-readable code that mobile/admin clients can
// rely on (messages may change; codes should not).
class ApiError extends Error {
  constructor(statusCode, message, details = undefined, errorCode = undefined) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.details = details;
    this.errorCode = errorCode;
  }
}

module.exports = ApiError;
