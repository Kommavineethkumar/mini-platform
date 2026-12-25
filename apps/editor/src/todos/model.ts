// To-dos in your code (Labs, `labsCodeTodos`): which comment is held by which task of the board, found again in a file that changed,
// and what the list says. Pure.
//
// Kept on this device only, in the Editor's own storage, for each board: a task's id and title, the file and line of its comment, and
// the comment's words, which are what the task was called.
import { mayKeep, readRef, type TaskRef, tasksKey } from "../tasks/model";
import { movedPath } from "../kinMoves";
import type { Form } from "../tasks/store";
import { type Todo, wordsOf } from "./find";

export interface Held { task: TaskRef; path: string; line: number; /** The comment's words, as last seen in a saved file. */ words: string; at: number; /** That it is gone was said. */ told?: true }
export interface Links { v: 1; held: Held[] }

export const MAX_HELD = 500;
const MAX_WORDS = 300, HOUR = 3_600_000;
const NOTHING: Links = { v: 1, held: [] };
const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** What was kept, read back defensively, newest first. */
export function readLinks(raw: unknown): Links {
  const { held } = rec(raw), seen = new Set<string>();
  return { v: 1, held: (Array.isArray(held) ? held : []).flatMap((x): Held[] => {
    const h = rec(x), task = readRef(h.task), { path, line, words, at } = h;
    if (!task || seen.has(task.id) || !mayKeep(path) || typeof line !== "number" || !Number.isSafeInteger(line) || line < 1 || typeof words !== "string" || typeof at !== "number" || !(at > 0)) return [];
    seen.add(task.id);
    return [{ task, path, line, words: words.slice(0, MAX_WORDS), at, ...(h.told === true ? { told: true as const } : {}) }];
  }).sort((a, b) => b.at - a.at).slice(0, MAX_HELD) };
}
export const LINKS: Form<Links> = { nothing: NOTHING, read: readLinks, key: (where) => `editor.todos.v1:${tasksKey(where).replace(/^[^:]*:/, "")}` };

export const hold = (k: Links, h: Held): Links => readLinks({ held: [{ ...h, words: h.words.slice(0, MAX_WORDS) }, ...k.held.filter((x) => x.task.id !== h.task.id)] });
/** Changes some, by task; the same `Links` when nothing is new. */
export function edit(k: Links, by: ReadonlyMap<string, Partial<Held>>): Links {
  let changed = false;
  const held = k.held.map((h) => {
    const next = by.get(h.task.id);
    if (!next || Object.entries(next).every(([key, v]) => h[key as keyof Held] === v)) return h;
    changed = true;
    return { ...h, ...next };
  });
  return changed ? { v: 1, held } : k;
}
export const renamed = (k: Links, from: string, to: string): Links => edit(k, new Map(k.held.flatMap((h) => { const path = movedPath(h.path, from, to); return path ? [[h.task.id, { path }] as const] : []; })));

// ------------------------------------------------------------------ finding it again

/** Words without their marks and capitals, to compare by. */
const bare = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const key = (t: Pick<Todo, "said">): string => bare(wordsOf(t).slice(0, MAX_WORDS));
/** How much two texts share, from 0 to 1. */
function alike(a: string, b: string): number {
  const x = new Set(a.split(" ").filter(Boolean)), y = new Set(b.split(" ").filter(Boolean));
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return x.size + y.size ? (2 * both) / (x.size + y.size) : 0;
}
const ALIKE = 0.5;

/**
 * Which to-do each held comment is, by index. The same words come first, the nearest where they stand more than once; then the one
 * that is where it was a moment ago (`were`, by task); then the one most like it, so a comment that was reworded keeps its task.
 */
export function match(held: readonly Held[], todos: readonly Todo[], were: ReadonlyMap<string, number> = new Map()): Map<string, number> {
  const out = new Map<string, number>(), taken = new Set<number>(), keys = todos.map(key);
  const give = (h: Held, i: number) => { out.set(h.task.id, i); taken.add(i); };
  const best = (score: (h: Held, i: number) => number) => {
    const all: { h: Held; i: number; s: number; far: number }[] = [];
    for (const h of held) if (!out.has(h.task.id)) for (const [i, t] of todos.entries()) if (!taken.has(i)) { const s = score(h, i); if (s) all.push({ h, i, s, far: Math.abs(t.line - h.line) }); }
    for (const { h, i } of all.sort((a, b) => b.s - a.s || a.far - b.far)) if (!out.has(h.task.id) && !taken.has(i)) give(h, i);
  };
  best((h, i) => (bare(h.words) === keys[i] ? 1 : 0));
  best((h, i) => (were.get(h.task.id) === i ? 1 : 0));
  best((h, i) => { const s = alike(bare(h.words), keys[i] ?? ""); return s >= ALIKE ? s : 0; });
  return out;
}

export interface Saved { held: readonly Held[]; before: readonly Todo[]; after: readonly Todo[]; text: string; were?: ReadonlyMap<string, number> }
/** More that went in one save than this is a clean-up or a paste, not a to-do that was done. */
export const MOST_GONE = 3;
/**
 * After a save: `now`, what each held comment of the file is like now; `gone`, those that were there before it and are nowhere in the
 * file any more, not even without the word that marked them. The file as it was says whether one was there, so what a branch or
 * another app took out is never told.
 */
export function afterSave({ held, before, after, text, were }: Saved): { now: Map<string, Partial<Held>>; gone: Held[] } {
  const had = match(held, before), has = match(held, after, were), all = ` ${bare(text)} `;
  const now = new Map([...has].flatMap(([id, i]) => { const t = after[i]; return t ? [[id, { line: t.line, words: wordsOf(t).slice(0, MAX_WORDS) }] as const] : []; }));
  const gone = held.filter((h) => had.has(h.task.id) && !has.has(h.task.id) && !h.told && !(bare(h.words) && all.includes(` ${bare(h.words)} `)));
  return { now, gone: gone.length > MOST_GONE ? [] : gone };
}

// ------------------------------------------------------------------ the list

/** One to-do of the folder. `held`: the task it has. */
export interface Row { id: string; path: string; todo: Todo; words: string; held?: TaskRef; /** When its line was last changed: null for one that is not committed. */ at?: number | null }
export type Order = "file" | "old";
/** As many lines as git is asked about for "Oldest first". */
export const MOST_AGES = 200;

export function rowsOf(files: readonly { path: string; todos: readonly Todo[] }[], links: Links): Row[] {
  return files.flatMap(({ path, todos }) => {
    const is = match(links.held.filter((h) => h.path === path), todos), by = new Map([...is].map(([id, i]) => [i, links.held.find((h) => h.task.id === id)?.task]));
    return todos.map((todo, i): Row => { const held = by.get(i); return { id: `${path}:${todo.mark.from}`, path, todo, words: wordsOf(todo) || "No words", ...(held ? { held } : {}) }; });
  });
}
/** The rows that match, in the order asked for; what is not known to be old comes after what is, and a new line last. */
export function sorted(rows: readonly Row[], q: string, order: Order, ages: ReadonlyMap<string, number | null>): Row[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), found = rows.filter((r) => { const all = `${r.words} ${r.path}`.toLowerCase(); return words.every((w) => all.includes(w)); });
  if (order === "file") return found;
  const age = (r: Row) => { const at = ages.get(r.id); return at === undefined ? Number.MAX_SAFE_INTEGER - 1 : at ?? Number.MAX_SAFE_INTEGER; };
  return [...found].sort((a, b) => age(a) - age(b));
}
const some = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** "14 to-dos in 9 files, 2 on your board" */
export function countWords(rows: readonly Pick<Row, "path" | "held">[]): string {
  const n = rows.filter((r) => r.held).length;
  return `${some(rows.length, "to-do")} in ${some(new Set(rows.map((r) => r.path)).size, "file")}${n ? `, ${n} on your board` : ""}`;
}
/** Whether a line was written some time ago; one of the last hour needs no "Just now". */
export const isOld = (at: number, now: number): boolean => now - at > HOUR;
