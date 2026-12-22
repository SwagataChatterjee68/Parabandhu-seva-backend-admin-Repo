// Safety rules for the guarded deployment path (prisma.deploy.config.js and
// scripts/prisma-deploy.js). Pure functions: nothing here connects to a database.
//
// Rules:
//  * Allowed target database: ONLY the main application database (parabandhu_seva).
//    Any other name, including *_test databases, is refused (single-database policy).
//  * PRISMA_DEPLOY_CONFIRM must repeat the exact database name of the target URL.
//  * Only these Prisma commands are allowed (anything else, including migrate dev,
//    migrate reset, db push and db execute, is refused before Prisma connects):
//      migrate deploy                    apply pending migrations
//      migrate status                    read-only
//      migrate resolve --applied 0_init  one-time baselining of an existing database
//      migrate diff --from-config-datasource --to-schema <schema> --exit-code
//                                        read-only structure check
//  * The migrations folder / schema file are always the reviewed files in backend/prisma
//    (PRISMA_MIGRATIONS_PATH / PRISMA_SCHEMA_PATH are refused).
const BASELINE_NAME = '0_init';
const MAIN_DATABASE = 'parabandhu_seva';
const TEST_DATABASE = /^[A-Za-z0-9_]+_test$/;
const DEFAULT_SCHEMA = 'prisma/schema.prisma';
const DEFAULT_MIGRATIONS = 'prisma/migrations';

const ALLOWED_COMMANDS = [
  ['migrate', 'deploy'],
  ['migrate', 'status'],
  ['migrate', 'resolve', '--applied', BASELINE_NAME],
  ['migrate', 'diff', '--from-config-datasource', '--to-schema', '<schema>', '--exit-code'],
];

class DeployGuardError extends Error {
  constructor(message) {
    super(`[prisma-deploy] REFUSED: ${message}`);
    this.code = 'PRISMA_DEPLOY_REFUSED';
  }
}

const isTestDatabase = (name) => TEST_DATABASE.test(name);

// Single-database policy (Phase 6.2): parabandhu_seva is the ONLY allowed target.
// *_test databases are no longer accepted.
const assertAllowedTarget = (name) => {
  if (name === MAIN_DATABASE) return name;
  throw new DeployGuardError(`database "${name}" is not an allowed target. The only permitted database is "${MAIN_DATABASE}"`);
};

// Removes "--config <file>" / "--config=<file>", which only selects this configuration.
const commandTokens = (argv) => {
  const out = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--config') { i += 1; continue; }
    if (argv[i].startsWith('--config=')) continue;
    out.push(argv[i]);
  }
  return out;
};

const assertAllowedCommand = (argv, { schemaPath = DEFAULT_SCHEMA } = {}) => {
  const tokens = commandTokens(argv);
  const ok = ALLOWED_COMMANDS.some(
    (allowed) => allowed.length === tokens.length && allowed.every((t, i) => (t === '<schema>' ? tokens[i] === schemaPath : t === tokens[i]))
  );
  if (!ok) {
    throw new DeployGuardError(
      `"prisma ${tokens.join(' ')}" is not allowed with the deployment configuration. Allowed: ${ALLOWED_COMMANDS.map((c) => c.join(' ')).join(' | ')}`
    );
  }
  return tokens;
};

// mysql://user:password@host:port/database -> { database, host, port } (password never returned).
const parseDeployUrl = (url) => {
  if (!url) throw new DeployGuardError('PRISMA_DEPLOY_DATABASE_URL is not set in the environment');
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new DeployGuardError('PRISMA_DEPLOY_DATABASE_URL is not a valid URL');
  }
  if (parsed.protocol !== 'mysql:') throw new DeployGuardError('PRISMA_DEPLOY_DATABASE_URL must start with mysql://');
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!/^[A-Za-z0-9_]+$/.test(database)) throw new DeployGuardError('PRISMA_DEPLOY_DATABASE_URL must name exactly one database');
  return { database, host: parsed.hostname, port: Number(parsed.port || 3306) };
};

const assertConfirmed = (env) => {
  const target = parseDeployUrl(env.PRISMA_DEPLOY_DATABASE_URL);
  assertAllowedTarget(target.database);
  if (!env.PRISMA_DEPLOY_CONFIRM) {
    throw new DeployGuardError(`PRISMA_DEPLOY_CONFIRM is not set. Set it to the database name "${target.database}" to confirm the target.`);
  }
  if (env.PRISMA_DEPLOY_CONFIRM !== target.database) {
    throw new DeployGuardError(`PRISMA_DEPLOY_CONFIRM ("${env.PRISMA_DEPLOY_CONFIRM}") does not match the database in PRISMA_DEPLOY_DATABASE_URL ("${target.database}")`);
  }
  return target;
};

// Schema / migrations paths: always the reviewed repository files. Overrides were
// only for *_test targets, which the single-database policy no longer allows.
const resolvePaths = (env, target) => {
  if (env.PRISMA_SCHEMA_PATH || env.PRISMA_MIGRATIONS_PATH) {
    throw new DeployGuardError(`PRISMA_SCHEMA_PATH / PRISMA_MIGRATIONS_PATH may not be used: "${target.database}" always uses the reviewed backend/prisma files`);
  }
  return { schema: DEFAULT_SCHEMA, migrations: DEFAULT_MIGRATIONS };
};

// Everything prisma.deploy.config.js checks before Prisma may connect.
const assertDeployInvocation = (argv, env) => {
  if (env.NODE_ENV === 'test') throw new DeployGuardError('automated tests may not use the database (single-database policy)');
  const target = assertConfirmed(env);
  const paths = resolvePaths(env, target);
  assertAllowedCommand(argv, { schemaPath: DEFAULT_SCHEMA });
  return { url: env.PRISMA_DEPLOY_DATABASE_URL, target, paths };
};

module.exports = {
  BASELINE_NAME,
  MAIN_DATABASE,
  ALLOWED_COMMANDS,
  DeployGuardError,
  isTestDatabase,
  assertAllowedTarget,
  commandTokens,
  assertAllowedCommand,
  parseDeployUrl,
  assertConfirmed,
  resolvePaths,
  assertDeployInvocation,
};
