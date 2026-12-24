// Prisma CLI configuration (Prisma 7, CommonJS - no TypeScript).
//
// Single-database policy: the ONLY permitted database is `parabandhu_seva`.
//   * The database name comes from DB_NAME in backend/.env. src/config/env.js refuses
//     a missing DB_NAME or any other name before this file builds a URL.
//   * scripts/lib/prismaCliGuard.js allows only safe commands (validate, format,
//     generate, migrate status, read-only migrate diff, db pull --print) and an
//     explicitly confirmed `migrate deploy`. migrate dev, migrate reset, db push,
//     db execute, studio and everything else are refused before Prisma connects.
//   * The schema and migrations are always the reviewed files in backend/prisma.
//   * The URL is built from DB_* settings and is never printed.
// Guarded deployment configuration remains separate in `prisma.deploy.config.js`.
const { defineConfig } = require('prisma/config');
const config = require('./src/config/env');
const { prismaSslQuery } = require('./src/config/databaseSsl');
const { assertMainDatabaseName } = require('./src/config/databasePolicy');
const { assertAllowedCliCommand } = require('./scripts/lib/prismaCliGuard');

assertAllowedCliCommand(process.argv.slice(2), process.env);
const targetDatabase = assertMainDatabaseName(config.db.database, 'DB_NAME');

const credentials = `${encodeURIComponent(config.db.user)}${config.db.password ? `:${encodeURIComponent(config.db.password)}` : ''}`;

module.exports = defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    url: `mysql://${credentials}@${config.db.host}:${config.db.port}/${targetDatabase}${prismaSslQuery(config.db.sslCa)}`,
  },
});
