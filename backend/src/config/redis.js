// Optional Redis client, used only as the shared rate-limit store in production.
// When REDIS_URL is empty (local development) no Redis connection is made and
// rate limits are kept in memory.
const config = require('./env');

let client = null;

const getRedisClient = () => {
  if (!config.rateLimit.redisUrl) return null;
  if (!client) {
    // eslint-disable-next-line global-require
    const { createClient } = require('redis');
    client = createClient({ url: config.rateLimit.redisUrl });
    // Error messages contain host/port only - never the URL password.
    client.on('error', (err) => console.error(`[redis] ${err.code || ''} ${err.message}`));
    client.connect().catch(() => {
      /* reported by the error handler above; commands queue until connected */
    });
  }
  return client;
};

const closeRedis = async () => {
  if (client) {
    try {
      await client.quit();
    } catch (e) {
      // ignore
    }
    client = null;
  }
};

module.exports = { getRedisClient, closeRedis };
