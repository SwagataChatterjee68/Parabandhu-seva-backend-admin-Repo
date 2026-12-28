const { z } = require('./common');
const { STATUSES, SORTS } = require('../services/admin/serviceProviders.service');

const providerListQuery = z.strictObject({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50, 'pageSize can be at most 50').default(20),
  q: z.string().trim().max(100, 'q is too long (max 100 characters)').optional().transform((v) => v || undefined),
  status: z.enum(STATUSES, { error: `status must be one of ${STATUSES.join(', ')}` }).optional(),
  sort: z.enum(Object.keys(SORTS), { error: `sort must be one of ${Object.keys(SORTS).join(', ')}` }).default('newest'),
});

module.exports = { providerListQuery };
