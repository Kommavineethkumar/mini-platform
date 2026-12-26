// A look back at a piece of work (docs/design/collaboration-framework.md, "A look back"): what went well, what did not, and what to change
// next time, written by each person in their own time. What comes of it is tasks on the Board. It lives in the core room `asked`, beside
// polls (teamPolls.ts): one entry for the look back, written by whoever starts it, one for each note, one for all the "Me too" of a
// person in it, and one for each task made of it.
//
// Nothing is taken from what an entry says of others: each counts only when the Portal's stamp of who wrote it is the person its id names.
import type { CoreEntry, CoreOp } from "./coreRoom";
import { ID, time, viaName } from "./discussionIndex";
import { goalLine } from "./teamGoals";

/** Open at one time in one place. */
export const LOOKS_MAX = 3;
/** Closed ones that can be read; the ones before go when somebody starts the next. */
export const LOOKS_KEPT = 8;
/** One nobody closes closes by itself after this long. */
export const LOOK_OPEN_MS = 30 * 86_400_000;
export const ABOUT_MAX = 100;
export const NOTE_MAX = 300;
/** Notes of one person in one look back. */
export const NOTES_MAX = 15;
const NEXT_MAX = 40;

export const PARTS = ["well", "hard", "change"] as const;
export type Part = (typeof PARTS)[number];

export interface LookBack {
  /** The entry it is kept in. */
  key: string;
  id: string;
  /** Who started it: the Portal's word. Their name is theirs. */
  by: string; byName: string;
  asked: number;
  about: string;
  until?: number;
  /** When it was closed by hand. */
  closed?: number;
  via?: string;
  seq: number; at: number;
  value: unknown;
}
export interface Note { /** The entry it is kept in. */ key: string; /** How "Me too" and a task name it. */ ref: string; by: string; byName: string; at: number; asked: number; part: Part; text: string; /** Who else says so. */ too: string[]; /** The agent that wrote it for them. */ via?: string; seq: number; value: unknown }
/** A task made of a look back. How it stands is what the Board says. */
export interface Next { key: string; by: string; at: number; task: string; title: string; /** The note it came from. */ ref?: string; seq: number }
export interface Looked { look: LookBack; open: boolean; /** When it closed, for one that has. */ ended?: number; notes: Note[]; next: Next[]; /** Who wrote something. */ people: string[] }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isPart = (v: unknown): v is Part => (PARTS as readonly unknown[]).includes(v);

export const lookKey = (id: string, user: string): string => `look:${id}:${user}`;
export const noteKey = (look: string, user: string, id: string): string => `note:${look}:${user}:${id}`;
export const tooKey = (look: string, user: string): string => `too:${look}:${user}`;
export const nextKey = (look: string, user: string, id: string): string => `next:${look}:${user}:${id}`;
export const isLookEntry = (id: string): boolean => /^(?:look|note|too|next):/.test(id);

export const lookValue = (l: { about: string; byName: string; asked: number; until?: number; closed?: number; via?: string }): Record<string, unknown> => ({
  v: 1, about: goalLine(l.about, ABOUT_MAX), name: l.byName, asked: l.asked, ...(l.until ? { until: l.until } : {}), ...(l.closed ? { closed: l.closed } : {}), ...(l.via ? { via: l.via } : {}),
});
export const noteValue = (n: { part: Part; text: string; byName: string; asked: number; via?: string }): Record<string, unknown> => ({ v: 1, part: n.part, text: goalLine(n.text, NOTE_MAX), name: n.byName, asked: n.asked, ...(n.via ? { via: n.via } : {}) });
export const tooValue = (refs: readonly string[]): Record<string, unknown> => ({ v: 1, notes: [...new Set(refs)].slice(-200) });
export const nextValue = (n: { task: string; title: string; ref?: string }): Record<string, unknown> => ({ v: 1, task: n.task, title: goalLine(n.title, 200), ...(n.ref ? { note: n.ref } : {}) });

/** What was typed, a line for each thing: `- ` and `* ` in front of a line are how some people write a list. */
export const linesOf = (text: string): string[] => text.split(/\r?\n/).map((l) => goalLine(l.replace(/^\s*[-*•]\s+/, ""), NOTE_MAX)).filter(Boolean);

/** Is a line longer than one note can be? It is said before it is shared: nothing is cut without a word. */
export const lineTooLong = (text: string): boolean => text.split(/\r?\n/).some((l) => [...goalLine(l.replace(/^\s*[-*•]\s+/, ""), l.length)].length > NOTE_MAX);

/** The parts of an entry's id, when whoever wrote it is the person it names. */
function named(e: CoreEntry, kind: string, parts: number): string[] | null {
  const all = e.id.split(":");
  return all.length === parts && all[0] === kind && all.slice(1).every((p) => ID.test(p)) && all[2] === e.by && isObj(e.value) && e.value.v === 1 ? all : null;
}
const when = (v: unknown, e: CoreEntry): number => { const at = time(e.at) ?? 0; return Math.min(time(v) ?? at, at); };

export function parseLook(e: CoreEntry): LookBack | null {
  const p = named(e, "look", 3), v = e.value as Record<string, unknown>, about = p && goalLine(v.about, ABOUT_MAX);
  if (!p || !about) return null;
  const via = viaName(v.via), until = time(v.until), closed = time(v.closed);
  return { key: e.id, id: p[1], by: e.by, byName: viaName(v.name) ?? "A teammate", asked: when(v.asked, e), about, seq: e.seq, at: time(e.at) ?? 0, value: v, ...(until ? { until } : {}), ...(closed ? { closed: Math.min(closed, time(e.at) ?? closed) } : {}), ...(via ? { via } : {}) };
}

/** Every look back in the room with what belongs to it: open ones first, then the last one closed. */
export function looksOf(entries: Iterable<CoreEntry>, now: number): { open: Looked[]; over: Looked[] } {
  const { open, over } = everyLook(entries, now);
  return { open, over: over.slice(0, LOOKS_KEPT) };
}
function everyLook(entries: Iterable<CoreEntry>, now: number): { open: Looked[]; over: Looked[] } {
  const looks = new Map<string, Looked>(), rest: CoreEntry[] = [];
  for (const e of entries) {
    const l = parseLook(e);
    if (!l) { if (isLookEntry(e.id)) rest.push(e); continue; }
    // Two people cannot start one with the same id: the first there is keeps it.
    const had = looks.get(l.id);
    if (had && had.look.asked <= l.asked) continue;
    const until = Math.min(l.until ?? Number.POSITIVE_INFINITY, l.asked + LOOK_OPEN_MS), open = !l.closed && now < until;
    looks.set(l.id, { look: l, open, ...(open ? {} : { ended: l.closed ?? until }), notes: [], next: [], people: [] });
  }
  const too: { look: Looked; by: string; refs: unknown[] }[] = [];
  for (const e of rest) {
    const at = looks.get(e.id.split(":")[1]), v = e.value as Record<string, unknown>;
    if (!at) continue;
    const n = named(e, "note", 4);
    if (n && isPart(v.part)) {
      const text = goalLine(v.text, NOTE_MAX), via = viaName(v.via);
      if (text) at.notes.push({ key: e.id, ref: `${n[2]}:${n[3]}`, by: e.by, byName: viaName(v.name) ?? "A teammate", at: time(e.at) ?? 0, asked: when(v.asked, e), part: v.part, text, too: [], ...(via ? { via } : {}), seq: e.seq, value: v });
    } else if (named(e, "too", 3) && Array.isArray(v.notes)) too.push({ look: at, by: e.by, refs: v.notes });
    else if (named(e, "next", 4) && typeof v.task === "string" && ID.test(v.task)) {
      const title = goalLine(v.title, 200);
      if (title) at.next.push({ key: e.id, by: e.by, at: time(e.at) ?? 0, task: v.task, title, ...(typeof v.note === "string" ? { ref: v.note } : {}), seq: e.seq });
    }
  }
  for (const l of looks.values()) {
    l.notes.sort((a, b) => a.asked - b.asked || (a.key < b.key ? -1 : 1));
    // Nobody fills the page for everybody else.
    const had = new Map<string, number>();
    l.notes = l.notes.filter((n) => { const k = (had.get(n.by) ?? 0) + 1; had.set(n.by, k); return k <= NOTES_MAX; });
    l.people = [...had.keys()];
    const tasks = new Set<string>();
    l.next = l.next.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1)).filter((x) => !tasks.has(x.task) && tasks.add(x.task)).slice(0, NEXT_MAX);
  }
  for (const { look, by, refs } of too) { const say = new Set(refs); for (const n of look.notes) if (n.by !== by && say.has(n.ref)) n.too.push(by); }
  const all = [...looks.values()];
  return {
    open: all.filter((l) => l.open).sort((a, b) => b.look.asked - a.look.asked || (a.look.key < b.look.key ? -1 : 1)),
    over: all.filter((l) => !l.open).sort((a, b) => (b.ended ?? 0) - (a.ended ?? 0)),
  };
}
/** The notes a person said "Me too" to, as they stand in their entry. */
export const tooRefs = (entries: ReadonlyMap<string, CoreEntry>, look: string, user: string): string[] => {
  const e = entries.get(tooKey(look, user)), v = e && named(e, "too", 3) ? (e.value as { notes?: unknown }).notes : null;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
};

/** The look back before this one that has next steps: what to check first. */
export const lastTime = (all: { open: readonly Looked[]; over: readonly Looked[] }, l: Looked): Looked | null =>
  [...all.over, ...all.open].filter((x) => x.look.id !== l.look.id && x.next.length > 0 && x.look.asked < l.look.asked).sort((a, b) => b.look.asked - a.look.asked)[0] ?? null;

const del = (e: { id: string; seq: number }): CoreOp => ({ op: "del", id: e.id, ifSeq: e.seq });
/**
 * What goes when somebody starts the next one: those nobody can read any more, with what belongs to them. What belongs to none waits
 * until it can be of no open one: whoever took that one out may be about to undo it. One that a full list left out goes at once when
 * `me` started it, and else once it is old: the Portal keeps to the same.
 */
export function tidyLooks(entries: Iterable<CoreEntry>, now: number, me: string): CoreOp[] {
  const all = [...entries].filter((e) => isLookEntry(e.id)), { open, over } = everyLook(all, now);
  const kept = [...open, ...over.filter((l, i) => i < LOOKS_KEPT || (l.look.by !== me && now - (l.ended ?? 0) < LOOK_OPEN_MS))], keys = new Set(kept.map((l) => l.look.key)), ids = new Set(kept.map((l) => l.look.id));
  const there = new Set(all.flatMap((e) => (e.id.startsWith("look:") ? [e.id.split(":")[1]] : [])));
  const goes = (e: CoreEntry, id: string) => !ids.has(id) && (there.has(id) || now - e.at >= LOOK_OPEN_MS);
  return all.filter((e) => (e.id.startsWith("look:") ? !keys.has(e.id) : goes(e, e.id.split(":")[1]))).map(del);
}
