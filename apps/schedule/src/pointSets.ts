// "Points to start from" (Labs, `labsPointSets`, off by default): a short agenda for the kind of event it is, and sets of points the person
// kept from a meeting of theirs, to begin another one with. They go into the box where points are typed, so nothing is on the event
// before the person adds it. Kept on this device and read by nobody else. Pure. StartFrom.tsx draws it.
import type { EventKind } from "./model";
import { AGENDA_MAX, PASTE_MAX, POINT_MAX, cut, oneLine } from "./talk";

export interface PointSet { id: string; name: string; lines: readonly string[]; at: number }
export const SETS_KEY = "schedule.pointsets.v1";
/** The most sets that are kept: past that, the one kept longest ago goes. */
export const SETS_MAX = 12;
export const SET_NAME_MAX = 60;
/** The most lines one set holds: what one paste takes. */
export const SET_LINES_MAX = Math.min(PASTE_MAX, AGENDA_MAX);

const STARTS: Record<EventKind | "two", { name: string; lines: readonly string[] }> = {
  meeting: { name: "For a meeting", lines: ["What changed since last time", "What is in the way", "What to decide today", "Who does what next"] },
  brainstorm: { name: "For a brainstorm", lines: ["The question to answer", "Every idea, without judging any", "The two or three worth trying", "What to try first"] },
  build: { name: "For a build session", lines: ["What to build today", "What done looks like", "What is still unclear", "Show what works"] },
  review: { name: "For a review", lines: ["What it was meant to do", "What works", "What does not work yet", "What to change next"] },
  two: { name: "For the two of you", lines: ["How things are going", "What is on your mind", "What would help", "What to do before next time"] },
};
/** The agendas offered for an event: one for its kind, and for a meeting of two people one for that first. */
export const startsFor = (kind: EventKind, people: number): readonly { name: string; lines: readonly string[] }[] =>
  kind === "meeting" && people === 2 ? [STARTS.two, STARTS.meeting] : [STARTS[kind]];

const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
/** What is stored, checked: an older or a broken Schedule may have written it. */
export function readSets(x: unknown): PointSet[] {
  const r = rec(x), seen = new Set<string>();
  if (r?.v !== 1 || !Array.isArray(r.sets)) return [];
  return r.sets.flatMap((s): PointSet[] => {
    const o = rec(s), name = typeof o?.name === "string" ? cut(oneLine(o.name), SET_NAME_MAX) : "";
    if (!o || !name || typeof o.id !== "string" || !o.id || o.id.length > 80 || seen.has(o.id) || typeof o.at !== "number" || !Number.isFinite(o.at) || !Array.isArray(o.lines)) return [];
    const lines = linesKept(o.lines.filter((l): l is string => typeof l === "string"));
    if (lines.length === 0) return [];
    seen.add(o.id);
    return [{ id: o.id, name, lines, at: o.at }];
  }).sort((a, b) => b.at - a.at).slice(0, SETS_MAX);
}
/** What to store in place of `stored`. A set that cannot be read here stays with the rest; when none can, it throws, so none is lost. */
export function writeSets(sets: readonly PointSet[], stored?: unknown): unknown {
  const r = rec(stored);
  if (stored !== undefined && stored !== null && (r?.v !== 1 || !Array.isArray(r.sets))) throw new Error(SETS_NOT_READ);
  const rows: unknown[] = Array.isArray(r?.sets) ? r.sets : [], read = new Set<unknown>([...readSets(stored), ...sets].map((s) => s.id));
  return { v: 1, sets: [...sets, ...rows.filter((s) => !read.has(rec(s)?.id))] };
}
export const SETS_NOT_READ = "Your sets of points could not be read. Nothing was changed, and what was kept is still there. An update of Schedule, or a backup, may bring them back.";

/** The lines of a set: one line each, none twice, as many as fit. */
export function linesKept(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (const l of lines) { const t = cut(oneLine(l), POINT_MAX); if (t && !out.includes(t)) out.push(t); }
  return out.slice(0, SET_LINES_MAX);
}

const sameName = (a: string, b: string): boolean => a.toLocaleLowerCase() === b.toLocaleLowerCase();
/** Keeps the points under the event's name. A set of that name is replaced, and answered as `was`. */
export function keepSet(sets: readonly PointSet[], name: string, points: readonly string[], now: number, id: string): { sets: PointSet[]; made: PointSet; was: PointSet | null } | null {
  const lines = linesKept(points), called = cut(oneLine(name), SET_NAME_MAX);
  if (lines.length === 0 || !called) return null;
  const was = sets.find((s) => sameName(s.name, called)) ?? null;
  const made: PointSet = { id: was?.id ?? id, name: called, lines, at: Math.max(now, ...sets.map((s) => s.at + 1)) };
  return { sets: [made, ...sets.filter((s) => s.id !== made.id)].slice(0, SETS_MAX), made, was };
}
/** Whether the points are a set already, word for word: then there is nothing to keep. */
export const isKept = (sets: readonly PointSet[], points: readonly string[]): boolean => {
  const lines = linesKept(points);
  return sets.some((s) => s.lines.length === lines.length && s.lines.every((l, i) => l === lines[i]));
};
/** What a start adds to what is typed or on the event already: the lines that are not there yet. */
export const linesNew = (lines: readonly string[], here: readonly string[]): string[] => lines.filter((l) => !here.some((h) => sameName(oneLine(h), l)));
