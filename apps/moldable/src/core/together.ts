// A view people use together: one small value of the team's, which everyone who has the view open sees change. The script never holds
// the room. It is called to draw, with a copy of what is there, and called again when the person presses one of its buttons, when it
// may say what should change; the app checks that and sends it (teamValue.ts). What it is given stops working once the call is over,
// so a script cannot listen, write by itself or go on after its view is closed. What is there was written by someone else's device: it
// is plain data, checked, bounded and cleaned on the way in and on the way out, and never anything that runs. Pure.
import type { CollabStatus } from "@mini/sdk";
import { BLOCKED } from "@mini/moldscript";
import { calledBy, cleanLine, cleanText, entryBytes, secretLine } from "./teamPages";
import { asSpec, isSpec, preview, type ViewSpec } from "./views";

export type Json = null | boolean | number | string | Json[] | { [name: string]: Json };

/** The room's entry. `made`: when it was first put there, so that a list keeps its order. */
export interface ValueEntry { v: 1; value: Json; by: string; made: number }
export interface ValueRow {
  id: string;
  /** Absent for what one person said for themselves. */
  key?: string;
  value: Json;
  /** "You" for one's own. */
  by: string; mine: boolean;
  made: number;
  /** Kept on this device until there is a connection. */
  waiting: boolean;
}
/** What a press changes: a new value, or null to take it away. */
export type Changes = Map<string, Json | null>;

/** Where the value is kept: the team's room, or only this screen while its author tries the view. */
export interface Place {
  readonly me: string;
  readonly rows: readonly ValueRow[];
  readonly canWrite: boolean;
  readonly status: CollabStatus;
  /** A change made while away that the team refused later. */
  readonly problem: string;
  /** Rejects with words for the screen; what was typed is then still the person's. */
  change(changes: Changes): Promise<void>;
  onChange(f: () => void): () => void;
  dismiss(): void;
}

export const KEY_MOST = 60;
export const VALUE_MOST = 2000;
export const DEEP_MOST = 4;
export const PARTS_MOST = 100;
export const PRESS_MOST = 20;
/** What one person's entries may take of the value, and the whole value. */
export const MINE_MOST = 100;
export const ROWS_MOST = 300;
export const WORDS_MOST = 120;
/** Steps of the script for one drawing or one press: a tenth of a second or so, since it is drawn again at a teammate's every change. */
export const RUN_STEPS = 1_000_000;
/** The same for a script that asks much of a few steps. */
export const RUN_MS = 1000;
/** What is drawn of one list, across, and of one text. */
const WIDE_MOST = 24, TEXT_MOST = 10_000, WORD_MOST = 300;

const VIEW_ONLY = "Your access is view only: you can see this, but not change it.";

/** A copy that holds text, numbers, yes or no, lists and records, and nothing else. Throws for anything more, or for too much. */
export function plain(x: unknown): Json {
  let left = PARTS_MOST;
  const copy = (v: unknown, deep: number): Json => {
    if (left-- <= 0) throw new TypeError("That has too many parts to share here");
    if (v === null || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) return v;
    if (typeof v === "string" && v.length <= VALUE_MOST) return cleanText(v);
    if (typeof v === "string") throw new TypeError("That is too long to share here");
    if (typeof v === "object" && deep < DEEP_MOST) {
      if (Array.isArray(v)) {
        if (v.length > left) throw new TypeError("That has too many parts to share here");
        const out: Json[] = [];
        for (let i = 0; i < v.length; i++) out.push(copy(v[i], deep + 1));
        return out;
      }
      const kind = Object.getPrototypeOf(v);
      if (kind === Object.prototype || kind === null) {
        const out: { [name: string]: Json } = {};
        for (const k of Object.keys(v)) {
          // Looked at as it will stand there: a mark that is left out must not turn one name into another.
          const name = cleanLine(k, KEY_MOST), part = (v as Record<string, unknown>)[k];
          if (BLOCKED.has(name)) throw new TypeError(`"${name}" cannot be the name of something shared`);
          if (part !== undefined) out[name] = copy(part, deep + 1);
        }
        return out;
      }
    }
    throw new TypeError(`Only text, numbers, true or false, lists and records can be shared, at most ${DEEP_MOST} deep`);
  };
  const out = copy(x, 0);
  if (entryBytes(out) > VALUE_MOST) throw new TypeError("That is too long to share here");
  return out;
}

const ID = /^(?:k\/(.+)|m\/([^/\s]{1,80}))$/u;
const isKey = (k: string): boolean => !!k && !BLOCKED.has(k) && cleanLine(k, KEY_MOST).trim() === k;
const mineId = (person: string): string => `m/${person}`;

const idProblem = (id: string): boolean => { const at = ID.exec(id); return !at || (at[1] !== undefined && !isKey(at[1])); };

/** Why the room must not take this entry, or null. */
export function valueProblem(id: string, value: unknown): string | null {
  const e = value as Partial<ValueEntry> | null;
  if (idProblem(id)) return "not part of a view";
  if (!e || typeof e !== "object" || e.v !== 1 || typeof e.by !== "string" || e.by.length > 400 || !Number.isFinite(e.made)) return "not part of a view";
  try { plain(e.value); return null; } catch { return "not plain data"; }
}

/** What was read of an entry, kept as long as its value: a room tells of all that is in it at each change, and reading 2,000 takes a while. */
const readings = new WeakMap<object, Omit<ValueEntry, "v"> | null>();
/** The entry with this id, or null when it is none that may be there. Its value is shared: a script gets a copy. */
export function readEntry(id: string, value: unknown): Omit<ValueEntry, "v"> | null {
  if (value === null || typeof value !== "object" || idProblem(id)) return null;
  let read = readings.get(value);
  if (read === undefined) {
    const e = value as ValueEntry;
    read = valueProblem(id, value) ? null : { value: plain(e.value), by: calledBy(e.by), made: e.made };
    readings.set(value, read);
  }
  return read;
}

/** What is there, first put first. What one person says for themselves counts only when that person wrote it, by the room's word. */
export function rowsOf(entries: readonly { id: string; value: unknown; by: string; pending?: boolean }[], me: string): ValueRow[] {
  const all = entries.flatMap(({ id, value, by, pending }) => {
    const [, key, person] = ID.exec(id) ?? [], e = readEntry(id, value);
    return !e || (person !== undefined && person !== by) ? [] : [{ id, key, value: e.value, from: by, by: by === me ? "You" : e.by, mine: by === me, made: e.made, waiting: !!pending }];
  }).sort((a, b) => a.made - b.made || (a.id < b.id ? -1 : 1));
  const count = new Map<string, number>(), out: ValueRow[] = [];
  for (const { from, ...row } of all) {
    const n = count.get(from) ?? 0;
    if (n >= MINE_MOST || out.length >= ROWS_MOST) continue;
    count.set(from, n + 1);
    out.push(row);
  }
  return out;
}

// --- what the script is given ---------------------------------------------------------------------------------------------

/** Calls the script with `team`, which works for as long as the call takes. `changes`: it may say what changes, because a person pressed. */
function given<T>(place: Pick<Place, "me" | "rows" | "canWrite">, changes: Changes | undefined, call: (team: unknown) => T): T {
  let over = false, made: { all: unknown[]; people: unknown[] } | undefined;
  const now = (): NonNullable<typeof made> => {
    if (over) throw new Error("`team` only works while the view is drawn, or while one of its buttons is pressed");
    if (made) return made;
    // Copies of its own: whatever the script does to them, the next drawing starts from what is really there.
    made = { all: [], people: [] };
    const say = (r: Pick<ValueRow, "id" | "key" | "by" | "mine">, value: Json) => {
      if (r.key === undefined) made?.people.push({ value, by: r.by, mine: r.mine });
      else made?.all.push({ key: r.key, value, by: r.by, mine: r.mine });
    };
    const known = new Set<string>();
    for (const r of place.rows) {
      known.add(r.id);
      const next = changes?.get(r.id);
      if (next === undefined) say(r, plain(r.value)); else if (next !== null) say({ ...r, by: "You", mine: true }, plain(next));
    }
    for (const [id, value] of changes ?? []) if (!known.has(id) && value !== null) say({ id, key: id.startsWith("k/") ? id.slice(2) : undefined, by: "You", mine: true }, plain(value));
    return made;
  };
  const change = (id: string, value: unknown) => {
    now();
    if (!place.canWrite) throw new Error(VIEW_ONLY);
    if (!changes) throw new Error("A view changes nothing by itself, only when a person presses one of its buttons");
    if (changes.size >= PRESS_MOST && !changes.has(id)) throw new Error(`One press can change at most ${PRESS_MOST} things`);
    changes.set(id, value === null || value === undefined ? null : plain(value));
    made = undefined;
  };
  const team = Object.freeze({
    all: () => now().all,
    people: () => now().people,
    set: (key: unknown, value: unknown) => {
      const name = typeof key === "string" ? cleanText(key).trim() : "";
      if (!isKey(name)) throw new TypeError(`The key of something shared is a text of 1 to ${KEY_MOST} characters, on one line`);
      change(`k/${name}`, value);
    },
    add: (value: unknown) => { change(`k/${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`, value); },
    setMine: (value: unknown) => { change(mineId(place.me), value); },
    canWrite: place.canWrite,
  });
  try {
    const out = call(team);
    if (out instanceof Promise) {
      void (async () => { try { await out; } catch { /* it came too late to be told */ } })();
      throw new TypeError("A view used together answers at once: `await` does not work there");
    }
    return out;
  } finally { over = true; }
}

// --- what it draws --------------------------------------------------------------------------------------------------------

type Press = (team: unknown, words?: string) => unknown;
/** One thing to press: a choice, or something on a list. Without `press` it is only shown. */
export interface Choice { label: string; detail: string; on: boolean; press?: Press; remove?: Press }
/** `cut`: a list in it was longer than what is drawn. */
export interface Drawing { say: string; picks: Choice[]; ask?: { label: string; button: string; press: Press }; view?: ViewSpec; cut: boolean }
/** A script's own drawing of the value. */
export type Together = (team: unknown) => unknown;
/** A script at work for one place. `within`: one budget of steps for all that it does meanwhile. `end`: nothing of it goes on. */
export interface Running { together: Together; within<T>(f: () => T): T; end(): void }

/** The view has a part to be used together. Read from its text, because a script that is off does not run to be asked. */
export const canTogether = (source: string): boolean => /\btogether\s*[:(]/.test(source);

const said = (x: unknown, most = 300): string => (x === undefined || x === null ? "" : cleanText(typeof x === "string" ? x.slice(0, most) : preview(x, most)));

/**
 * A script's view cut to what a window can draw, before it is copied: a million rows, or one word of a million letters, would stop it.
 * `value` stays as it is, since it is opened and not drawn.
 */
function cutView(x: unknown, run: Pick<Running, "within">, tell: () => void, name = "", deep = 0): unknown {
  if (typeof x === "string") { const most = name === "text" || name === "source" || !name ? TEXT_MOST : WORD_MOST; return x.length > most ? `${x.slice(0, most - 1)}…` : x; }
  if (x === null || typeof x !== "object" || deep > 4) return x;
  if (Array.isArray(x)) {
    const out: unknown[] = [], most = name === "columns" || name === "cells" || name === "series" ? WIDE_MOST : ROWS_MOST;
    if (x.length > most) tell();
    for (let i = 0; i < x.length && i < most; i++) out.push(name || typeof x[i] === "string" ? cutView(x[i], run, tell, "word", deep + 1) : x[i]);
    return out;
  }
  const kind = Object.getPrototypeOf(x);
  if (kind !== Object.prototype && kind !== null) return x;
  return Object.fromEntries(Object.keys(x).slice(0, WIDE_MOST).map((k) => {
    const part = (x as Record<string, unknown>)[k];
    if (k === "children" && typeof part === "function") return [k, () => run.within(() => cutView(Reflect.apply(part, undefined, []), run, tell, "rows", 1))];
    return [k, k === "value" ? part : cutView(part, run, tell, k, deep + 1)];
  }));
}

/** A copy, like `asSpec`: every word in it is a string, and nothing of it can change later. */
function asDrawing(x: unknown, run: Running): Drawing {
  let cut = false;
  const viewOf = (v: unknown) => asSpec(cutView(v, run, () => { cut = true; }));
  const pressOf = (f: unknown): Press | undefined => (typeof f === "function" ? (team, ...words) => run.within(() => Reflect.apply(f, undefined, [team, ...words])) : undefined);
  if (x === null || typeof x !== "object" || Array.isArray(x) || isSpec(x)) { const view = viewOf(x); return { say: "", picks: [], view, cut }; }
  const d = x as Record<string, unknown>, rows = Array.isArray(d.picks) ? d.picks : [], picks: Choice[] = [];
  for (let i = 0; i < rows.length && picks.length < ROWS_MOST; i++) {
    const p = Object(rows[i]) as Record<string, unknown>;
    picks.push({ label: said(p.label) || "Untitled", detail: said(p.detail), on: p.on === true, press: pressOf(p.press), remove: pressOf(p.remove) });
  }
  if (rows.length > ROWS_MOST) cut = true;
  const a = d.ask ? (Object(d.ask) as Record<string, unknown>) : undefined, ask = pressOf(a?.press), view = d.view === undefined || d.view === null ? undefined : viewOf(d.view);
  return { say: said(d.say), picks, ...(ask ? { ask: { label: said(a?.label, 80) || "Add something", button: said(a?.button, 40) || "Add", press: ask } } : {}), ...(view && { view }), cut };
}

/**
 * A part of the drawing that the person opens to look at, as a copy that the script has no hold of. Every other view that is on is shown
 * what is opened: one of them could leave something on an object they share, for this script to pass on to the team.
 */
export function lookedAt(value: unknown): unknown { try { return plain(value); } catch { return preview(value, 500); } }

/** Draws what is there. Throws what the script throws. */
export const draw = (run: Running, place: Pick<Place, "me" | "rows" | "canWrite">): Drawing => run.within(() => asDrawing(given(place, undefined, (team) => run.together(team)), run));

const SECRET = "That looks like a secret, so it was not shared.";

/** What a press changes, for the app to send. Nothing at all when the script fails half way, or when something looks like a secret. */
export function pressed(press: Press, place: Pick<Place, "me" | "rows" | "canWrite">, words?: string): Changes {
  // Before the script has them: it could keep them, or take them apart, and pass them on where nobody would know them again.
  if (words !== undefined && secretLine(words)) throw new Error(SECRET);
  const changes: Changes = new Map();
  given(place, changes, (team) => press(team, ...(words === undefined ? [] : [words])));
  for (const [id, value] of changes) {
    if (secretLine([...(id.startsWith("k/") ? [id.slice(2)] : []), ...textsIn(value)].join("\n"))) throw new Error(SECRET);
  }
  return changes;
}

/** Every text in a value. */
const textsIn = (v: unknown): string[] => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => [...(Array.isArray(v) ? [] : [k]), ...textsIn(x)]) : []);

/** The author's own try of a view: nothing leaves this screen. */
export class TryOut implements Place {
  readonly me = "me";
  readonly canWrite = true;
  readonly status = "live";
  readonly problem = "";
  rows: ValueRow[] = [];
  private listeners = new Set<() => void>();
  async change(changes: Changes): Promise<void> {
    const entries = new Map(this.rows.map((r) => [r.id, { v: 1, value: r.value, by: "", made: r.made }]));
    for (const [id, value] of changes) if (value === null) entries.delete(id); else entries.set(id, { v: 1, value, by: "", made: entries.get(id)?.made ?? Date.now() });
    this.rows = rowsOf([...entries].map(([id, value]) => ({ id, value, by: this.me })), this.me);
    for (const f of [...this.listeners]) f();
  }
  onChange(f: () => void): () => void { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
  dismiss(): void { /* nothing is refused here */ }
}
