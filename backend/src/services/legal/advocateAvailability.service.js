// An advocate's weekly hours, leave, and the free slots calculated from them (design section 5).
//
// Saving hours or leave locks the advocate's profile row. Booking takes the same lock, so the plan cannot change in the middle of a booking.
//   * Saving hours replaces the whole week. Existing appointments do not change.
//   * Leave does not cancel appointments; the answer names the ones that clash.
const ApiError = require('../../utils/ApiError');
const { getPrisma } = require('../../config/prisma');
const settingsStore = require('./legalSettings.store');
const profiles = require('./advocateProfile.service');
const directory = require('./advocateDirectory.service');
const rules = require('./appointment.rules');

const MAX_TIME_OFF = 100;
const nowOf = (deps) => (deps.now ? deps.now() : new Date());

// TIME columns are read and written by Prisma as a UTC time on 1 January 1970.
const toTime = (minute) => new Date(minute * rules.MINUTE);
const toMinute = (time) => new Date(time).getUTCHours() * 60 + new Date(time).getUTCMinutes();
const toRange = (r) => ({ weekday: r.weekday, start: toMinute(r.startTime), end: toMinute(r.endTime), slotMinutes: r.slotMinutes });
const rangeView = ({ weekday, start, end, slotMinutes }) => ({ weekday, startTime: rules.clock(start), endTime: rules.clock(end), slotMinutes });

const loadRanges = async (client, advocateId) =>
  (await client.advocateAvailability.findMany({ where: { advocateId, isActive: true }, orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }] })).map(toRange);
const weekView = (ranges) => ({ timeZone: 'Asia/Kolkata', items: ranges.map(rangeView) });

// Active appointments that touch a period. No slot is longer than MAX_SLOT_MINUTES.
// owner: { advocateId } or { clientId }, and { id: { not } } to leave one out.
const activeAppointments = async (client, owner, start, end) => {
  const rows = await client.advocateAppointment.findMany({
    where: {
      ...owner,
      status: { in: rules.ACTIVE_STATUSES },
      appointmentAt: { gt: new Date(start - rules.MAX_SLOT_MINUTES * rules.MINUTE), lt: new Date(end) },
    },
    select: { appointmentCode: true, appointmentAt: true, endsAt: true, status: true },
    orderBy: { appointmentAt: 'asc' },
  });
  return rows.filter((a) => {
    const period = rules.periodOf(a);
    return rules.overlaps(period.start, period.end, start, end);
  });
};

// ---- Weekly hours (L-15) --------------------------------------------------------------------
const getWeek = async ({ userId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { id } = await profiles.loadOwn(prisma, userId);
  return weekView(await loadRanges(prisma, id));
};

const saveWeek = async ({ userId, slots }, deps = {}) => {
  const ranges = slots.map((s) => ({ weekday: s.weekday, start: rules.minuteOf(s.startTime), end: rules.minuteOf(s.endTime), slotMinutes: s.slotMinutes }));
  const clash = rules.findOverlap(ranges);
  if (clash) throw new ApiError(400, 'Two periods on the same day overlap', { periods: clash.map(rangeView) }, 'AVAILABILITY_OVERLAP');
  return (deps.prisma || getPrisma()).$transaction(async (tx) => {
    const { id: advocateId } = await profiles.lockOwn(tx, userId);
    await tx.advocateAvailability.deleteMany({ where: { advocateId } });
    if (ranges.length) {
      await tx.advocateAvailability.createMany({
        data: ranges.map((r) => ({ advocateId, weekday: r.weekday, startTime: toTime(r.start), endTime: toTime(r.end), slotMinutes: r.slotMinutes })),
      });
    }
    return weekView(await loadRanges(tx, advocateId));
  });
};

// ---- Leave (L-16) ---------------------------------------------------------------------------
const timeOffView = (t) => ({ id: Number(t.id), startsAt: new Date(t.startsAt).toISOString(), endsAt: new Date(t.endsAt).toISOString() });
const currentTimeOff = (client, advocateId, deps) =>
  client.advocateTimeOff.findMany({ where: { advocateId, endsAt: { gt: nowOf(deps) } }, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }] });

const listTimeOff = async ({ userId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { id } = await profiles.loadOwn(prisma, userId);
  return { items: (await currentTimeOff(prisma, id, deps)).map(timeOffView) };
};

const addTimeOff = async ({ userId, startsAt, endsAt }, deps = {}) => {
  if (endsAt <= nowOf(deps)) throw new ApiError(400, 'Validation failed', [{ field: 'endsAt', message: 'Leave must end in the future' }], 'VALIDATION_ERROR');
  return (deps.prisma || getPrisma()).$transaction(async (tx) => {
    const { id: advocateId } = await profiles.lockOwn(tx, userId);
    const existing = await currentTimeOff(tx, advocateId, deps);
    const clash = existing.find((t) => rules.overlaps(new Date(t.startsAt).getTime(), new Date(t.endsAt).getTime(), startsAt.getTime(), endsAt.getTime()));
    if (clash) throw new ApiError(409, 'You already have leave in this period', { timeOff: timeOffView(clash) }, 'TIME_OFF_OVERLAP');
    if (existing.length >= MAX_TIME_OFF) throw new ApiError(409, 'Too many leave periods. Please remove one first.', undefined, 'TIME_OFF_LIMIT');
    const row = await tx.advocateTimeOff.create({ data: { advocateId, startsAt, endsAt } });
    const clashing = await activeAppointments(tx, { advocateId }, startsAt.getTime(), endsAt.getTime());
    return { timeOff: timeOffView(row), clashingAppointments: clashing.map((a) => a.appointmentCode) };
  });
};

const removeTimeOff = async ({ userId, id }, deps = {}) =>
  (deps.prisma || getPrisma()).$transaction(async (tx) => {
    const { id: advocateId } = await profiles.lockOwn(tx, userId);
    const { count } = await tx.advocateTimeOff.deleteMany({ where: { id: BigInt(id), advocateId } });
    if (!count) throw new ApiError(404, 'Leave not found', undefined, 'TIME_OFF_NOT_FOUND');
    return { id, deleted: true };
  });

// ---- Free slots (L-05) ------------------------------------------------------------------------
// What decides which slots are free, for the period [start, end).
const loadPlan = async (client, advocateId, start, end, exceptId) => {
  const [ranges, timeOff, appointments] = await Promise.all([
    loadRanges(client, advocateId),
    client.advocateTimeOff.findMany({ where: { advocateId, startsAt: { lt: new Date(end) }, endsAt: { gt: new Date(start) } } }),
    activeAppointments(client, { advocateId, ...(exceptId ? { id: { not: exceptId } } : {}) }, start, end),
  ]);
  return { ranges, timeOff, appointments };
};
const limitsOf = (settings) => ({ minLeadMinutes: settings.minLeadMinutes, maxAdvanceDays: settings.maxAdvanceDays });
const NO_LIMITS = { minLeadMinutes: 0, maxAdvanceDays: 366 };

// For booking, inside its transaction: the free slot that starts exactly at `startsAt`, or null.
// Without settings only "in the future" is checked. exceptId: the appointment that is moved.
const findFreeSlot = async (client, advocateId, startsAt, { now, settings, exceptId }) => {
  const date = rules.indiaDate(startsAt);
  const midnight = rules.midnightOf(date);
  const plan = await loadPlan(client, advocateId, midnight, midnight + rules.DAY, exceptId);
  const slots = rules.freeSlots({ date, ...plan, now, ...(settings ? limitsOf(settings) : NO_LIMITS) });
  return slots.find((s) => s.startsAt === startsAt.toISOString()) || null;
};

const openAdvocate = async (prisma, { publicId, mode }, deps) => {
  const settings = await settingsStore.assertFeatureOpen('booking', { ...deps, prisma });
  const advocate = await directory.findListed(prisma, publicId);
  directory.assertOffers(advocate, mode);
  return { settings, advocate };
};
const NOTHING = { ranges: [], timeOff: [], appointments: [] };

// The days that still have a free slot, for the calendar of the app.
const getDates = async ({ publicId, mode }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { settings, advocate } = await openAdvocate(prisma, { publicId, mode }, deps);
  const now = nowOf(deps);
  const start = rules.midnightOf(rules.indiaDate(now));
  const days = settings.maxAdvanceDays + 1; // today and the last bookable day
  const plan = advocate.acceptingAppointments ? await loadPlan(prisma, advocate.id, start, start + days * rules.DAY) : NOTHING;
  const dates = Array.from({ length: days }, (_, i) => rules.indiaDate(start + i * rules.DAY))
    .map((date) => ({ date, freeSlots: rules.freeSlots({ date, ...plan, now, ...limitsOf(settings) }).length }))
    .filter((d) => d.freeSlots > 0);
  return { timeZone: 'Asia/Kolkata', dates };
};

// Only a guide: the booking request checks everything again.
const getSlots = async ({ publicId, date, mode }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { settings, advocate } = await openAdvocate(prisma, { publicId, mode }, deps);
  const start = rules.midnightOf(date);
  const plan = advocate.acceptingAppointments ? await loadPlan(prisma, advocate.id, start, start + rules.DAY) : NOTHING;
  return {
    date,
    timeZone: 'Asia/Kolkata',
    consultationFee: Number(advocate.consultationFee).toFixed(2),
    currency: 'INR',
    slots: rules.freeSlots({ date, ...plan, now: nowOf(deps), ...limitsOf(settings) }),
  };
};

module.exports = { getWeek, saveWeek, listTimeOff, addTimeOff, removeTimeOff, activeAppointments, findFreeSlot, getDates, getSlots };
