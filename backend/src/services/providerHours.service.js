// Working hours of a provider (table provider_working_hours) and the start times a
// customer can still choose. All times of day are India time.
//
//   * No rows: bookable at any time (nothing changes for providers who set nothing).
//   * Rows: a booking may start from `start` and before `end` of that weekday; a weekday
//     without a row is a day off.
// Checked when a customer books or moves a booking, not when a provider accepts one.
const ApiError = require('../utils/ApiError');
const { getPrisma } = require('../config/prisma');
const { getProviderProfile } = require('./providerListing.service');
const rules = require('./serviceBooking.rules');

const MINUTE = 60 * 1000;
const DAY_MINUTES = 24 * 60;
const IST_OFFSET_MS = 330 * MINUTE;

// { weekday, minute } in India time (India has no daylight saving time).
const indiaTime = (date) => {
  const d = new Date(new Date(date).getTime() + IST_OFFSET_MS);
  return { weekday: d.getUTCDay(), minute: d.getUTCHours() * 60 + d.getUTCMinutes() };
};
const clock = (minute) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

const loadRows = (prisma, providerId) => prisma.providerWorkingHour.findMany({ where: { providerId }, orderBy: { weekday: 'asc' } });
const toView = (rows) => ({
  timeZone: 'Asia/Kolkata',
  anyTime: rows.length === 0,
  days: rows.map((r) => ({ weekday: r.weekday, start: clock(r.startMinute), end: clock(r.endMinute) })),
});

// The bookable minutes of a weekday: { start, end }, or null on a day off.
const windowFor = (rows, weekday) => {
  if (!rows.length) return { start: 0, end: DAY_MINUTES };
  const row = rows.find((r) => r.weekday === weekday);
  return row ? { start: row.startMinute, end: row.endMinute } : null;
};

const getOwn = async ({ userId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const profile = await getProviderProfile(prisma, userId);
  return toView(await loadRows(prisma, profile.id));
};

const replaceOwn = async ({ userId, days }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const profile = await getProviderProfile(prisma, userId);
  await prisma.$transaction(async (tx) => {
    // Two saves at once run one after another; the later one wins completely.
    await tx.$queryRaw`SELECT id FROM provider_profiles WHERE id = ${profile.id} FOR UPDATE`;
    await tx.providerWorkingHour.deleteMany({ where: { providerId: profile.id } });
    if (days.length) {
      await tx.providerWorkingHour.createMany({
        data: days.map((d) => ({ providerId: profile.id, weekday: d.weekday, startMinute: d.start, endMinute: d.end })),
      });
    }
  });
  return toView(await loadRows(prisma, profile.id));
};

const assertWithinHours = async (prisma, { providerId, scheduledAt }) => {
  const { weekday, minute } = indiaTime(scheduledAt);
  const open = windowFor(await loadRows(prisma, providerId), weekday);
  if (open && minute >= open.start && minute < open.end) return;
  throw new ApiError(
    409,
    open ? `The provider takes bookings from ${clock(open.start)} to ${clock(open.end)} on this day` : 'The provider does not work on this day',
    undefined,
    'OUTSIDE_WORKING_HOURS'
  );
};

// GET /api/providers/:publicId/available-times?date=2026-12-28
const availableTimes = async ({ publicId, date }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const settings = await rules.loadBookingSettings({ ...deps, prisma });
  const user = await prisma.user.findUnique({
    where: { publicId },
    select: { status: true, deletedAt: true, providerProfile: { select: { id: true, verificationStatus: true } } },
  });
  const profile = user?.providerProfile;
  if (!profile || user.status !== 'ACTIVE' || user.deletedAt || profile.verificationStatus !== 'APPROVED') {
    throw new ApiError(404, 'Provider not found', undefined, 'PROVIDER_NOT_FOUND');
  }
  const midnight = new Date(`${date}T00:00:00+05:30`).getTime();
  const open = windowFor(await loadRows(prisma, profile.id), indiaTime(midnight).weekday);
  if (!open) return { date, dayOff: true, times: [] };

  const slot = settings.slotMinutes * MINUTE;
  const busy = slot
    ? await prisma.serviceBooking.findMany({
        where: {
          providerId: profile.id,
          status: { in: ['ACCEPTED', 'IN_PROGRESS'] },
          scheduledAt: { gt: new Date(midnight - slot), lt: new Date(midnight + DAY_MINUTES * MINUTE + slot) },
        },
        select: { scheduledAt: true },
      })
    : [];
  const earliest = now.getTime() + settings.minLeadMinutes * MINUTE;
  const latest = now.getTime() + settings.maxAdvanceDays * DAY_MINUTES * MINUTE;
  const times = [];
  for (let minute = open.start; minute < open.end; minute += settings.slotMinutes || 60) {
    const t = midnight + minute * MINUTE;
    const free = t >= earliest && t <= latest && busy.every((b) => Math.abs(new Date(b.scheduledAt).getTime() - t) >= slot);
    if (free) times.push(new Date(t).toISOString());
  }
  return { date, dayOff: false, times };
};

module.exports = { getOwn, replaceOwn, assertWithinHours, availableTimes, indiaTime };
