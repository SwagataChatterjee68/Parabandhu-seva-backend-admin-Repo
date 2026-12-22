// Health-check controllers:
//   GET /api/health     -> is the API process running?
//   GET /api/health/db  -> can the API reach the MariaDB database?
const config = require('../config/env');
const { checkConnection, describeDbError, dbErrorLogLine } = require('../config/database');

const getHealth = (req, res) => {
  res.json({
    success: true,
    message: 'PARA BANDHU SEVA API is running',
    data: {
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    },
  });
};

const getDbHealth = async (req, res) => {
  try {
    const { version, responseTimeMs } = await checkConnection();
    res.json({
      success: true,
      message: 'Database connection successful',
      data: {
        status: 'connected',
        database: config.db.database,
        version,
        responseTimeMs,
        timestamp: new Date().toISOString(),
      },
    });
  } catch (err) {
    // The console gets a log line with no credentials; the client gets a safe summary.
    console.error(`[db] Health check failed: ${dbErrorLogLine(err)}`);
    res.status(503).json({
      success: false,
      message: 'Database connection failed',
      data: {
        status: 'disconnected',
        reason: describeDbError(err),
        errorCode: err.code || 'UNKNOWN',
        timestamp: new Date().toISOString(),
      },
    });
  }
};

module.exports = { getHealth, getDbHealth };
