// Disposable *_test databases for the Prisma baseline scripts and tests (phase P2).
//
// SINGLE-DATABASE POLICY (Phase 6.2): creating, using or dropping any database other
// than parabandhu_seva is no longer permitted, so assertTestName() now ALWAYS refuses.
// Every function below calls it before connecting; none of them can run any more.
// The main database itself was never accepted here.
const mysql = require('mysql2/promise');
const config = require('../../src/config/env');
const { refuseOtherDatabase } = require('../../src/config/databasePolicy');
const { schemaSqlForOtherDatabase } = require('./sqlFiles');
const migrate = require('../migrate');

const assertTestName = (name) => refuseOtherDatabase(name, 'create, use or drop the temporary');

// A server connection with no default database (multi-statement: trusted local SQL only).
const serverConnection = () =>
  mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    multipleStatements: true,
    charset: 'utf8mb4',
  });

const dropDatabase = async (name) => {
  assertTestName(name);
  const conn = await serverConnection();
  try {
    await conn.query(`DROP DATABASE IF EXISTS \`${name}\``);
  } finally {
    await conn.end();
  }
};

// Empty database with the same default character set as the real one.
const createEmptyDatabase = async (name) => {
  assertTestName(name);
  const conn = await serverConnection();
  try {
    await conn.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await conn.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  } finally {
    await conn.end();
  }
};

// Database built exactly the way existing databases were built:
// schema.sql, then every file in database/migrations through scripts/migrate.js.
const buildLegacyDatabase = async (name) => {
  await createEmptyDatabase(name);
  const conn = await serverConnection();
  try {
    await conn.query(`USE \`${name}\``);
    await conn.query(schemaSqlForOtherDatabase());
  } finally {
    await conn.end();
  }
  await migrate.run({ database: name, log: () => {} });
};

module.exports = { assertTestName, serverConnection, dropDatabase, createEmptyDatabase, buildLegacyDatabase };
