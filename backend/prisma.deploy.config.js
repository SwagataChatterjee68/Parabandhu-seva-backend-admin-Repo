// Prisma CLI configuration for GUARDED DEPLOYMENT (see PRISMA_MIGRATION_WORKFLOW.md).
//
// Use it only through scripts/prisma-deploy.js, which adds the backup, drift,
// rehearsal and logging checks. This file on its own:
//   * reads the target ONLY from PRISMA_DEPLOY_DATABASE_URL (it does not load .env);
//   * accepts only parabandhu_seva or a disposable *_test database;
//   * requires PRISMA_DEPLOY_CONFIRM = the database name in that URL;
//   * allows only migrate deploy / migrate status / migrate resolve --applied 0_init /
//     the read-only migrate diff check. migrate dev, migrate reset, db push and every
//     other command are refused before Prisma opens a connection;
//   * uses the reviewed backend/prisma files; other paths only for *_test targets.
// prisma.config.js (development, *_test only) is separate and unchanged by this file.
const { defineConfig } = require('prisma/config');
const { assertDeployInvocation } = require('./scripts/lib/deployGuard');

const { url, paths } = assertDeployInvocation(process.argv.slice(2), process.env);

module.exports = defineConfig({
  schema: paths.schema,
  migrations: { path: paths.migrations },
  datasource: { url },
});
