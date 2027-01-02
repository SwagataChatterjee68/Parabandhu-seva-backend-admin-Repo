// Entry point: loads config, starts the HTTP server, checks the database,
// and shuts down cleanly.
const config = require('./src/config/env');
const { checkConnection, closePool, describeDbError } = require('./src/config/database');
const { closeRedis } = require('./src/config/redis');
const { disconnectPrisma } = require('./src/config/prisma');
const { startBookingJobs } = require('./src/services/bookingJobs.service');
const { startLegalJobs } = require('./src/services/legal/legalJobs.service');

let app;
try {
  app = require('./src/app'); // also validates security settings (JWT secret etc.)
} catch (err) {
  if (err.code === 'INVALID_CONFIG') {
    console.error(`[server] ${err.message}`);
    console.error('[server] Fix backend/.env (see .env.example) and start again.');
    process.exit(1);
  }
  throw err;
}

let stopBookingJobs = () => {};
let stopLegalJobs = () => {};
const server = app.listen(config.port, async () => {
  console.log(`[server] PARA BANDHU SEVA API listening on http://localhost:${config.port} (${config.nodeEnv})`);

  stopBookingJobs = startBookingJobs(); // closes unanswered requests, sends reminders
  stopLegalJobs = startLegalJobs(); // the same for legal appointments

  // Check the database once at startup. The API keeps running even if this
  // fails, so /api/health/db can still report the problem.
  try {
    const { version } = await checkConnection();
    console.log(`[db] Connected to "${config.db.database}" (server version ${version})`);
  } catch (err) {
    console.error(`[db] Connection failed: ${describeDbError(err)} [${err.code || 'UNKNOWN'}]`);
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[server] Port ${config.port} is already in use. Stop the other process or change PORT in .env`);
  } else {
    console.error('[server] Failed to start:', err);
  }
  process.exit(1);
});

// Graceful shutdown on Ctrl+C or when the host stops the process:
// stop accepting requests, then close the database pool.
let shuttingDown = false;
const shutdown = (signal) => {
  if (shuttingDown) return; // ignore a second Ctrl+C while already stopping
  shuttingDown = true;
  console.log(`[server] ${signal} received, shutting down...`);
  stopBookingJobs();
  stopLegalJobs();
  server.close(async () => {
    try {
      await closePool();
      await disconnectPrisma(); // no-op unless Prisma was used
      await closeRedis();
    } catch (e) {
      // ignore errors while closing
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  console.error('[server] Unhandled promise rejection:', reason);
});
