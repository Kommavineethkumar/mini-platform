// The code of a task (Labs, `labsTask`): which lines were written for which Board task. What is kept, read back with care; what a
// save adds; what a person adds by hand; and the words for it. Pure: lines in, places out.
//
// Kept on this device only, in the Editor's own storage: a task's id and title, paths, line numbers, the name of the part, short
// hashes (./anchor.ts) and times. Never a line of code.
import { changesBetween, type Change } from "../changes/model";
import { maySecret } from "../gitchanges/secrets";
import { movedPath } from "../kinMoves";
import { type Anchor, capture, find, type Marks, marksOf, NEAR, type Range } from "./anchor";

export type { Range } from "./anchor";
export interface TaskRef { id: string; title: string }
/** Lines of a file that were written for a task. */
export interface Place extends Anchor {
  id: string;
  path: string;
  /** The function, the section or the like it is in, or is. */
  name?: string;
  /** A file that was new: all of it. */
  whole?: true;
  /** When it was kept, or last grew. */
  at: number;
}
export interface KeptTask extends TaskRef {
  /** The Board said last that it is done: its lines have no mark. */
  done?: true;
  /** When something was last kept for it. */
  at: number;
  places: Place[];
}
/** Newest task first. `now`: the task in hand. */
export interface Kept { v: 1; now?: TaskRef; tasks: KeptTask[] }
/** A part of a file with the lines it runs over (./spans.ts). `holds`: it holds other parts, as a class does. */
export interface Span extends Range { name: string; depth: number; holds?: true }

export const MAX_TASKS = 100, MAX_PLACES = 80;
/** The host keeps at most 1 MB under one key: a place takes about this much beside its path and name, and all of them stay under the limit. */
const PLACE_BYTES = 260, MAX_BYTES = 900_000;
const MAX_TITLE = 200, MAX_NAME = 120;
export const NOTHING: Kept = { v: 1, tasks: [] };

export const TASKS_PREFIX = "editor.tasks.v1:";
/** One key for each board: a workspace's, and each of its projects' own. */
export const tasksKey = (at: { account?: string; org?: string; workspace?: string; project?: string } | null | undefined): string =>
  TASKS_PREFIX + [at?.account, at?.org, at?.workspace, at?.project].map((s) => encodeURIComponent(s ?? "")).join("/");

// ------------------------------------------------------------------ read back

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const words = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/[\p{Cc}\s]+/gu, " ").trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, "") : "");
const isLine = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 1;
const isTime = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
const isHash = (h: unknown): h is string => typeof h === "string" && /^[0-9a-z]{1,8}$/.test(h);
const steps = (n: unknown): number | undefined => (isLine(n) ? n : undefined);
const hashes = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isHash).slice(0, NEAR) : []);
export const isTaskId = (v: unknown): v is string => typeof v === "string" && /^[\w:.-]{1,120}$/.test(v);

/** Whether lines of this file may be kept: a file of the folder that does not hold passwords or keys by its name. */
export const mayKeep = (path: unknown): path is string => typeof path === "string" && path.length > 0 && path.length <= 4096 && !path.startsWith("draft:") && !maySecret(path);

export function readRef(v: unknown): TaskRef | null {
  const o = rec(v), title = words(o?.title, MAX_TITLE);
  return o && isTaskId(o.id) && title ? { id: o.id, title } : null;
}

function readPlace(v: unknown): Place | null {
  const o = rec(v);
  if (!o || !isHash(o.id) || !mayKeep(o.path) || !isLine(o.line) || !isLine(o.to) || o.to < o.line || !isTime(o.at)) return null;
  const name = words(o.name, MAX_NAME), firstAt = steps(o.firstAt), lastAt = steps(o.lastAt);
  return {
    id: o.id, path: o.path, line: o.line, to: o.to, at: o.at, above: hashes(o.above), below: hashes(o.below),
    ...(name ? { name } : {}), ...(o.whole === true ? { whole: true as const } : {}),
    ...(isHash(o.first) ? { first: o.first, ...(firstAt ? { firstAt } : {}), ...(o.alone === true ? { alone: true as const } : {}), ...(isHash(o.last) ? { last: o.last, ...(lastAt ? { lastAt } : {}) } : {}) } : {}),
  };
}

/** What was kept, read back defensively: what is not sound is left out. */
export function readKept(raw: unknown): Kept {
  const o = rec(raw), now = readRef(o?.now), seen = new Set<string>(), ids = new Set<string>();
  const tasks = (Array.isArray(o?.tasks) ? o.tasks : []).flatMap((t): KeptTask[] => {
    const r = rec(t), ref = readRef(t);
    if (!r || !ref || seen.has(ref.id) || !isTime(r.at)) return [];
    seen.add(ref.id);
    const places = (Array.isArray(r.places) ? r.places : []).map(readPlace).filter((p): p is Place => !!p && !ids.has(p.id) && !!ids.add(p.id));
    return [{ ...ref, at: r.at, ...(r.done === true ? { done: true as const } : {}), places }];
  });
  return bounded({ v: 1, ...(now ? { now } : {}), tasks });
}

/** Inside the limits: the newest places of each task, and the tasks touched last. A task without places is not kept. */
function bounded(k: Kept): Kept {
  let tasks = k.tasks.filter((t) => t.places.length).sort((a, b) => b.at - a.at).slice(0, MAX_TASKS)
    .map((t) => (t.places.length <= MAX_PLACES ? t : { ...t, places: [...t.places].sort((a, b) => b.at - a.at).slice(0, MAX_PLACES) }));
  let left = MAX_BYTES;
  tasks = tasks.filter((t, i) => { left -= t.places.reduce((n, p) => n + PLACE_BYTES + 3 * (p.path.length + (p.name?.length ?? 0)), 0); return !i || left > 0; });
  return { ...k, tasks };
}

// ------------------------------------------------------------------ small changes

const without = ({ now: _now, ...rest }: Kept): Kept => rest;
/** Take `task` in hand, or (null) none. */
export const inHand = (k: Kept, task: TaskRef | null): Kept => (task ? { ...k, now: { id: task.id, title: task.title } } : without(k));

export const taskOf = (k: Kept, id: string | undefined): KeptTask | undefined => k.tasks.find((t) => t.id === id);
const withPlaces = (k: Kept, id: string, change: (places: Place[]) => Place[]): Kept => bounded({ ...k, tasks: k.tasks.map((t) => (t.id === id ? { ...t, places: change(t.places) } : t)) });
export const takeOff = (k: Kept, task: string, ids: ReadonlySet<string>): Kept => withPlaces(k, task, (all) => all.filter((p) => !ids.has(p.id)));
/** Places that were taken off come back, with their task when it went with them. */
export function putBack(k: Kept, task: KeptTask, places: readonly Place[]): Kept {
  const ids = new Set(places.map((p) => p.id));
  if (!taskOf(k, task.id)) return bounded({ ...k, tasks: [...k.tasks, { ...task, places: [...places] }] });
  return withPlaces(k, task.id, (all) => [...all.filter((p) => !ids.has(p.id)), ...places]);
}

/** What the Board says of the tasks kept here: their titles, and which are done. The same `Kept` when nothing is new. */
export function heard(k: Kept, said: ReadonlyMap<string, { title: string; done: boolean }>): Kept {
  let changed = false;
  const tasks = k.tasks.map((t) => {
    const s = said.get(t.id);
    if (!s || (s.title === t.title && s.done === !!t.done)) return t;
    changed = true;
    const { done: _done, ...rest } = t;
    return { ...rest, title: s.title, ...(s.done ? { done: true as const } : {}) };
  });
  const title = k.now && said.get(k.now.id)?.title, now = k.now && title && title !== k.now.title ? { id: k.now.id, title } : k.now;
  return changed || now !== k.now ? { ...k, ...(now ? { now } : {}), tasks } : k;
}

/** After `from` became `to`: a file, or a folder with files in it. One whose new name says it holds secrets is let go. */
export function renamed(k: Kept, from: string, to: string): Kept {
  if (!k.tasks.some((t) => t.places.some((p) => movedPath(p.path, from, to) !== null))) return k;
  return bounded({ ...k, tasks: k.tasks.map((t) => ({ ...t, places: t.places.flatMap((p) => {
    const path = movedPath(p.path, from, to) ?? p.path;
    return mayKeep(path) ? [{ ...p, path }] : [];
  }) })) });
}

// ------------------------------------------------------------------ which part lines are in

const holds = (s: Range, r: Range): boolean => s.line <= r.line && r.to <= s.to;
/** The innermost part that all of `r` is in. */
const partOf = (spans: readonly Span[], r: Range): Span | undefined => spans.filter((s) => holds(s, r)).sort((a, b) => b.line - a.line || a.to - b.to)[0];
/** The parts that are all inside `r`, the outermost ones only. */
const partsIn = (spans: readonly Span[], r: Range): Span[] => { const all = spans.filter((s) => holds(r, s)); return all.filter((s) => !all.some((o) => o !== s && holds(o, s) && (!holds(s, o) || o.depth < s.depth))); };
/** What to call these lines: the part they are in, or the one that is in them. */
const nameOf = (spans: readonly Span[], r: Range): string | undefined => { const own = partOf(spans, r), inside = own && !own.holds ? [] : partsIn(spans, r); return inside.length === 1 ? inside[0]?.name : own?.name; };

/** Changed lines as one piece for each part: what is in one part stays whole, and several new parts in a row are one each. */
function pieces(spans: readonly Span[], r: Range, lines: readonly string[]): Range[] {
  const own = partOf(spans, r), inside = own && !own.holds ? [] : partsIn(spans, r);
  if (inside.length < 2) return [r];
  return inside.flatMap((s, i) => trimmed(lines, { line: i ? (inside[i - 1]?.to ?? 0) + 1 : r.line, to: i === inside.length - 1 ? r.to : s.to }) ?? []);
}

/** `r` without the empty lines at its ends; null when there is nothing else. */
function trimmed(lines: readonly string[], r: Range): Range | null {
  let { line, to } = r;
  while (line <= to && !lines[line - 1]?.trim()) line++;
  while (to >= line && !lines[to - 1]?.trim()) to--;
  return line <= to ? { line, to } : null;
}

// ------------------------------------------------------------------ where lines went in a save

/**
 * Where lines of the text before are in the text after; null when none of them is left. `ends`: how many of the two ends read
 * as they did. An end that was changed goes with the line in its place, counted from the same end of what changed.
 */
function carried(changes: readonly Change[], r: Range): (Range & { ends: number }) | null {
  let ends = 0;
  const go = (n: number, last: boolean): number => {
    let shift = 0;
    for (const c of changes) {
      if (n < c.was) break;
      if (n > c.wasTo) { shift = c.nowTo - c.wasTo; continue; }
      if (c.nowTo < c.now) return last ? c.now - 1 : c.now;
      return last ? Math.max(c.now, c.nowTo - (c.wasTo - n)) : Math.min(c.nowTo, c.now + (n - c.was));
    }
    ends++;
    return n + shift;
  };
  const line = go(r.line, false), to = go(r.to, true);
  return line <= to ? { line, to, ends } : null;
}

/** Lines that were put in between two that read the same can be told in more than one way: the one that begins after an empty line. */
function settled(lines: readonly string[], r: Range): Range {
  for (let up = 0; ; up++) {
    const line = r.line - up, to = r.to - up;
    if (line >= 1 && lines[line - 1]?.trim() && (line === 1 || !lines[line - 2]?.trim())) return { line, to };
    if (line <= 1 || lines[line - 2] !== lines[to - 1]) return r;
  }
}

/** `r` without the lines of `not` (in order). */
function minus(r: Range, not: readonly Range[]): Range[] {
  let left: Range[] = [r];
  for (const n of not) left = left.flatMap((x) => (n.to < x.line || n.line > x.to ? [x] : [{ line: x.line, to: n.line - 1 }, { line: n.to + 1, to: x.to }].filter((y) => y.line <= y.to)));
  return left;
}

// ------------------------------------------------------------------ what a save does

export interface Saved {
  path: string;
  /** The file as this pane last knew it to be on disk, and as it was saved. */
  before: readonly string[];
  after: readonly string[];
  spans: readonly Span[];
  at: number;
  /** Begins the ids of the places that are new, so the same save makes the same ones when it is worked out again. */
  seed: string;
  /** Lines of `after` that no person typed here (Replace in every file). */
  others?: readonly Range[];
}
/** `fresh`: the ids of places that were not there before. */
export interface AfterSave { kept: Kept; fresh: string[] }

/**
 * After a file was saved: every place in it goes where its lines went, and what differs from the text before is kept for the task
 * in hand. A place of that task whose lines were taken out here is gone; another task's stays, to be looked for again later.
 */
export function afterSave(k: Kept, s: Saved): AfterSave {
  if (!mayKeep(s.path)) return { kept: k, fresh: [] };
  const was = marksOf(s.before), now = marksOf(s.after), changes = changesBetween(s.before, s.after), mine = k.now?.id;
  const tasks = k.tasks.map((t): KeptTask => ({ ...t, places: t.places.flatMap((p) => {
    if (p.path !== s.path) return [p];
    if (p.whole) { const all = trimmed(s.after, { line: 1, to: s.after.length }); return all ? [{ ...p, ...all }] : [p]; }
    const from = find(was, p), next = from && carried(changes, from), there = next && trimmed(s.after, next);
    // With neither end as it was, the lines may have been moved, and others put where they stood.
    const to = next?.ends ? there ?? find(now, p) : find(now, p) ?? there;
    if (to) return [again(p, to, now, s.spans)];
    return from && t.id === mine ? [] : [p];
  }) }));
  const next = { ...k, tasks };
  if (!k.now) return { kept: bounded(next), fresh: [] };
  if (!s.before.some((l) => l.trim())) {
    const all = trimmed(s.after, { line: 1, to: s.after.length });
    return all ? added(next, s, now, [{ ...all, whole: true }]) : { kept: bounded(next), fresh: [] };
  }
  const typed = changes.filter((c) => c.kind !== "removed").map((c): Range => (c.kind === "added" ? settled(s.after, { line: c.now, to: c.nowTo }) : { line: c.now, to: c.nowTo }))
    .flatMap((r) => minus(r, s.others ?? [])).flatMap((r) => trimmed(s.after, r) ?? []).flatMap((r) => pieces(s.spans, r, s.after));
  return typed.length ? added(next, s, now, typed) : { kept: bounded(next), fresh: [] };
}
/** `p` where its lines are now, remembered anew. */
const again = (p: Place, at: Range, marks: Marks, spans: readonly Span[]): Place => {
  const name = nameOf(spans, at) ?? (spans.length ? undefined : p.name);
  return { id: p.id, path: p.path, at: p.at, ...(name ? { name } : {}), ...capture(marks, at) };
};

/** One place, or lines on their way to be one. `of`: the places it was made from. */
interface Item extends Range { of: Place[]; isNew: boolean; whole?: true }
const join = (items: readonly Item[]): Item => ({
  line: Math.min(...items.map((i) => i.line)), to: Math.max(...items.map((i) => i.to)), of: items.flatMap((i) => i.of), isNew: items.some((i) => i.isNew),
  ...(items.some((i) => i.whole) ? { whole: true as const } : {}),
});

/** Lines that touch are one place, and so is all that was changed in one part (`byHand`: lines someone picked keep to themselves). */
function joined(items: readonly Item[], spans: readonly Span[], byHand: boolean): Item[] {
  for (let all = items; ;) {
    const next: Item[] = [];
    for (const i of [...all].sort((a, b) => a.line - b.line || b.to - a.to)) {
      const last = next[next.length - 1];
      if (last && last.to + 1 >= i.line) next[next.length - 1] = join([last, i]); else next.push(i);
    }
    const parts = new Map<Span | Item, Item[]>();
    for (const i of next) { const part = byHand ? undefined : partOf(spans, i), key = part && !part.holds ? part : i; parts.set(key, [...(parts.get(key) ?? []), i]); }
    const out = [...parts.values()].flatMap((g) => (g.length > 1 && g.some((i) => i.isNew) ? [join(g)] : g));
    if (out.length === all.length) return out;
    all = out;
  }
}

/** Lines for a task, joined with each other and with what the task has in the file. */
function added(k: Kept, s: Pick<Saved, "path" | "spans" | "at" | "seed">, marks: Marks, ranges: readonly (Range & { whole?: true })[], task = k.now, byHand = false): AfterSave {
  if (!task) return { kept: k, fresh: [] };
  const had = taskOf(k, task.id)?.places ?? [], here = had.filter((p) => p.path === s.path), all = here.find((p) => p.whole);
  // The file is the task's already, all of it.
  if (all) return { kept: put(k, task, s.at, had.map((p) => (p === all ? { ...all, at: s.at } : p))), fresh: [] };
  // Only places whose lines are sure can be joined; a file that is all the task's has no others.
  const whole = ranges.some((r) => r.whole), sure = here.flatMap((p): Item[] => { const r = find(marks, p); return r ? [{ ...r, of: [p], isNew: false }] : []; });
  const items = joined([...sure, ...ranges.map((r): Item => ({ ...r, of: [], isNew: true }))], s.spans, byHand), fresh: string[] = [];
  const places = had.filter((p) => !(whole && p.path === s.path) && !sure.some((i) => i.of[0] === p));
  items.forEach((i, n) => {
    const old = i.of[0], id = old?.id ?? `${s.seed}${n.toString(36)}`, name = nameOf(s.spans, i);
    if (old && !i.isNew && i.of.length === 1) { places.push(old); return; }
    if (!old) fresh.push(id);
    places.push({ id, path: s.path, at: i.isNew ? s.at : Math.max(...i.of.map((p) => p.at)), ...(i.whole ? { whole: true as const } : name ? { name } : {}), ...capture(marks, i) });
  });
  return { kept: put(k, task, s.at, places), fresh };
}
const put = (k: Kept, task: TaskRef, at: number, places: Place[]): Kept => {
  const had = taskOf(k, task.id);
  return bounded({ ...k, tasks: [...k.tasks.filter((t) => t !== had), { ...(had ?? { id: task.id, title: task.title }), at, places }] });
};

/** Lines a person puts in a task themselves, as they are in `lines` now. `already`: the task has all of them. */
export function addByHand(k: Kept, task: TaskRef, s: Pick<Saved, "path" | "spans" | "at" | "seed"> & { lines: readonly string[] }, at: Range): AfterSave & { already: boolean } {
  const r = mayKeep(s.path) ? trimmed(s.lines, at) : null;
  if (!r) return { kept: k, fresh: [], already: false };
  const marks = marksOf(s.lines);
  if (taskOf(k, task.id)?.places.some((p) => { const now = p.path === s.path ? (p.whole ? { line: 1, to: s.lines.length } : find(marks, p)) : null; return now && holds(now, r); })) return { kept: k, fresh: [], already: true };
  return { ...added(k, s, marks, [r], task, true), already: false };
}

// ------------------------------------------------------------------ in words, and in order

const some = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
/** "3 places in 2 files" */
export const placesWords = (places: readonly { path: string }[]): string => `${some(places.length, "place")} in ${some(new Set(places.map((p) => p.path)).size, "file")}`;
/** "lines 12–18" */
export const linesWords = (r: Range): string => (r.line === r.to ? `line ${r.line}` : `lines ${r.line}–${r.to}`);
/** "priceOf, lines 12–18" */
export const placeWords = (p: Pick<Place, "name" | "whole">, r: Range): string => {
  const lines = linesWords(r);
  return p.whole ? "The whole file" : p.name ? `${p.name}, ${lines}` : lines.charAt(0).toUpperCase() + lines.slice(1);
};
/** By file, the one with the newest place first; in a file, from its top. */
export function byFile(places: readonly Place[]): { path: string; places: Place[] }[] {
  const files = new Map<string, Place[]>();
  for (const p of [...places].sort((a, b) => b.at - a.at)) files.set(p.path, [...(files.get(p.path) ?? []), p]);
  return [...files].map(([path, all]) => ({ path, places: all.sort((a, b) => a.line - b.line || a.to - b.to) }));
}
/** Which of the kit's eight tints a task has: always the same one, whatever else is on the board. */
export function hueOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h ^ (h >>> 13)) >>> 0) % 8;
}

// ------------------------------------------------------------------ for other apps (worker.ts)

export const MAX_TOLD = 20;
export interface ToldPlaces { files: number; places: { path: string; name?: string; line: number; to: number }[]; total: number }
/** Newest first. */
export function toldPlaces(k: Kept, id: unknown): ToldPlaces {
  const places = isTaskId(id) ? (taskOf(k, id)?.places ?? []) : [];
  return {
    files: new Set(places.map((p) => p.path)).size, total: places.length,
    places: [...places].sort((a, b) => b.at - a.at).slice(0, MAX_TOLD).map((p) => ({ path: p.path, ...(p.name ? { name: p.name } : {}), line: p.line, to: p.to })),
  };
}
