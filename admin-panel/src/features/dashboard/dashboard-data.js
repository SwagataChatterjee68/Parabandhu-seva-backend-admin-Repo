/**
 * Pure helpers that turn dashboard API responses into what the UI shows.
 *
 * Every statistic, total and amount is calculated by the backend in SQL. These
 * helpers only FORMAT values and RESHAPE them for charts (rename fields, merge
 * series that share a date, choose which currency to plot). They never add,
 * subtract or count anything, and they never invent a value: a missing section
 * stays missing.
 */
import { PRIMARY_CURRENCY } from "@/constants/dashboard";

const countFormatter = new Intl.NumberFormat("en-IN");

/** 1234567 -> "12,34,567" (Indian digit grouping). */
export function formatCount(value) {
  return countFormatter.format(value);
}

/**
 * Formats a DECIMAL string from the API ("1250.50") as money.
 * Conversion to a number happens only here, for display.
 */
export function formatMoney(amount, currency) {
  const number = Number(amount);
  if (!Number.isFinite(number)) return "—";
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(number);
  } catch {
    // Unknown currency code: show the code instead of guessing a symbol.
    return `${currency} ${number.toFixed(2)}`;
  }
}

/** Puts the platform's primary currency (INR) first, keeping the backend order otherwise. */
export function orderByPrimaryCurrency(items, getCurrency = (item) => item.currency) {
  return [...items].sort((a, b) => Number(getCurrency(b) === PRIMARY_CURRENCY) - Number(getCurrency(a) === PRIMARY_CURRENCY));
}

/** The currency to plot: INR when present, otherwise the first one the backend reported, else null. */
export function chartCurrency(currencies = []) {
  if (currencies.includes(PRIMARY_CURRENCY)) return PRIMARY_CURRENCY;
  return currencies[0] ?? null;
}

const dayFormatter = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

/**
 * "2026-12-07" -> "7 Dec". The API sends calendar days (already in the reporting
 * time zone), so they are formatted as plain dates, never shifted by the browser's zone.
 */
export function formatDay(date) {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? date : dayFormatter.format(parsed);
}

/** Count series -> chart rows. */
export function toCountRows(series) {
  return (series?.points ?? []).map((p) => ({ date: p.date, label: formatDay(p.date), count: p.count }));
}

/**
 * Shopping and food order series -> one row per day with a value for each
 * series the admin may see. A series the admin may not see is left out
 * entirely (it is NOT drawn as zero).
 */
export function toOrderRows(shoppingOrders, foodOrders) {
  const rows = new Map();
  const add = (series, field) => {
    for (const p of series?.points ?? []) {
      if (!rows.has(p.date)) rows.set(p.date, { date: p.date, label: formatDay(p.date) });
      rows.get(p.date)[field] = p.count;
    }
  };
  add(shoppingOrders, "shopping");
  add(foodOrders, "food");
  return [...rows.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * Money series -> chart rows for ONE currency. Amounts of different currencies
 * are never mixed on the same axis. `count` is copied when the series has one.
 */
export function toAmountRows(series, currency) {
  if (!series || !currency) return [];
  return series.points.map((p) => ({
    date: p.date,
    label: formatDay(p.date),
    amount: Number(p.amounts?.[currency] ?? 0),
    ...(p.count !== undefined ? { count: p.count } : {}),
  }));
}

/** True when a series exists but the period has nothing in it (show an empty state, not a flat line). */
export function isEmptySeries(series) {
  if (!series) return true;
  if (typeof series.total === "number") return series.total === 0;
  return (series.totals ?? []).length === 0;
}

/** "ROLE_REQUEST_APPROVED" -> "Role request approved" */
export function humanizeAction(action) {
  const text = String(action ?? "").toLowerCase().replace(/_/g, " ").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "Unknown action";
}

const dateTimeFormatter = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** ISO timestamp -> "7 Dec, 5:51 pm" in the admin's own time zone. */
export function formatDateTime(iso) {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? "" : dateTimeFormatter.format(parsed);
}
