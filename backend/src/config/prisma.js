// The ONE shared Prisma Client for the API (Prisma ORM 7.10.1, MariaDB driver adapter).
//
// Prisma phase P1: this client is available but NO application module uses it yet.
// All existing queries still go through src/config/database.js (mysql2).
//
//   const { getPrisma } = require('../config/prisma');
//   const prisma = getPrisma();
//   const role = await prisma.role.findUnique({ where: { roleKey: 'CUSTOMER' } });
//
// * Created lazily on first use, then reused (module cache = one instance per process).
//   Nothing connects to the database until a query actually runs.
// * Connection settings come from backend/.env (DB_HOST, DB_PORT, DB_USER, DB_PASSWORD,
//   DB_NAME, DB_PRISMA_CONNECTION_LIMIT). No credentials are written in code.
// * Every connection runs the same strict SQL mode + UTC settings as the mysql2 pool.
// * server.js calls disconnectPrisma() on shutdown.
//
// Differences from mysql2 to remember when converting modules (later phases):
//   BIGINT -> JS BigInt (JSON.stringify throws on it), DECIMAL -> Prisma.Decimal,
//   TINYINT(1) -> true/false, duplicate key -> error code P2002,
//   CHECK constraint failure -> P2039 (MariaDB errno 4025 in err.meta).
const config = require('./env');
const { sslOption } = require('./databaseSsl');
const { SESSION_SETUP_SQL } = require('./dbSession');
const { assertDatabaseAccessAllowed } = require('./databasePolicy');

let client = null;

const createClient = () => {
  // Loaded here (not at the top) so that requiring this file never fails or costs
  // anything when Prisma is not used. The client is generated into
  // backend/generated/prisma by `npm run prisma:generate` (also run on npm install).
  // eslint-disable-next-line global-require
  const { PrismaClient } = require('../../generated/prisma');
  // eslint-disable-next-line global-require
  const { PrismaMariaDb } = require('@prisma/adapter-mariadb');

  const adapter = new PrismaMariaDb({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    ssl: sslOption(config.db.sslCa),
    connectionLimit: config.db.prismaConnectionLimit,
    connectTimeout: 10000,
    initSql: SESSION_SETUP_SQL,
  });
  return new PrismaClient({ adapter });
};

const getPrisma = () => {
  // Single-database policy: no database access from automated tests (NODE_ENV=test).
  assertDatabaseAccessAllowed();
  if (!client) client = createClient();
  return client;
};

// Closes the Prisma pool if it was ever opened. Safe to call more than once.
const disconnectPrisma = async () => {
  if (!client) return;
  const current = client;
  client = null;
  await current.$disconnect();
};

module.exports = { getPrisma, disconnectPrisma };
