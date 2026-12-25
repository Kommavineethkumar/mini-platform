// Small formatting helpers (pure, unit tested).
// Round two hundred and eighty-nine: `clock` and `dayHeading` write from one formatter each, made on first use and kept
// (`dateWords`, as the Trust ledger's own dates since round two hundred and eighty), in exactly the words they wrote before.
// Each `toLocale…String` with options builds a new formatter, and an app's Agents in this app list (AppAgentTouch.tsx) writes up
// to four of these dates for each of its yeses on every draw: 300 yeses took about 40 to 130 ms a draw for their dates alone.
import { dateWords } from "../../state/dateWords";

/** Countdown for a request: "14:52", "1:02:10", or "Expired". */
export function formatCountdown(expiresAt: number, now: number): string {
  const s = Math.floor((expiresAt - now) / 1000);
  if (s <= 0) return "Expired";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}

/** "expires in 15 min", "expires in 40 s", "expired". */
export function expiresIn(expiresAt: number, now: number): string {
  const s = Math.round((expiresAt - now) / 1000);
  if (s <= 0) return "expired";
  if (s < 60) return `expires in ${s} s`;
  // 59 min 30 s and up rounds to 60 min; say it in hours instead (never "expires in 60 min").
  if (Math.round(s / 60) < 60) return `expires in ${Math.round(s / 60)} min`;
  return `expires in ${Math.round(s / 3600)} h`;
}

export function bytes(n?: number): string {
  if (n === undefined || n === null || Number.isNaN(n)) return "Unknown";
  if (n < 1024) return `${n} B`;
  // Step up a unit where rounding would reach 1024 (1,048,575 bytes is "1.0 MB", never "1024 KB").
  if (n < 1024 * 1024 - 512) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  if (n < 1024 ** 3 - 512 * 1024) return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

const clockWords = dateWords({ hour: "numeric", minute: "2-digit" }, true);
/** "2:05 PM", or "14:05" where a day has 24 hours, as `toLocaleTimeString` with these options writes it (round 289: from one kept formatter). */
export function clock(ms: number): string {
  return clockWords(ms);
}

export function sameDay(a: number, b: number): boolean {
  const x = new Date(a), y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}

const headingDay = dateWords({ weekday: "short", day: "numeric", month: "short" });
/** Group heading for a timestamp: Today, Yesterday, or "Mon 3 Nov". */
export function dayHeading(ms: number, now = Date.now()): string {
  if (sameDay(ms, now)) return "Today";
  // The calendar day before today, not 24 hours back: after a 23-hour day (clocks forward) those differ just after midnight.
  const before = new Date(now);
  before.setDate(before.getDate() - 1);
  if (sameDay(ms, before.getTime())) return "Yesterday";
  return headingDay(ms);
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "dev.mini.browser" -> "Browser" (fallback label when no manifest name is known). */
export function humanizeId(id: string): string {
  const last = id.split(".").pop() ?? id;
  return last.replace(/[-_]/g, " ").replace(/^./, (c) => c.toUpperCase());
}

const FULL_TIME: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "medium" };
let fullWords: Intl.DateTimeFormat | undefined;
/**
 * "14 Dec 2026, 09:41:07", as `toLocaleString` with these options writes it. Round two hundred and ninety-two: from one formatter,
 * made on first use and kept, as `clock` and `dayHeading` are; Activity writes it for every row it draws (the Time column's title),
 * and `toLocaleString` with options builds a new formatter on every call (about 56 ms for 1,000 rows). A number that is not a time,
 * or is past the last day a Date can hold, is written as `toLocaleString` writes it ("Invalid Date").
 */
export function fullTime(ms: number): string {
  if (!(Math.abs(ms) <= 8.64e15)) return new Date(ms).toLocaleString(undefined, FULL_TIME);
  fullWords ??= new Intl.DateTimeFormat(undefined, FULL_TIME);
  return fullWords.format(ms);
}
