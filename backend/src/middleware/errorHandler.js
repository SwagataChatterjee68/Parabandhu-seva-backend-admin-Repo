// Centralized error handler. Every error in the app ends up here and is
// returned in one consistent JSON shape:
//   { success: false, message: "...", code?: "MACHINE_CODE", details?: ... }
// Internal error details (stack traces, SQL messages) are never sent
// to the client in production, and raw database messages are never sent
// to the client at all (they can reveal table names or the DB user).
const config = require('../config/env');
const { isDbError, dbErrorLogLine } = require('../config/database');

const BODY_PARSER_CODES = {
  'entity.too.large': 'PAYLOAD_TOO_LARGE',
  'encoding.unsupported': 'UNSUPPORTED_ENCODING',
  'charset.unsupported': 'UNSUPPORTED_CHARSET',
  'request.aborted': 'REQUEST_ABORTED',
};

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  // Malformed JSON body sent by the client
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: 'Invalid JSON in request body', code: 'INVALID_JSON' });
  }

  // Errors from MariaDB / the mysql2 driver
  if (isDbError(err)) {
    console.error(`[db] Query failed on ${req.method} ${req.originalUrl}: ${dbErrorLogLine(err)}`);
    const body = { success: false, message: 'A database error occurred', code: 'DATABASE_ERROR' };
    if (!config.isProduction) body.errorCode = err.code;
    return res.status(500).json(body);
  }

  const statusCode = Number.isInteger(err.statusCode) ? err.statusCode : 500;
  const isServerError = statusCode >= 500;

  if (isServerError) {
    console.error('[ERROR]', err);
  }

  const body = {
    success: false,
    message: isServerError && config.isProduction ? 'Internal server error' : err.message,
  };

  const code = err.errorCode || BODY_PARSER_CODES[err.type] || (isServerError ? 'INTERNAL_ERROR' : undefined);
  if (code) body.code = code;
  if (err.details) body.details = err.details;
  if (!config.isProduction && isServerError) body.stack = err.stack;

  res.status(statusCode).json(body);
};

module.exports = errorHandler;
