// JWT access tokens + opaque refresh tokens.
//
// Access token (JWT, HS256, short-lived):
//   sub = users.public_id (never the internal numeric id)
//   sid = auth_sessions.public_id
//   typ = "access"
//   aud = "pbs-app" (mobile app users) or "pbs-admin" (admin panel)
//   iss, iat, exp
// No roles, permissions, emails or other personal data are placed in the token:
// those are read from the database on every request.
//
// Refresh token: 48 random bytes (not a JWT). Only its SHA-256 hash is stored.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config/env');
const ApiError = require('./ApiError');

const ALGORITHM = 'HS256';

const signAccessToken = ({ userPublicId, sessionPublicId, audience }) =>
  jwt.sign({ sid: sessionPublicId, typ: 'access' }, config.auth.jwtSecret, {
    algorithm: ALGORITHM,
    expiresIn: config.auth.accessTokenTtlSeconds,
    issuer: config.auth.jwtIssuer,
    audience,
    subject: userPublicId,
  });

// Throws ApiError(401) for any invalid, expired, unsigned or wrong-audience token.
const verifyAccessToken = (token, audience) => {
  let payload;
  try {
    payload = jwt.verify(token, config.auth.jwtSecret, {
      algorithms: [ALGORITHM], // rejects "alg: none" and any other algorithm
      issuer: config.auth.jwtIssuer,
      audience,
    });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw new ApiError(401, 'Access token has expired', undefined, 'TOKEN_EXPIRED');
    }
    throw new ApiError(401, 'Invalid access token', undefined, 'INVALID_TOKEN');
  }
  if (payload.typ !== 'access' || typeof payload.sub !== 'string' || typeof payload.sid !== 'string') {
    throw new ApiError(401, 'Invalid access token', undefined, 'INVALID_TOKEN');
  }
  return payload;
};

// Signature/issuer check only - used by the global rate limiter to key requests
// per user. Returns null instead of throwing.
const peekAccessTokenSubject = (token) => {
  try {
    const payload = jwt.verify(token, config.auth.jwtSecret, { algorithms: [ALGORITHM], issuer: config.auth.jwtIssuer });
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch (e) {
    return null;
  }
};

// Like peekAccessTokenSubject, but also requires a specific audience.
// Used to route verified admin-panel traffic to the admin rate limiter.
const peekAccessTokenSubjectFor = (token, audience) => {
  try {
    const payload = jwt.verify(token, config.auth.jwtSecret, { algorithms: [ALGORITHM], issuer: config.auth.jwtIssuer, audience });
    return typeof payload.sub === 'string' && payload.typ === 'access' ? payload.sub : null;
  } catch (e) {
    return null;
  }
};

const generateRefreshToken =() => crypto.randomBytes(48).toString('base64url');

const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

const getBearerToken = (req) => {
  const header = req.headers.authorization || '';
  const match = /^Bearer ([A-Za-z0-9\-_.]+)$/.exec(header.trim());
  return match ? match[1] : null;
};

module.exports = {
  signAccessToken,
  verifyAccessToken,
  peekAccessTokenSubject,
  peekAccessTokenSubjectFor,
  generateRefreshToken,
  hashToken,
  getBearerToken,
};
