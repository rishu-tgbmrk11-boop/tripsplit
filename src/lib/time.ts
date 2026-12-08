/**
 * Time-zone helpers. A trip lives in one time zone (default Asia/Kolkata); every date the
 * user sees or types is wall-clock time in that zone, while the database stores UTC instants.
 * Implemented with Intl only, so it behaves the same on the server and in any browser,
 * whatever the device's own time zone is.
 */

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function dtf(tz: string) {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    dtfCache.set(tz, f);
  }
  return f;
}

export interface WallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

// Intl formatting is slow, and a big trip converts the same timestamps over and over.
const wallCache = new Map<string, WallParts>();

export function wallParts(date: Date | string, tz: string): WallParts {
  const key = typeof date === "string" ? `${tz}|${date}` : null;
  const hit = key ? wallCache.get(key) : undefined;
  if (hit) return { ...hit };
  const d = typeof date === "string" ? new Date(date) : date;
  const parts = Object.fromEntries(dtf(tz).formatToParts(d).map((p) => [p.type, p.value]));
  const out: WallParts = {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
  if (key) {
    if (wallCache.size > 20_000) wallCache.clear();
    wallCache.set(key, out);
  }
  return { ...out };
}

/** Offset of `tz` from UTC at instant `d`, in minutes (IST = +330). */
export function tzOffsetMinutes(d: Date, tz: string): number {
  const p = wallParts(d, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / 60000);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-12-08T14:30" in `tz` -> UTC ISO string. Accepts a date only ("2026-12-08" = 00:00). */
export function wallToUtcIso(wall: string, tz: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(wall);
  if (!m) throw new Error(`Bad date-time: ${wall}`);
  const [, y, mo, d, h = "00", mi = "00"] = m;
  const guess = Date.UTC(+y, +mo - 1, +d, +h, +mi);
  let off = tzOffsetMinutes(new Date(guess), tz);
  let utc = guess - off * 60000;
  const off2 = tzOffsetMinutes(new Date(utc), tz);
  if (off2 !== off) {
    off = off2;
    utc = guess - off * 60000;
  }
  return new Date(utc).toISOString();
}

/** UTC instant -> "YYYY-MM-DDTHH:mm" wall time in `tz` (for <input type="datetime-local">). */
export function utcToWall(iso: string | Date, tz: string): string {
  const p = wallParts(iso, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** UTC instant -> "YYYY-MM-DD" calendar date in `tz`. */
export function utcToDate(iso: string | Date, tz: string): string {
  return utcToWall(iso, tz).slice(0, 10);
}

/** Whole days from date a to date b ("YYYY-MM-DD"). */
export function daysBetween(a: string, b: string): number {
  const ta = Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10));
  const tb = Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10));
  return Math.round((tb - ta) / 86400000);
}

export function addDays(date: string, n: number): string {
  const t = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Trip day number (Day 1 = start date) of an instant. Can be < 1 or > trip length. */
export function tripDayOf(iso: string, startDate: string, tz: string): number {
  return daysBetween(startDate, utcToDate(iso, tz)) + 1;
}

const dateFmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string, opts: Intl.DateTimeFormatOptions, key: string) {
  const k = `${tz}|${key}`;
  let f = dateFmtCache.get(k);
  if (!f) {
    f = new Intl.DateTimeFormat("en-IN", { timeZone: tz, ...opts });
    dateFmtCache.set(k, f);
  }
  return f;
}

/** "8 Dec, 2:30 pm" */
export function formatDateTime(iso: string, tz: string): string {
  return fmt(tz, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }, "dt").format(new Date(iso));
}
/** "Tue, 8 Dec" */
export function formatDay(iso: string, tz: string): string {
  return fmt(tz, { weekday: "short", day: "numeric", month: "short" }, "day").format(new Date(iso));
}
/** "2:30 pm" */
export function formatTime(iso: string, tz: string): string {
  return fmt(tz, { hour: "numeric", minute: "2-digit", hour12: true }, "time").format(new Date(iso));
}
/** "8 Dec 2026" for a plain date string. */
export function formatPlainDate(date: string, opts: { weekday?: boolean; year?: boolean } = {}): string {
  return fmt(
    "UTC",
    { day: "numeric", month: "short", ...(opts.year ? { year: "numeric" } : {}), ...(opts.weekday ? { weekday: "short" } : {}) },
    `pd${opts.weekday ? 1 : 0}${opts.year ? 1 : 0}`,
  ).format(new Date(`${date}T00:00:00Z`));
}

export function relativeTime(iso: string, now = Date.now()): string {
  const s = Math.round((now - new Date(iso).getTime()) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return `${d}d ago`;
}

/** Human duration from minutes: 90 -> "1h 30m", 2880 -> "2d". */
export function formatDuration(mins: number): string {
  if (!Number.isFinite(mins) || mins <= 0) return "";
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = Math.round(mins % 60);
  const parts: string[] = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  if (m && !d) parts.push(`${m}m`);
  return parts.join(" ") || "0m";
}
