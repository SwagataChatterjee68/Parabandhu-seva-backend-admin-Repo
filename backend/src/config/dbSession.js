// Session settings applied to EVERY database connection the API opens - both the
// mysql2 pool (src/config/database.js) and the Prisma pool (src/config/prisma.js) -
// so the two can never behave differently (approved decision D5).
// They affect only this API's own connections - not the MariaDB server's global
// settings and not the schema:
//  * STRICT_ALL_TABLES: too-long text or an invalid ENUM value raises an error
//    instead of being silently truncated / stored as ''.
//  * time_zone +00:00: CURRENT_TIMESTAMP and all DATETIME values are UTC.
const SESSION_SQL_MODE =
  'STRICT_ALL_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ZERO_IN_DATE,NO_ZERO_DATE,NO_ENGINE_SUBSTITUTION';
const SESSION_SETUP_SQL = `SET SESSION sql_mode = '${SESSION_SQL_MODE}', time_zone = '+00:00'`;

module.exports = { SESSION_SQL_MODE, SESSION_SETUP_SQL };
