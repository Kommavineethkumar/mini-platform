// The words and numbers of command insights. Pure.
import { took } from "../cmdStatus";
import { type Bar, type Command, type Outcome, type Period, outcome } from "./model";
import type { Run } from "./record";

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export const PERIODS: { value: Period; label: string }[] = [{ value: "today", label: "Today" }, { value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }];
export const RESULTS = [{ value: "any", label: "Any result" }, { value: "ok", label: "Worked" }, { value: "failed", label: "Failed" }, { value: "stopped", label: "Stopped" }] as const;
export const OUTCOME: Record<Outcome, { word: string; icon: "check" | "danger" | "stop" }> = { ok: { word: "Worked", icon: "check" }, failed: { word: "Failed", icon: "danger" }, stopped: { word: "Stopped", icon: "stop" } };

const day = (ms: number, week = false) => new Date(ms).toLocaleDateString(undefined, { ...(week ? { weekday: "short" as const } : {}), day: "numeric", month: "short" });
/** A bar's day, or the first and last day of its week. */
export const spanName = (b: Pick<Bar, "from" | "to">): string => { const last = b.to - 1; return day(b.from) === day(last) ? day(b.from, true) : `${day(b.from)} to ${day(last)}`; };
export const spanTick = (b: Pick<Bar, "from">): string => day(b.from);
const clock = (hour: number) => new Date(2026, 0, 1, hour).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
export const hourName = (hour: number): string => `${clock(hour)} to ${clock((hour + 1) % 24)}`;
export const hourTick = clock;
/** For under a chart, where there is little room: "6 PM", "18". */
export const hourShort = (hour: number): string => new Date(2026, 0, 1, hour).toLocaleTimeString(undefined, { hour: "numeric" });
/** "14 commands, 2 failed", or "None". */
export const tallyWords = (b: { count: number; failed: number }): string => (b.count ? `${plural(b.count, "command")}${b.failed ? `, ${b.failed} failed` : ""}` : "None");
export const share = (part: number, all: number): string => { const p = (100 * part) / all; return p > 0 && p < 1 ? "under 1%" : `${Math.round(p)}%`; };
export const failedWords = (c: Command): string => (c.failed ? `${c.failed} failed` : "");

/** "22 Dec, 14:05", with today's by the time alone. */
export const whenRan = (ms: number, now: number): string => {
  const d = new Date(ms), time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date(now).toDateString() ? `Today, ${time}` : `${day(ms)}, ${time}`;
};
export const runWords = (r: Run): string => `${OUTCOME[outcome(r)].word}${r.ms === null ? "" : `, ${took(r.ms)}`}`;
