// "Daily summary" (Routines, More): a person with many routines is told once a day about the runs that went well, in one
// message with a line each. A run that needs them (it failed, waits, or was not allowed) still tells them at once, and so does
// a routine they marked so. Off until the person turns it on. What is gathered is kept a row per routine, so two runs that end
// together never write over each other. Pure: worker.ts and dailySummaryRun.ts do the rest, ui/DailySummary.tsx shows it.
import { type Routine, type RunRecord, type ScheduleForm, FIRE_ACTION, hostSchedule, runFailed, validZone, validateSchedule } from "./core";

/** When the person is told, on their own clock. Its being there is what "on" means. */
export interface DailySummary { at: string; tzOffsetMinutes: number; timeZone?: string }

/** Where the choice is kept, where the last one's time is, the rows gathered since, and the host's schedule entry. */
export const SUMMARY = { key: "daily-summary", sent: "daily-summary:sent", row: "summed:", entry: "daily-summary" } as const;
export const SUMMARY_AT = "18:00";
const DAY_MS = 86_400_000;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const count = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : 0);

export function readSummary(raw: unknown): DailySummary | null {
  if (!isRecord(raw) || typeof raw.at !== "string") return null;
  const tz = raw.tzOffsetMinutes;
  const s: DailySummary = { at: raw.at, tzOffsetMinutes: typeof tz === "number" && Math.abs(tz) <= 840 ? tz : 0, ...(validZone(raw.timeZone) ? { timeZone: raw.timeZone } : {}) };
  return validateSchedule(formOf(s)) ? null : s;
}

export const formOf = (s: DailySummary): ScheduleForm => ({ kind: "daily", at: s.at, ...(s.timeZone ? { timeZone: s.timeZone } : {}) });

/** What the host is asked to run: this app's own firing action, which knows the summary by `summary` (worker.ts). */
export function summaryEntry(s: DailySummary, from: number): Record<string, unknown> {
  const plan = hostSchedule(formOf(s), s.tzOffsetMinutes, from);
  return { id: SUMMARY.entry, ...plan.args, catchUp: true, tzOffsetMinutes: plan.tzOffsetMinutes, action: FIRE_ACTION, input: { routineId: SUMMARY.entry, summary: true }, label: "Daily summary of routines", enabled: true };
}

// ---------------------------------------------------------------- what is told at once

/** The run finished: all of it, or as much as it was told it may leave out. */
export const finishedWell = (rec: RunRecord): boolean =>
  rec.status === "ok" || rec.status === "handoff" || (rec.status === "partial" && !runFailed(rec) && rec.steps.some((s) => s.passedOver || s.times));

/** Does this run need the person, so that it is told at once whatever they chose? */
export const needsPerson = (rec: RunRecord): boolean => !finishedWell(rec) || rec.status === "handoff" || rec.waits === true;

/** Does this routine tell the person when it went well? Only then is there something to gather. */
export const saysWhenWell = (r: Pick<Routine, "notify">): boolean => r.notify === "toast" || r.notify === "island";
/** Is this routine's good news gathered? Not when the person wants it at once. */
export const inSummary = (r: Pick<Routine, "notify" | "tell">): boolean => saysWhenWell(r) && r.tell !== "now";

// ---------------------------------------------------------------- gathering

/** What one routine did since the last summary: runs that went well, runs that did not, and the latest good one's words. */
export interface SummedRow { routineId: string; label: string; ok: number; bad: number; last: string; from: number; at: number }

export function readRow(raw: unknown): SummedRow | null {
  if (!isRecord(raw) || typeof raw.routineId !== "string" || typeof raw.at !== "number" || typeof raw.from !== "number") return null;
  return { routineId: raw.routineId, label: String(raw.label ?? ""), ok: count(raw.ok), bad: count(raw.bad), last: typeof raw.last === "string" ? raw.last : "", from: raw.from, at: raw.at };
}

/** The routine's row with this run in it; `said` is what it did, in words. A row from before the last summary was told then, so counting starts again. */
export function addRun(was: SummedRow | null, rec: RunRecord, said: string, routine: Pick<Routine, "id" | "label">, sentAt: number, now: number): SummedRow {
  const had = was && was.from > sentAt ? was : { ok: 0, bad: 0, last: "", from: now };
  const good = !needsPerson(rec);
  return { routineId: routine.id, label: routine.label, ok: had.ok + (good ? 1 : 0), bad: had.bad + (good ? 0 : 1), last: good ? oneLine(said, 160) : had.last, from: had.from, at: now };
}

const oneLine = (s: string, max: number): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t; };
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** The host takes 500 characters; a message also has to be read at a glance. */
const TEXT_MAX = 480, LINES_MAX = 8, LINE_MAX = 90;

/**
 * The message: how many ran, then a line for each. Null when nothing went well: whatever went wrong was told when it did,
 * and here it is only counted, so that a good number does not hide it.
 */
export function summaryText(rows: readonly SummedRow[]): string | null {
  const good = rows.filter((r) => r.ok > 0).sort((a, b) => a.at - b.at || a.label.localeCompare(b.label));
  if (!good.length) return null;
  const bad = rows.reduce((n, r) => n + r.bad, 0);
  const head = `Daily summary: ${plural(good.length, "routine")} ran`;
  const tail = bad ? [`${plural(bad, "run")} did not finish. You were told at the time.`] : [];
  const lines: string[] = [];
  const length = (more: string[]) => [head, ...lines, ...more, ...tail].join("\n").length;
  for (const r of good) {
    const line = oneLine(`${r.label || "Routine"}: ${r.ok > 1 ? `${r.ok} times. ` : ""}${r.last}`, LINE_MAX);
    if (lines.length === LINES_MAX || length([line, "and 99 more"]) > TEXT_MAX) break;
    lines.push(line);
  }
  const left = good.length - lines.length;
  return [head, ...lines, ...(left ? [`and ${left} more`] : []), ...tail].join("\n");
}

// ---------------------------------------------------------------- the runs of a summary

/** From when a summary counts: the one before it, or a day when there was none lately. Its message hands it to the Routines tab. */
export const sinceOf = (sentAt: number, now: number): number => (sentAt > 0 && sentAt < now && now - sentAt <= 7 * DAY_MS ? sentAt : now - DAY_MS);

/** The same as a link brings it, checked: a time of the last eight days; undefined for anything else. */
export const readSince = (raw: unknown, now: number): number | undefined =>
  typeof raw === "number" && Number.isFinite(raw) && raw < now && raw >= now - 8 * DAY_MS ? raw : undefined;
