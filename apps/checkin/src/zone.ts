// Clocks of a time zone, from Intl alone: what the wall clock says there at an instant, and the instant a wall-clock time happens.
// Imports nothing. The weekly check (projectcheck.ts) and the check-in days (checkinDays.ts) count with it.
const fmtCache = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = fmtCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    fmtCache.set(timeZone, f);
  }
  return f;
}
export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz.trim() || tz.length > 64) return false;
  try { formatter(tz); return true; } catch { return false; }
}
export interface Wall { y: number; m: number; d: number; hh: number; mm: number }
/** The wall clock in `timeZone` at `at`. */
export function wallClock(at: number, timeZone: string): Wall {
  const parts = formatter(timeZone).formatToParts(at);
  const n = (t: string) => Number(parts.find(x => x.type === t)?.value);
  return { y: n("year"), m: n("month"), d: n("day"), hh: n("hour") % 24, mm: n("minute") };
}
/** Minutes `timeZone` is ahead of UTC at `at`. */
export function zoneOffsetMinutes(timeZone: string, at: number): number {
  const w = wallClock(at, timeZone);
  const s = Number(formatter(timeZone).formatToParts(at).find(x => x.type === "second")?.value ?? 0);
  return Math.round((Date.UTC(w.y, w.m - 1, w.d, w.hh, w.mm, s) - Math.floor(at / 1000) * 1000) / 60_000);
}
/**
 * The instant a wall-clock time happens in `timeZone`. A time skipped by a spring-forward jump happens as the clock
 * jumps (02:30 on the jump night runs at 03:30 local, the same instant as 01:30 + 1 h). A time repeated by a fall-back
 * happens the first time.
 */
export function zonedInstant(y: number, m: number, d: number, hh: number, mm: number, timeZone: string): number {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  // Try the offsets just before and just after: the earlier valid one wins (fall-back), none valid means skipped.
  const offsets = [zoneOffsetMinutes(timeZone, guess - 12 * 3600_000), zoneOffsetMinutes(timeZone, guess + 12 * 3600_000)];
  const candidates = [...new Set(offsets)].map(o => guess - o * 60_000).filter(t => { const w = wallClock(t, timeZone); return w.y === y && w.m === m && w.d === d && w.hh === hh && w.mm === mm; });
  if (candidates.length) return Math.min(...candidates);
  // Skipped: use the offset in force before the jump, which lands just after it.
  return guess - offsets[0]! * 60_000;
}
