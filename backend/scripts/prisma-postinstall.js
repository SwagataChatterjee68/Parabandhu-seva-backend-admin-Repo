// Runs after `npm install`: generates the Prisma Client into backend/generated/prisma
// (which is not stored in Git). Needs no database connection.
//
// If the Prisma CLI is absent, this step is skipped instead of failing the whole
// install; run `npm run prisma:generate` in the build step then.
const { spawnSync } = require('child_process');

let cli;
try {
  cli = require.resolve('prisma/build/index.js');
} catch (err) {
  console.log('[prisma] Prisma CLI not installed - skipping client generation.');
  process.exit(0);
}

const result = spawnSync(process.execPath, [cli, 'generate'], { stdio: 'inherit', cwd: __dirname.replace(/[\\/]scripts$/, '') });
process.exit(result.status === null ? 1 : result.status);
