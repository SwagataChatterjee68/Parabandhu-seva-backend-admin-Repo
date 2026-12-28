const { z } = require('zod');
const { PERCENT_LIMITS } = require('../services/commission.service');

const { min, max } = PERCENT_LIMITS;

// expectedVersion is the `version` the GET returned: a save based on an older view is refused (409).
const commissionBody = z.strictObject({
  commissionPercent: z
    .number({ error: 'commissionPercent must be a number' })
    .min(min, `commissionPercent must be at least ${min}`)
    .max(max, `commissionPercent can be at most ${max}`)
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'commissionPercent can have at most 2 decimals'),
  expectedVersion: z
    .string({ error: 'expectedVersion is required: send the version from GET /api/admin/settings/commission' })
    .regex(/^(none|\d{1,20})$/, 'expectedVersion is not valid'),
});

module.exports = { commissionBody };
