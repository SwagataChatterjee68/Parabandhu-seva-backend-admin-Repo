// Builds and configures the Express application (but does not start it).
// Keeping this separate from server.js makes the app easier to test.
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const swaggerUi = require('swagger-ui-express');
const config = require('./config/env');
const { buildOpenApiSpec } = require('./docs/openapi');
const apiRoutes = require('./routes');
const publicPagesRoutes = require('./routes/publicPages.routes');
const notFound = require('./middleware/notFound');
const errorHandler = require('./middleware/errorHandler');
const { apiRateLimiter, filesLimiter } = require('./middleware/rateLimiters');
const filesRoutes = require('./routes/files.routes');

// Refuse to start with missing/unsafe security settings (e.g. no JWT secret).
config.assertRuntimeConfig();

const app = express();

// Hide the "X-Powered-By: Express" header
app.disable('x-powered-by');

// Only trust X-Forwarded-For from the configured number of proxies (default: none).
app.set('trust proxy', config.trustProxy);

// Security headers. This server returns JSON only, so the Content Security
// Policy blocks everything; HSTS is sent only in production over HTTPS.
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
      },
    },
    crossOriginResourcePolicy: { policy: 'same-site' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'no-referrer' },
    strictTransportSecurity:
      config.isProduction && config.httpsEnabled ? { maxAge: 31536000, includeSubDomains: true } : false,
  })
);

// CORS: only allow the browser origins listed in CORS_ORIGINS (e.g. the admin panel).
// Requests without an Origin header (mobile apps, curl) are not affected by CORS.
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || config.corsOrigins.includes(origin)) return callback(null, true);
      return callback(null, false);
    },
    credentials: true,
    exposedHeaders: ['RateLimit', 'RateLimit-Policy', 'Retry-After'],
    maxAge: 600,
  })
);

// Pictures and notice PDFs: their own per-IP limit, and phones may keep them (unlike API answers).
app.use('/api/files', filesLimiter, filesRoutes);

// Rate limit for every other /api request (before body parsing, so floods are rejected
// cheaply): the general limit, or - for the few exact endpoints listed in
// src/middleware/rateLimiters.js (DEDICATED_ROUTES) - their own per-user limit.
app.use('/api', apiRateLimiter);

// Parse JSON and form bodies (with a size limit to block huge payloads)
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

// API responses can contain tokens and personal data: never cache them.
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// Root route: a simple pointer to the API
app.get('/', (req, res) => {
  res.json({ success: true, message: 'PARA BANDHU SEVA API. See /api/health' });
});

// Swagger / OpenAPI documentation (UI + raw OpenAPI JSON)
const openApiSpec = buildOpenApiSpec();
app.get('/api-docs.json', (req, res) => {
  res.json(openApiSpec);
});
app.use(
  '/api-docs',
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        frameAncestors: ["'none'"],
      },
    },
  }),
  swaggerUi.serve,
  swaggerUi.setup(openApiSpec, {
    explorer: true,
    customSiteTitle: 'PARA BANDHU SEVA — API Docs',
    swaggerOptions: { persistAuthorization: true },
  })
);

// Public web pages for the app stores: /privacy-policy and /delete-account
app.use(publicPagesRoutes);

// All API routes live under /api
app.use('/api', apiRoutes);

// 404 for unknown routes, then the central error handler (must be last)
app.use(notFound);
app.use(errorHandler);

module.exports = app;
