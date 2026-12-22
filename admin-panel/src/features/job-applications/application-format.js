// Helpers for the Job Applications page. All days are India time (Asia/Kolkata),
// the same days the backend uses for the from / to filter.

const TZ = "Asia/Kolkata";
const APPLICATION_STATUSES = ["APPLIED", "SHORTLISTED", "INTERVIEW", "SELECTED", "REJECTED", "WITHDRAWN"];
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "YYYY-MM-DD" of a moment, in India time. */
export function istDayKey(value) {
  const d = value instanceof Date ? value : new Date(value);
  return d.toLocaleDateString("en-CA", { timeZone: TZ }); // en-CA = YYYY-MM-DD
}

/** Heading for a day group, e.g. "Today", "Yesterday" or "Thu, 17 Dec 2026". */
export function formatDayHeading(dayKey, now = new Date()) {
  if (dayKey === istDayKey(now)) return "Today";
  if (dayKey === istDayKey(new Date(now.getTime() - 86400000))) return "Yesterday";
  return new Date(`${dayKey}T12:00:00+05:30`).toLocaleDateString("en-IN", { timeZone: TZ, weekday: "short", day: "2-digit", month: "short", year: "numeric" });
}

/** Time of day in India time, e.g. "11:00 am". */
export function formatTime(value) {
  return new Date(value).toLocaleTimeString("en-IN", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
}

/** Groups applications (already newest first) into [{ day, items }]. */
export function groupByDay(items) {
  const groups = [];
  for (const item of items) {
    const day = istDayKey(item.appliedAt);
    const last = groups.at(-1);
    if (last && last.day === day) last.items.push(item);
    else groups.push({ day, items: [item] });
  }
  return groups;
}

/** Day key N days before today (India time). */
export function daysAgo(n, now = new Date()) {
  return istDayKey(new Date(now.getTime() - n * 86400000));
}

export function readApplicationFilters(sp) {
  const day = (key) => (DAY_RE.test(sp.get(key) || "") ? sp.get(key) : "");
  const status = sp.get("status") || "";
  const job = sp.get("job") || "";
  return {
    q: sp.get("q") || "",
    status: APPLICATION_STATUSES.includes(status) ? status : "",
    job: UUID_RE.test(job) ? job : "",
    from: day("from"),
    to: day("to"),
    page: Math.max(1, Number.parseInt(sp.get("page") || "1", 10) || 1),
    pageSize: Math.min(100, Math.max(1, Number.parseInt(sp.get("pageSize") || "20", 10) || 20)),
  };
}

export function toApplicationQuery(f) {
  const q = { page: f.page, pageSize: f.pageSize };
  if (f.q.trim()) q.q = f.q.trim();
  if (f.status) q.status = f.status;
  if (f.job) q.jobPublicId = f.job;
  if (f.from) q.from = f.from;
  if (f.to) q.to = f.to;
  return q;
}
