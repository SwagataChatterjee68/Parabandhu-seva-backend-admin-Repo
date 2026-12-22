// Command allowlist for the everyday Prisma CLI configuration (prisma.config.js),
// which points at the ONLY database, parabandhu_seva (single-database policy).
// Pure functions: nothing here connects to a database. prisma.config.js calls
// assertAllowedCliCommand() before Prisma opens any connection.
//
// Allowed:
//   prisma validate | format | generate | version | --help      no database writes
//   prisma migrate status                                        read-only
//   prisma migrate diff --from-config-datasource ...             read-only (no shadow database)
//   prisma db pull --print                                       read-only, prints only
//   prisma migrate deploy   ONLY with PRISMA_MIGRATE_DEPLOY_CONFIRM=parabandhu_seva
//                           (applies reviewed migrations; needs explicit approval)
// Refused (examples): migrate dev, migrate reset, migrate resolve, db push,
// db execute, db seed, db pull (without --print, it overwrites schema.prisma),
// studio (can edit data), debug (prints configuration), and any option that
// points at another database or needs a shadow database.
// During automated tests (NODE_ENV=test) only the commands without a database are allowed.
const { MAIN_DATABASE, DatabasePolicyError } = require('../../src/config/databasePolicy');

const NO_DATABASE = [['validate'], ['format'], ['generate'], ['version']];
const HELP = new Set(['--help', '-h', '--version', '-v']);

// migrate diff: only these options (values follow the options that take one).
const DIFF_FLAGS = new Set(['--from-config-datasource', '--from-empty', '--to-empty', '--from-schema', '--to-schema', '--script', '--exit-code', '--output', '-o']);
const DIFF_FLAGS_WITH_VALUE = new Set(['--from-schema', '--to-schema', '--output', '-o']);

// Removes "--config <file>" / "--config=<file>" and "--schema <file>" / "--schema=<file>".
const commandTokens = (argv) => {
  const out = [];
  for (let i = 0; i < argv.length; i += 1) {
    const t = argv[i];
    if (t === '--config' || t === '--schema') { i += 1; continue; }
    if (t.startsWith('--config=') || t.startsWith('--schema=')) continue;
    out.push(t);
  }
  return out;
};

const startsWith = (tokens, words) => words.every((w, i) => tokens[i] === w);

const refuse = (tokens, why) => {
  throw new DatabasePolicyError(`"prisma ${tokens.join(' ')}" is refused: ${why}. See backend/PRISMA_MIGRATION_WORKFLOW.md.`);
};

const assertDiffOptions = (tokens) => {
  const opts = tokens.slice(2);
  if (!opts.includes('--from-config-datasource')) refuse(tokens, 'migrate diff must compare from the configured database (--from-config-datasource)');
  for (let i = 0; i < opts.length; i += 1) {
    const o = opts[i].split('=')[0];
    if (!DIFF_FLAGS.has(o)) refuse(tokens, `option ${o} is not allowed (it may use another or a shadow database)`);
    if (DIFF_FLAGS_WITH_VALUE.has(o) && !opts[i].includes('=')) i += 1;
  }
};

const assertAllowedCliCommand = (argv, env = process.env) => {
  const tokens = commandTokens(argv);
  if (!tokens.length || tokens.every((t) => HELP.has(t))) return tokens;
  const test = env.NODE_ENV === 'test';

  if (NO_DATABASE.some((words) => startsWith(tokens, words))) return tokens;
  if (test) refuse(tokens, 'automated tests may not use the database');

  if (startsWith(tokens, ['migrate', 'status']) && tokens.length === 2) return tokens;
  if (startsWith(tokens, ['migrate', 'diff'])) {
    assertDiffOptions(tokens);
    return tokens;
  }
  if (startsWith(tokens, ['db', 'pull'])) {
    if (tokens.slice(2).every((t) => t === '--print') && tokens.includes('--print')) return tokens;
    refuse(tokens, 'db pull may only run with --print (otherwise it overwrites schema.prisma and its annotations)');
  }
  if (startsWith(tokens, ['migrate', 'deploy']) && tokens.length === 2) {
    if (env.PRISMA_MIGRATE_DEPLOY_CONFIRM === MAIN_DATABASE) return tokens;
    refuse(tokens, `migrate deploy changes ${MAIN_DATABASE} and needs explicit approval; set PRISMA_MIGRATE_DEPLOY_CONFIRM=${MAIN_DATABASE} for that one approved run`);
  }
  return refuse(tokens, `only validate, format, generate, migrate status, migrate diff (read-only), db pull --print and approved migrate deploy are allowed on ${MAIN_DATABASE}`);
};

module.exports = { assertAllowedCliCommand, commandTokens };
