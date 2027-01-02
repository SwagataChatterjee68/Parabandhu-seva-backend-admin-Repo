// Request validation of the Legal Services APIs (Zod strictObject: unknown fields are refused).
const { z, publicId, pagination } = require('../common');
const { DOCUMENT_TYPES, MAX_PRACTICE_AREAS } = require('../../services/legal/onboarding.rules');
const { settingsBody } = require('../../services/legal/legalSettings.store');
const { minuteOf } = require('../../services/legal/appointment.rules');

const numericId = z.coerce.number().int().positive('Must be a positive id').max(Number.MAX_SAFE_INTEGER, 'Id is too large');
const text = (min, max) => z.string().trim().min(min, `At least ${min} characters`).max(max, `At most ${max} characters`);
const distinct = (items) => new Set(items).size === items.length;
const notEmpty = (v) => Object.values(v).some((x) => x !== undefined);

const todayInIndia = () => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
const enrolledOn = z.iso
  .date('enrolledOn must be a date like 2015-08-20')
  .refine((v) => v >= '1940-01-01' && v <= todayInIndia(), 'enrolledOn must be a past date');

const emptyQuery = z.strictObject({});

// L-11
const onboardingDetails = {
  stateBarCouncil: text(3, 120).nullable().optional(),
  enrolledOn: enrolledOn.nullable().optional(),
  languages: z
    .array(z.string().trim().toLowerCase().regex(/^[a-z]{2,3}$/, 'Use language codes such as bn, hi or en'))
    .max(15)
    .refine(distinct, 'Each language can appear only once')
    .nullable()
    .optional(),
  officeAddress: text(5, 500).nullable().optional(),
  city: text(2, 120).nullable().optional(),
  district: text(2, 120).nullable().optional(),
  state: text(2, 120).nullable().optional(),
  postalCode: z.string().trim().regex(/^[1-9]\d{5}$/, 'Enter a 6-digit PIN code').nullable().optional(),
  offersInPerson: z.boolean().optional(),
  offersOnline: z.boolean().optional(),
  offersPhone: z.boolean().optional(),
};
const onboardingProfileBody = z.strictObject(onboardingDetails).refine(notEmpty, 'Send at least one field');

// L-12
const onboardingAreasBody = z.strictObject({
  practiceAreaIds: z
    .array(z.number().int().positive().max(Number.MAX_SAFE_INTEGER))
    .min(1, 'Choose at least one practice area')
    .max(MAX_PRACTICE_AREAS, `Choose at most ${MAX_PRACTICE_AREAS} practice areas`)
    .refine(distinct, 'Each practice area can appear only once'),
});

// L-13
const documentTypeParams = z.strictObject({ documentType: z.enum(DOCUMENT_TYPES, { error: `documentType must be one of ${DOCUMENT_TYPES.join(', ')}` }) });

// L-03 to L-05
const filterText = text(2, 120);
const MODES = ['IN_PERSON', 'ONLINE', 'PHONE'];
const mode = z.enum(MODES, { error: `mode must be one of ${MODES.join(', ')}` });
const searchQuery = z.strictObject({
  q: filterText.optional(),
  practiceAreaId: numericId.optional(),
  city: filterText.optional(),
  district: filterText.optional(),
  mode: mode.optional(),
  language: z.string().trim().toLowerCase().regex(/^[a-z]{2,3}$/, 'Use a language code such as bn, hi or en').optional(),
  ...pagination,
});
const datesQuery = z.strictObject({ mode });
const slotsQuery = z.strictObject({ date: z.iso.date('date must look like 2027-01-31'), mode });

// L-14. Registration details are missing on purpose: an admin changes them.
const { stateBarCouncil, enrolledOn: enrolledOnField, ...editableDetails } = onboardingDetails;
const workspaceProfileBody = z
  .strictObject({
    ...editableDetails,
    qualification: text(2, 255).nullable().optional(),
    courtName: text(2, 180).nullable().optional(),
    consultationFee: z
      .union([z.number(), z.string().trim()])
      .refine((v) => /^\d{1,7}(\.\d{1,2})?$/.test(String(v)), 'Must be an amount like 500 or 499.50')
      .transform((v) => Number(v).toFixed(2))
      .optional(),
    acceptingAppointments: z.boolean().optional(),
    practiceAreaIds: onboardingAreasBody.shape.practiceAreaIds.optional(),
  })
  .refine(notEmpty, 'Send at least one field');

// L-15. The rules the live database does not check itself (weekday, times, slot length).
const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 09:30');
const availabilityBody = z.strictObject({
  slots: z
    .array(
      z
        .strictObject({
          weekday: z.number().int().min(0, 'weekday is 0 (Sunday) to 6 (Saturday)').max(6, 'weekday is 0 (Sunday) to 6 (Saturday)'),
          startTime: timeOfDay,
          endTime: timeOfDay,
          slotMinutes: z.number().int().min(15).max(120).default(30),
        })
        .refine((s) => minuteOf(s.endTime) - minuteOf(s.startTime) >= s.slotMinutes, { path: ['endTime'], message: 'The period must hold at least one full slot' })
    )
    .max(70, 'Too many periods'),
});

// L-16
const moment = z.iso.datetime({ offset: true, error: 'Use a date and time like 2027-01-20T18:30:00Z' }).transform((v) => new Date(v));
const timeOffBody = z
  .strictObject({ startsAt: moment, endsAt: moment })
  .refine((v) => v.endsAt > v.startsAt, { path: ['endsAt'], message: 'endsAt must be after startsAt' })
  .refine((v) => v.endsAt - v.startsAt <= 366 * 24 * 60 * 60 * 1000, { path: ['endsAt'], message: 'Leave can be at most one year' });

// L-37 to L-40
const publicIdParams = z.strictObject({ publicId });
const documentDecisionBody = z
  .strictObject({
    decision: z.enum(['APPROVE', 'REJECT'], { error: 'decision must be APPROVE or REJECT' }),
    note: z.string().trim().max(500).optional().transform((v) => v || undefined),
  })
  .refine((v) => v.decision !== 'REJECT' || v.note, { path: ['note'], message: 'A note is required for a rejection' });
const registrationBody = z
  .strictObject({
    barRegistrationNo: text(1, 120).optional(),
    stateBarCouncil: text(3, 120).optional(),
    enrolledOn: enrolledOn.optional(),
    reason: text(5, 500),
  })
  .refine(({ reason, ...fields }) => notEmpty(fields), 'Send at least one registration detail');

// L-41
const areaFields = {
  name: text(2, 120),
  description: text(2, 500).nullable(),
  sortOrder: z.number().int().min(0).max(10000),
  isActive: z.boolean(),
};
const idParams = z.strictObject({ id: numericId });
const createAreaBody = z.strictObject({
  key: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{1,59}$/, 'Use 2-60 letters, digits or underscores, e.g. FAMILY'),
  name: areaFields.name,
  description: areaFields.description.optional(),
  sortOrder: areaFields.sortOrder.optional(),
  isActive: areaFields.isActive.optional(),
});
const updateAreaBody = z
  .strictObject({
    name: areaFields.name.optional(),
    description: areaFields.description.optional(),
    sortOrder: areaFields.sortOrder.optional(),
    isActive: areaFields.isActive.optional(),
  })
  .refine(notEmpty, 'Send at least one field');

module.exports = {
  numericId,
  text,
  moment,
  mode,
  notEmpty,
  emptyQuery,
  onboardingProfileBody,
  onboardingAreasBody,
  documentTypeParams,
  publicIdParams,
  documentDecisionBody,
  registrationBody,
  idParams,
  searchQuery,
  datesQuery,
  slotsQuery,
  workspaceProfileBody,
  availabilityBody,
  timeOffBody,
  createAreaBody,
  updateAreaBody,
  settingsBody,
};
