// Plain formatting for numbers people read. Bundled into the worker as well.
import * as MINI from "@mini/types/appIds";
import { NOT_FROM_MINI, appNameFromId, isMiniAppId, tidyAppId } from "@mini/types/appNames";

const UNITS = ["B", "KB", "MB", "GB", "TB"];

/** `0 B`, `812 KB`, `1.4 MB`, `12 MB`, `2.31 GB`: three significant figures, 1024-based. */
export function bytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  let i = 0;
  let v = n;
  while (v >= 1024 && i < UNITS.length - 1) { v /= 1024; i++; }
  // 1023.6 KB would print as "1024 KB": step up so it reads "1 MB".
  if (Math.round(v) >= 1024 && i < UNITS.length - 1) { v /= 1024; i++; }
  if (i === 0) return `${Math.round(v)} B`;
  const digits = v >= 100 ? 0 : v >= 10 ? 1 : 2;
  let s = v.toFixed(digits);
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return `${s} ${UNITS[i]}`;
}

/** Percent of one core: `0.4%`, `12%`, `240%`. */
export function cpu(p: number): string {
  if (!Number.isFinite(p) || p <= 0) return "0%";
  return p < 10 ? `${p.toFixed(1)}%` : `${Math.round(p)}%`;
}

/** A part of a whole, as a person would say it: `under 1%`, `2%`. */
export function share(part: number, whole: number): string {
  const p = whole > 0 && Number.isFinite(part) ? (part / whole) * 100 : 0;
  return p <= 0 ? "0%" : p < 1 ? "under 1%" : `${Math.round(p)}%`;
}

/** `45 s`, `3 min`, `2 h 5 min`, `3 d 4 h`. */
export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}

/** `2:02:09 PM`, on the reader's own clock, as everywhere else in Mini. `seconds`: false for a time of day. */
export function clock(t: number, seconds = true): string {
  return new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}) }).replace(/[\u2009\u202f\u00a0]/g, " ");
}

/** When a reading was taken: `2:02:09 PM`, or with the day when that is over (`Dec 30, 2:02:09 PM`), as on a page that was paused or got no answer overnight. */
export function readAt(t: number, now: number): string {
  const d = new Date(t);
  return d.toDateString() === new Date(now).toDateString() ? clock(t) : `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${clock(t)}`;
}

/** `just now`, `40 s ago`, `5 min ago`. */
export function ago(t: number, now: number): string {
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 5) return "just now";
  return `${duration(s * 1000)} ago`;
}

/** `1 process`, `3 processes`. */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The names of Mini's own apps, which nobody else's may pass for. */
const MINIS: ReadonlySet<string> = new Set(Object.values(MINI).map(appNameFromId));

/** What an app is called, from its id: Mini's own by their names, another's by the last part (`dev.acme.maps` is "Maps"), marked when that is also one of Mini's. */
export function appName(id: string | null | undefined): string {
  if (!id) return "";
  if (id === MINI.engineChromium) return "Chromium engine";
  if (isMiniAppId(id)) return appNameFromId(id);
  const name = tidyAppId(id);
  return MINIS.has(name) ? `${name} ${NOT_FROM_MINI}` : name;
}

/** "2 seconds" -> 2000. The host never samples faster than once a second, whatever is asked. */
export const refreshMs = (v: unknown) => Math.max(1000, (parseInt(String(v), 10) || 2) * 1000);
