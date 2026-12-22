// Runs when no route matched the request: forwards a 404 error.
const ApiError = require('../utils/ApiError');

const notFound = (req, res, next) => {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`, undefined, 'NOT_FOUND'));
};

module.exports = notFound;
