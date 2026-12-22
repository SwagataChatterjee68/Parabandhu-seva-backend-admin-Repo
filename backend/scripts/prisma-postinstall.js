// Runs after `npm install`: generates the Prisma Client into backend/generated/prisma
// (which is not stored in Git). Needs no database connection.
//
// The Prisma CLI is a devDependency. On an install without dev dependencies
// (e.g. `npm ci --omit=dev`) it is absent, so this step is skipped instead of
// failing the whole install; run `npm run prisma:generate` in the build step then.
const { spawnSync } = require('child_process');

let cli;
try {
  cli = require.resolve('prisma/build/index.js');
} catch (err) {
  console.log('[prisma] Prisma CLI not installed (dev dependencies omitted) - skipping client generation.');
  process.exit(0);
}

const result = spawnSync(process.execPath, [cli, 'generate'], { stdio: 'inherit', cwd: __dirname.replace(/[\\/]scripts$/, '') });
process.exit(result.status === null ? 1 : result.status);
