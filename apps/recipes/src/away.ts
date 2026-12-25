// "Since you last looked" on top of the Routines tab (ui/Away.tsx draws it): what ran by itself since the person last had the
// tab open, how it went and what it changed, a line per routine. From the runs each routine already keeps. Pure.
import { type Routine, type RunFailure, type RunRecord, MAX_HISTORY, localParts, runFailure } from "./core";
import type { DidStep, RunDid } from "./runDid";
import { namesOf } from "./runDid";
import { maskSecrets } from "./readable";
import { plainWhy } from "./whyFailed";
import { WATCH_PAGE } from "./watchPage";

export type AwayRoutine = Pick<Routine, "id" | "label" | "enabled"> & { history: RunRecord[] };

export interface AwayRow<R extends AwayRoutine = AwayRoutine> {
  routine: R;
  /** Its runs that started by themselves since then, newest first. */
  runs: RunRecord[];
  /** Every run it keeps is one of them, so there may have been more. */
  more: boolean;
  /** Why its latest run did not finish. Absent once a later run did, whoever started that one. */
  failed?: RunFailure;
}

export interface Away<R extends AwayRoutine = AwayRoutine> {
  /** What needs a look first, then the latest to run first. */
  rows: AwayRow<R>[];
  runs: number;
  more: boolean;
  look: number;
  /** When the last of these runs ended: what has been seen once this was on screen. */
  upTo: number;
}

/** The first time there is no "last time": the day before is what it tells. */
export const FIRST_LOOK_MS = 24 * 3_600_000;

/** A run on its schedule or for its event. One left out on purpose (skipped, held for Focus) did nothing to tell, and one that waits for an answer is not over: its row asks. */
export const byItself = (r: Pick<RunRecord, "via" | "event" | "status">): boolean => (r.via === "schedule" || !!r.event) && r.status !== "skipped" && r.status !== "waiting";
/** A run is news from when it ended: one that was going when the person looked is told the next time. */
export const endOf = (r: Pick<RunRecord, "at" | "durationMs">): number => r.at + Math.max(0, r.durationMs);

/** Null on a quiet day: nothing ran by itself since. */
export function awaySince<R extends AwayRoutine>(routines: readonly R[], since: number): Away<R> | null {
  const rows = routines.flatMap((routine): AwayRow<R>[] => {
    const runs = routine.history.filter((r) => byItself(r) && endOf(r) > since);
    if (!runs.length) return [];
    const latest = routine.history.find((r) => r.status !== "skipped");
    const failed = latest && runs.includes(latest) ? runFailure(latest) : null;
    return [{ routine, runs, more: routine.history.length >= MAX_HISTORY && runs.length === routine.history.length, ...(failed ? { failed } : {}) }];
  });
  if (!rows.length) return null;
  const last = (r: AwayRow<R>) => r.runs[0]?.at ?? 0;
  rows.sort((a, b) => Number(!!b.failed) - Number(!!a.failed) || last(b) - last(a));
  return {
    rows, runs: rows.reduce((n, r) => n + r.runs.length, 0), more: rows.some((r) => r.more),
    look: rows.filter((r) => r.failed).length, upTo: Math.max(...rows.flatMap((r) => r.runs.map(endOf))),
  };
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** "Since you last looked: 5 runs, 1 needs a look". */
export function awayTitle(a: Away, first: boolean): string {
  const look = a.look ? `, ${a.look} ${a.look === 1 ? "needs" : "need"} a look` : "";
  return `${first ? "In the last day" : "Since you last looked"}: ${a.more ? "at least " : ""}${plural(a.runs, "run")}${look}`;
}

/** "Ran 5 min ago", "Ran 3 times, last 5 min ago". */
export function awayTimes(row: AwayRow, when: string): string {
  const said = /^(Just now|Yesterday)$/.test(when) ? when.toLowerCase() : when;
  return row.runs.length === 1 ? `Ran ${said}` : `Ran ${row.more ? "at least " : ""}${row.runs.length} times, last ${said}`;
}

const NAMES = 3, KINDS = 2;
const some = (list: readonly string[]): string => (list.length > NAMES ? namesOf([...list.slice(0, NAMES - 1), `${list.length - (NAMES - 1)} more`]) : namesOf(list));

/** What the steps changed, by name: "Save a note: “Standup”. Move files: “a.pdf” and “b.pdf”". A name said once, however often it changed. */
export function changedWords(changed: readonly DidStep[]): string {
  const kinds = new Map<string, Set<string>>();
  for (const c of changed) {
    const names = kinds.get(c.label) ?? new Set<string>();
    // "Add “Milk”" says its thing itself.
    if (c.name && !c.label.includes(c.name)) names.add(`“${c.name}”`);
    kinds.set(c.label, names);
  }
  const said = [...kinds].map(([label, names]) => (names.size ? `${label}: ${some([...names])}` : label));
  const left = said.length - KINDS;
  return `${[...said.slice(0, KINDS), ...(left > 0 ? [`${plural(left, "more change")}`] : [])].join(". ")}.`;
}

const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
const sentence = (t: string): string => (/[.!?…]$/.test(t) ? t : `${t}.`);

/**
 * What a routine did, or why it stopped, in a sentence or two. `did` gives what a run changed, null while the host's list of
 * actions is not known: then only how it went can be said.
 */
export function awayWords(row: AwayRow, did: (run: RunRecord) => RunDid | null): string {
  const paused = row.routine.enabled ? "" : " It is paused now.";
  if (row.failed) return `${sentence(clip(row.failed.say ?? plainWhy(maskSecrets(row.failed.reason)), 240))}${paused}`;
  const all = row.runs.map(did);
  const changed = all.flatMap((d) => d?.changed ?? []);
  const kept = changed.filter((c) => !c.undone);
  const last = row.runs[0] as RunRecord;
  const missed = row.runs.filter((r) => runFailure(r)).length;
  const how = !kept.length ? (changed.length ? "What it did was undone." : quietWords(last, all[0] ?? null)) : changedWords(kept);
  return `${how}${missed ? ` ${missed === 1 ? "One run" : `${missed} runs`} did not finish, a later one did.` : ""}${paused}`;
}

/** A run that changed nothing: what it said, when it said something. */
function quietWords(run: RunRecord, did: RunDid | null): string {
  const text = maskSecrets(run.text ?? "").replace(/\s+/g, " ").trim();
  if (text) return sentence(clip(text, 160));
  const said = plainWhy(maskSecrets(run.summary)).trim();
  if (run.recipeId === WATCH_PAGE || (said && !/^\d+\/\d+ steps? done$|^Done$/.test(said))) return sentence(clip(said, 200));
  return did ? "It worked. It changed nothing." : "It worked.";
}

/** The one thing there is to open, when it is one: with more, each is in "What it did". */
export function awayOpen(changed: readonly DidStep[]): { name: string; app: string; params: Record<string, string> } | null {
  const all = new Map(changed.flatMap((c) => (c.open && !c.undone ? [[JSON.stringify(c.open), { name: c.name ?? c.label, ...c.open }] as const] : [])));
  return all.size === 1 ? ([...all.values()][0] ?? null) : null;
}

/** The widget's line, which the Dashboard's Today shows too: "5 runs by themselves today". Empty on a quiet day. */
export function todayWords(routines: readonly { tzOffsetMinutes: number; history?: RunRecord[] }[], now: number): string {
  let n = 0, more = false;
  for (const r of routines) {
    const day = (ms: number) => { const p = localParts(ms, r.tzOffsetMinutes); return `${p.y}-${p.m}-${p.d}`; };
    const history = r.history ?? [], today = history.filter((h) => byItself(h) && day(h.at) === day(now)).length;
    n += today;
    more ||= history.length >= MAX_HISTORY && today === history.length;
  }
  return !n ? "" : `${more ? "At least " : ""}${plural(n, "run")} by ${n === 1 ? "itself" : "themselves"} today`;
}
