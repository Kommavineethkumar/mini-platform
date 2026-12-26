// How long a run or a step took, and the day it was, as "Run history" says them. Pure.
import { MONTHS, sayDate } from "@mini/sdk/days";
import { localParts } from "./core";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "0.4 s", "12 s", "2 min 5 s". */
export function tookWords(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  if (s < 0.1) return "under 0.1 s";
  if (s < 9.95) return `${s.toFixed(1)} s`;
  const whole = Math.round(s);
  if (whole < 60) return `${whole} s`;
  const min = Math.floor(whole / 60), left = whole % 60;
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : left ? `${min} min ${left} s` : `${min} min`;
}

/** "Today", "Yesterday", "Monday 21 December". */
export function dayOfRun(at: number, tz: number, now: number): string {
  const p = localParts(at, tz), t = localParts(now, tz);
  const days = Math.round((Date.UTC(t.y, t.m - 1, t.d) - Date.UTC(p.y, p.m - 1, p.d)) / 86_400_000);
  if (days <= 0) return "Today";
  return days === 1 ? "Yesterday" : sayDate(p.d, MONTHS[p.m - 1] ?? "", p.y !== t.y ? p.y : undefined, DAY_NAMES[p.wd]);
}

/** What a run usually takes: the middle one of those that worked. */
export function usually(took: readonly number[]): number | undefined {
  const all = [...took].sort((a, b) => a - b);
  return all.length ? all[Math.floor(all.length / 2)] : undefined;
}
