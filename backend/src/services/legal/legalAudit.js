// Admin audit log entry written with Prisma, inside the caller's transaction, so a Legal
// change is never saved without its entry (and the other way round).
const { sanitize } = require('../audit.service');
const { clientIp, userAgent } = require('../../utils/requestContext');

const auditIn = (client, { admin, action, targetType = 'user', targetId = null, req = null, metadata = null }) =>
  client.adminAuditLog.create({
    data: {
      adminUserId: BigInt(admin.adminUserId),
      action,
      targetType,
      targetId: targetId === null ? null : BigInt(targetId),
      ipAddress: clientIp(req),
      userAgent: userAgent(req),
      metadata: metadata ? JSON.stringify(sanitize(metadata)) : null,
    },
  });

module.exports = { auditIn };
