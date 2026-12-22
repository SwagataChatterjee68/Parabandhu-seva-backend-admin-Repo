// Safe request metadata for sessions and audit logs.
// req.ip respects the TRUST_PROXY setting (see README).
const clientIp = (req) => (req && req.ip ? String(req.ip).slice(0, 45) : null);
const userAgent = (req) => {
  const ua = req && req.headers ? req.headers['user-agent'] : null;
  return ua ? String(ua).slice(0, 500) : null;
};

module.exports = { clientIp, userAgent };
