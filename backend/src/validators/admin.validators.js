const { z, email, existingPassword, roleKey, publicId, pagination } = require('./common');

const adminLoginBody = z.strictObject({ email, password: existingPassword });

// Free-text search (Stage E). Blank means "no search".
const searchText = z
  .string()
  .trim()
  .max(100, 'Search text is too long')
  .optional()
  .transform((v) => (v ? v : undefined));

// status defaults to PENDING (unchanged); 'ALL' lists every status (Stage E).
const roleRequestListQuery = z.strictObject({
  status: z.enum(['ALL', 'PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED']).default('PENDING'),
  roleKey: roleKey.optional(),
  q: searchText,
  ...pagination,
});

// A calendar date (YYYY-MM-DD) that really exists, e.g. not 2026-02-30.
const calendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'Enter a real date');

const userListQuery = z
  .strictObject({
    q: searchText,
    status: z.enum(['ACTIVE', 'PENDING', 'SUSPENDED', 'DELETED']).optional(),
    roleKey: roleKey.optional(),
    registeredFrom: calendarDate.optional(),
    registeredTo: calendarDate.optional(),
    // Registration date order (newest first by default).
    sort: z.enum(['newest', 'oldest'], { error: 'sort must be newest or oldest' }).default('newest'),
    ...pagination,
  })
  .refine((v) => !v.registeredFrom || !v.registeredTo || v.registeredFrom <= v.registeredTo, {
    message: 'registeredFrom must be on or before registeredTo',
    path: ['registeredFrom'],
  });

const userParams = z.strictObject({ publicId });

// Only suspend (SUSPENDED) and reactivate (ACTIVE) are offered.
// A suspension must say why (it is shown in the audit log); reactivation may.
const userStatusBody = z
  .strictObject({
    status: z.enum(['SUSPENDED', 'ACTIVE'], { error: 'status must be SUSPENDED or ACTIVE' }),
    reason: z.string().trim().max(500, 'Reason is too long').optional(),
  })
  .refine((v) => v.status !== 'SUSPENDED' || (v.reason && v.reason.length >= 3), {
    message: 'A reason (at least 3 characters) is required to suspend an account',
    path: ['reason'],
  });

const roleRequestParams = z.strictObject({ userPublicId: publicId, roleKey });

const roleDecisionBody = z.strictObject({
  decision: z.enum(['APPROVE', 'REJECT', 'SUSPEND']),
  note: z.string().trim().max(500).optional(),
  // Needed to approve an ADVOCATE: the admin checked the enrolment with the State Bar Council.
  barCouncilChecked: z.boolean().optional(),
});

const auditLogQuery = z.strictObject({
  action: z
    .string()
    .trim()
    .regex(/^[A-Z_]{2,120}$/, 'Invalid action filter')
    .optional(),
  ...pagination,
});

// Dashboard (Stage D). The summary takes no query parameters at all.
const dashboardSummaryQuery = z.strictObject({});

// Only the periods the dashboard offers: 7, 30 or 90 days (default 30).
const dashboardTrendsQuery = z.strictObject({
  days: z
    .enum(['7', '30', '90'], { error: 'days must be 7, 30 or 90' })
    .default('30')
    .transform(Number),
});

module.exports = {
  adminLoginBody,
  roleRequestListQuery,
  roleRequestParams,
  roleDecisionBody,
  auditLogQuery,
  dashboardSummaryQuery,
  dashboardTrendsQuery,
  userListQuery,
  userParams,
  userStatusBody,
};
