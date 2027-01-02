// Appointment times (design section 5). Pure functions, no database.
// Weekly hours are India time; everything returned is UTC. India has no daylight saving time.
//
// Booking checks the chosen time with freeSlots() again, inside its transaction and after
// locking the advocate's profile row.
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const INDIA = 330 * MINUTE;
const MAX_SLOT_MINUTES = 120;
const ACTIVE_STATUSES = ['PENDING', 'CONFIRMED'];

const minuteOf = (text) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5));
const clock = (minute) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

const indiaDate = (time) => new Date(new Date(time).getTime() + INDIA).toISOString().slice(0, 10);
const midnightOf = (date) => Date.parse(`${date}T00:00:00.000Z`) - INDIA;
const weekdayOf = (date) => new Date(`${date}T00:00:00.000Z`).getUTCDay();

// Touching is not overlapping: one may start exactly when the other ends.
const overlaps = (aStart, aEnd, bStart, bEnd) => aStart < bEnd && bStart < aEnd;

// ranges: [{ weekday, start, end }] in minutes. The first two that overlap, or null.
const findOverlap = (ranges) => {
  const sorted = [...ranges].sort((a, b) => a.weekday - b.weekday || a.start - b.start || a.end - b.end);
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].weekday === sorted[i - 1].weekday && sorted[i].start < sorted[i - 1].end) return [sorted[i - 1], sorted[i]];
  }
  return null;
};

// The real period of an appointment. Without an end (older data) the longest slot is assumed.
const periodOf = (a) => {
  const start = new Date(a.appointmentAt).getTime();
  return { start, end: a.endsAt ? new Date(a.endsAt).getTime() : start + MAX_SLOT_MINUTES * MINUTE };
};

// Free slots of one India date, in order. No weekly hours means no slots.
//   ranges       [{ weekday, start, end, slotMinutes }] in minutes
//   timeOff      [{ startsAt, endsAt }]
//   appointments [{ appointmentAt, endsAt, status }]
const freeSlots = ({ date, ranges, timeOff = [], appointments = [], now, minLeadMinutes, maxAdvanceDays }) => {
  const midnight = midnightOf(date);
  const weekday = weekdayOf(date);
  const earliest = new Date(now).getTime() + minLeadMinutes * MINUTE;
  if (date > indiaDate(new Date(now).getTime() + maxAdvanceDays * DAY)) return [];
  const busy = [
    ...timeOff.map((t) => ({ start: new Date(t.startsAt).getTime(), end: new Date(t.endsAt).getTime() })),
    ...appointments.filter((a) => ACTIVE_STATUSES.includes(a.status)).map(periodOf),
  ];
  const slots = [];
  for (const range of ranges.filter((r) => r.weekday === weekday).sort((a, b) => a.start - b.start)) {
    for (let minute = range.start; minute + range.slotMinutes <= range.end; minute += range.slotMinutes) {
      const start = midnight + minute * MINUTE;
      const end = start + range.slotMinutes * MINUTE;
      if (start >= earliest && !busy.some((b) => overlaps(start, end, b.start, b.end))) {
        slots.push({ startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString() });
      }
    }
  }
  return slots;
};

module.exports = { MINUTE, DAY, MAX_SLOT_MINUTES, ACTIVE_STATUSES, minuteOf, clock, indiaDate, midnightOf, overlaps, findOverlap, periodOf, freeSlots };
