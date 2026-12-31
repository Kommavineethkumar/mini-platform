// What Tables remembers on this device, in its own storage (`storage.kv`, which the host keeps apart for each workspace): the files
// opened here with the place each was left at, and changes that are not saved yet. Never a file's contents beyond what the person
// typed. One key for each file, so two windows never write over each other's list. Pure but for the storage it is given.
import type { RowSort } from "@mini/tables";
import type { Named, Shape, Typed } from "./edits";
import { type Made, readMade } from "./made";
import { readWork } from "@mini/tables/work";
import { type Look, readLook } from "./views/look";
import { readSaved, type SavedList } from "./views/saved";

export const FILE_PREFIX = "tables:file:";
export const DRAFT_PREFIX = { now: "tables:draft:", aside: "tables:aside:" } as const;
/** `aside`: changes typed into another version of the file, waiting for the person to put them back or leave them out. */
export const MADE_PREFIX = "tables:new:";
/** Views the person saved, a key for each file (views/saved.ts). */
export const VIEWS_PREFIX = "tables:views:";
export type DraftKind = keyof typeof DRAFT_PREFIX;
export const MAX_RECENT = 30;
/** The host keeps at most 1 MB under one key (crates/mini-caps/src/kv.rs). */
export const MAX_DRAFT_BYTES = 900 * 1024;

/** The slice of `mini.kv` used here. The workspace guards each call: the host refuses one that comes after the person went elsewhere. */
export interface Store {
  get(key: string, workspace?: string): Promise<unknown>;
  set(key: string, value: unknown, workspace?: string): Promise<void>;
  delete(key: string, workspace?: string): Promise<void>;
  getPrefix(prefix: string, limit?: number, workspace?: string): Promise<{ key: string; value: unknown }[]>;
  /** Replace a value only while it is still `expected`; undefined where the host cannot. */
  compareExchange?(key: string, expected: unknown, replacement: unknown, workspace?: string): Promise<boolean | undefined>;
}

/** Where the person was on one sheet. */
export interface SheetPlace {
  sort: RowSort | null; words: string; top: number; left: number;
  /** The question, the conditions and the chosen group. Only the sheet itself can say whether they still fit it (asking.ts, unpackAsk). */
  ask?: unknown;
  /** Which view it is seen in, and what was chosen there (views/look.ts). Left out: the table. */
  look?: Look;
  /** The saved view it was put to. */
  saved?: string;
}
export interface Recent {
  path: string;
  at: number;
  /** Cells changed here and not saved. */
  unsaved?: number;
  /** The sheet in front, by its place in the file. */
  sheet?: number;
  places?: Record<string, SheetPlace>;
}
/** Changes not saved, tied to the file they were typed into. */
export interface Draft {
  path: string; at: number;
  size: number; mtime: number; print: string;
  /** Rows each sheet had, so a row added at its end is still one when the file has grown. */
  rows: Record<string, number>;
  cells: Typed[];
  /** The rows and columns of a sheet, where they are not those of the file. */
  shapes?: Record<string, Shape>;
  /** How many columns those sheets had. */
  wide?: Record<string, number>;
  /** How many changes these are to the person. Left out: one for each cell. */
  n?: number;
}
export const changesOf = (d: Draft): number => d.n ?? d.cells.length;

/** What the keys below and those of `newKey` are made of, in the order storage keeps them in. */
const KEY_LETTERS = "0123456789abcdefghijklmnopqrstuvwxyz";
/** A path can be longer than a key may be, so the key is its hash and the value names the path. */
export function pathKey(path: string): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < path.length; i++) { const c = path.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b); }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

const whole = (n: unknown, max = Number.MAX_SAFE_INTEGER): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= max;
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

export function readPlace(raw: unknown): SheetPlace | null {
  const p = rec(raw);
  if (!p) return null;
  const s = rec(p.sort);
  const also = (Array.isArray(s?.also) ? s.also : []).map(rec).flatMap((t) => (t && whole(t.column) ? [{ column: t.column, down: t.down === true }] : [])).slice(0, 2);
  return { sort: s && whole(s.column) ? { column: s.column, down: s.down === true, ...(also.length ? { also } : {}) } : null, words: typeof p.words === "string" ? p.words.slice(0, 200) : "", top: whole(p.top) ? p.top : 0, left: whole(p.left) ? p.left : 0, ...(rec(p.ask) ? { ask: p.ask } : {}), ...(readLook(p.look) ? { look: readLook(p.look) } : {}), ...(typeof p.saved === "string" ? { saved: p.saved.slice(0, 64) } : {}) };
}
export function readRecent(raw: unknown): Recent | null {
  const r = rec(raw);
  if (!r || typeof r.path !== "string" || !r.path || !whole(r.at)) return null;
  const places: Record<string, SheetPlace> = {};
  for (const [k, v] of Object.entries(rec(r.places) ?? {}).slice(0, 100)) { const p = readPlace(v); if (p) places[k] = p; }
  return { path: r.path, at: r.at, places, ...(whole(r.unsaved) && r.unsaved ? { unsaved: r.unsaved } : {}), ...(whole(r.sheet, 10_000) ? { sheet: r.sheet } : {}) };
}
function readShape(raw: unknown): Shape | null {
  const s = rec(raw), out: { rows?: [number, number][]; columns?: Named[] } = {};
  if (!s) return null;
  if (s.rows !== undefined) {
    if (!Array.isArray(s.rows)) return null;
    out.rows = [];
    for (const r of s.rows) { if (!Array.isArray(r) || !whole(r[0], 20_000_000) || !whole(r[1], 2_000_000)) return null; out.rows.push([r[0], r[1]]); }
  }
  if (s.columns !== undefined) {
    if (!Array.isArray(s.columns) || !s.columns.length) return null;
    out.columns = [];
    for (const c of s.columns) { if (!Array.isArray(c) || !whole(c[0], 20_000) || typeof c[1] !== "string") return null; const work = c[2] === undefined ? undefined : readWork(c[2]); if (work === null) return null; out.columns.push({ col: c[0], name: c[1], ...(work ? { work } : {}) }); }
  }
  return out;
}
/** Anything malformed is dropped rather than half put back: these are the person's own words going into their file. */
export function readDraft(raw: unknown, path: string): Draft | null {
  const d = rec(raw), rows: Record<string, number> = {};
  if (!d || d.path !== path || !whole(d.at) || !whole(d.size) || !whole(d.mtime) || typeof d.print !== "string" || !Array.isArray(d.cells)) return null;
  for (const [k, v] of Object.entries(rec(d.rows) ?? {})) if (whole(v)) rows[k] = v;
  const cells = d.cells.map((c): Typed | null => (Array.isArray(c) && whole(c[0], 10_000) && whole(c[1], 20_000_000) && whole(c[2], 20_000) && typeof c[3] === "string" ? { sheet: c[0], row: c[1], col: c[2], text: c[3] } : null));
  const shapes: Record<string, Shape> = {};
  for (const [k, v] of Object.entries(rec(d.shapes) ?? {})) { const one = readShape(v); if (!one || rows[k] === undefined) return null; shapes[k] = one; }
  const any = Object.keys(shapes).length > 0, wide: Record<string, number> = {};
  for (const [k, v] of Object.entries(rec(d.wide) ?? {})) if (whole(v)) wide[k] = v;
  return (cells.length || any) && cells.every((c): c is Typed => !!c) ? { path, at: d.at, size: d.size, mtime: d.mtime, print: d.print, rows, cells, ...(any ? { shapes, wide } : {}), ...(whole(d.n) && d.n ? { n: d.n } : {}) } : null;
}
const NOT_READ = "Changes from another day could not be read. They were left as they are.";
const packed = (d: Draft) => ({
  ...d, cells: d.cells.map((c) => [c.sheet, c.row, c.col, c.text]),
  ...(d.shapes ? { shapes: Object.fromEntries(Object.entries(d.shapes).map(([k, s]) => [k, { ...s, ...(s.columns ? { columns: s.columns.map((c) => [c.col, c.name, ...(c.work ? [c.work] : [])]) } : {}) }])) } : {}),
});

export class Keep {
  constructor(private readonly store: Store, private readonly workspace?: string) {}
  /** What is still on its way to the list, so reading it right after a change finds the change. */
  private onItsWay = new Set<Promise<unknown>>();
  private send(p: Promise<void>): Promise<void> {
    const done: Promise<unknown> = p.catch(() => { /* the caller hears it */ }).finally(() => { this.onItsWay.delete(done); });
    this.onItsWay.add(done);
    return p;
  }

  /** Everything kept under keys that begin like this. Storage gives the first so many, in the order of their keys, so where there are more the others are asked for by the next letter of their key. */
  private async every(prefix: string, limit: number): Promise<{ key: string; value: unknown }[]> {
    const rows = await this.store.getPrefix(prefix, limit, this.workspace), last = rows.at(-1)?.key;
    if (rows.length < limit || !last?.startsWith(prefix) || last.length <= prefix.length) return rows;
    const from = KEY_LETTERS.indexOf(last[prefix.length]);
    if (from < 0) return rows;
    const out = rows.filter((r) => KEY_LETTERS.indexOf(r.key[prefix.length]) < from);
    for (const letter of KEY_LETTERS.slice(from)) out.push(...await this.every(prefix + letter, limit));
    return out;
  }
  /** The files opened here, newest first. */
  async recents(tidy = true): Promise<Recent[]> {
    await Promise.all(this.onItsWay);
    const rows = await this.every(FILE_PREFIX, 500);
    const all = rows.map((r) => readRecent(r.value)).filter((r): r is Recent => !!r).sort((a, b) => b.at - a.at);
    // The ones past the limit go, except where changes are waiting.
    if (tidy) for (const old of all.slice(MAX_RECENT)) if (!old.unsaved) void this.forget(old.path).catch(() => { /* the next look tries again */ });
    return all.filter((r, i) => i < MAX_RECENT || r.unsaved);
  }
  async recent(path: string): Promise<Recent | null> {
    const r = readRecent(await this.store.get(FILE_PREFIX + pathKey(path), this.workspace));
    return r?.path === path ? r : null;
  }
  remember(r: Recent): Promise<void> { return this.send(this.store.set(FILE_PREFIX + pathKey(r.path), r, this.workspace)); }
  forget(path: string): Promise<void> { return this.send(this.store.delete(FILE_PREFIX + pathKey(path), this.workspace)); }

  async draft(path: string, kind: DraftKind = "now"): Promise<Draft | null> {
    const key = DRAFT_PREFIX[kind] + pathKey(path), raw = await this.store.get(key, this.workspace);
    if (kind === "now") this.known.set(key, raw ?? undefined);
    return readDraft(raw, path);
  }
  /** Changes typed into a file with exactly these bytes, whatever it is called: the same file may have another name by now. */
  async draftsOf(print: string): Promise<Draft[]> {
    const rows = await this.every(DRAFT_PREFIX.now, 200);
    return rows.flatMap((r) => {
      const path = rec(r.value)?.path, d = typeof path === "string" ? readDraft(r.value, path) : null;
      if (d?.print !== print) return [];
      this.known.set(DRAFT_PREFIX.now + pathKey(d.path), r.value); // so that dropping them later is measured from here
      return [d];
    });
  }
  /** The changes kept for each file as this window last read or wrote them. Anything else there is another window's. */
  private known = new Map<string, unknown>();
  /** What was sent last, for a write that landed although its answer was lost. */
  private sent = new Map<string, string | undefined>();
  /** Writes of drafts, one at a time: each is measured from the one before. */
  private writing: Promise<unknown> = Promise.resolve();
  /** Keeps `next` for `path` (undefined: nothing), without losing what another window with the same file open keeps there. */
  private put(path: string, next: unknown): Promise<void> {
    const done = this.writing.then(async () => {
      const key = DRAFT_PREFIX.now + pathKey(path), last = this.sent.get(key);
      this.sent.set(key, JSON.stringify(next));
      for (let tries = 0; tries < 5; tries++) {
        const have = this.known.get(key);
        if (have !== undefined && JSON.stringify(have) !== last && !readDraft(have, path)) {
          // Not read here, so not this window's to let go: it waits aside, where nothing else is put over it either.
          if (next === undefined) return;
          const at = DRAFT_PREFIX.aside + pathKey(path);
          if ((await this.store.get(at, this.workspace) ?? undefined) !== undefined) throw new Error(NOT_READ);
          await this.store.set(at, have, this.workspace);
        }
        const swapped = await this.store.compareExchange?.(key, this.known.get(key), next, this.workspace);
        if (swapped === undefined) await (next === undefined ? this.store.delete(key, this.workspace) : this.store.set(key, next, this.workspace));
        if (swapped !== false) { this.known.set(key, next); return; }
        const raw = await this.store.get(key, this.workspace), theirs = JSON.stringify(raw) === last ? null : readDraft(raw, path);
        // Nothing of this window is left to keep, and what is there is the other's.
        if (theirs && next === undefined) return;
        // Set aside, where the file's changes from another day wait too: those are of another version of it and stay.
        const aside = theirs && await this.draft(path, "aside");
        if (theirs && (aside ? aside.print === theirs.print : (await this.store.get(DRAFT_PREFIX.aside + pathKey(path), this.workspace) ?? undefined) === undefined)) await this.store.set(DRAFT_PREFIX.aside + pathKey(path), raw, this.workspace);
        this.known.set(key, raw ?? undefined);
      }
      throw new Error("Another window kept changing the same file.");
    });
    this.writing = done.catch(() => { /* the caller hears it */ });
    return done;
  }
  /** False when the changes are more than this device keeps: the person is then asked before they would be lost. */
  async keepDraft(d: Draft, kind: DraftKind = "now"): Promise<boolean> {
    if (!fitsDraft(d)) return false;
    if (kind === "now") { await this.put(d.path, packed(d)); return true; }
    const key = DRAFT_PREFIX.aside + pathKey(d.path), was = await this.store.get(key, this.workspace) ?? undefined;
    if (was !== undefined && !readDraft(was, d.path)) return false;
    await this.store.set(key, packed(d), this.workspace);
    return true;
  }
  /** Tables that are not a file yet, newest first. */
  async made(): Promise<Made[]> {
    await Promise.all(this.onItsWay);
    return (await this.every(MADE_PREFIX, 100)).map((r) => readMade(r.value)).filter((m): m is Made => !!m).sort((a, b) => b.at - a.at);
  }
  /** False when it is more than this device keeps. */
  async keepMade(m: Made): Promise<boolean> { if (!fitsMade(m)) return false; await this.send(this.store.set(MADE_PREFIX + m.key, m, this.workspace)); return true; }
  dropMade(key: string): Promise<void> { return this.send(this.store.delete(MADE_PREFIX + key, this.workspace)); }

  /** The saved views of a file, or of a table that is no file yet (`new:` and its key). */
  async views(owner: string): Promise<SavedList> { return readSaved(await this.store.get(VIEWS_PREFIX + pathKey(owner), this.workspace), owner); }
  /** Changes them as they are kept now, so that what another window saved meanwhile stays. */
  async changeViews(owner: string, how: (l: SavedList) => SavedList): Promise<SavedList> {
    const key = VIEWS_PREFIX + pathKey(owner);
    for (let tries = 0; tries < 6; tries++) {
      const raw = await this.store.get(key, this.workspace) ?? undefined, next = how(readSaved(raw, owner)), value = next.views.length ? { owner, ...next } : undefined;
      if (raw === undefined && value === undefined) return next;
      const swapped = await this.store.compareExchange?.(key, raw, value, this.workspace);
      if (swapped === undefined) await (value ? this.store.set(key, value, this.workspace) : this.store.delete(key, this.workspace));
      if (swapped !== false) return next;
    }
    throw new Error("Another window kept changing the same views.");
  }

  dropDraft(path: string, kind: DraftKind = "now"): Promise<void> { return kind === "now" ? this.put(path, undefined) : this.store.delete(DRAFT_PREFIX[kind] + pathKey(path), this.workspace); }
}

/**
 * Changes that wait beside a file, and later ones that have to wait too: both as one, the later over the earlier. Rows added at the end
 * come after one another. Null where rows or columns came or went in either, for those only fit the file they were made in.
 */
export function bothDrafts(first: Draft, then: Draft): Draft | null {
  if (first.shapes || then.shapes) return null;
  const cells = new Map<string, Typed>(), rows = { ...first.rows, ...then.rows }, end = { ...rows }, lay = (c: Typed): void => { cells.set(`${c.sheet} ${c.row}:${c.col}`, c); };
  for (const c of then.cells) end[c.sheet] = Math.max(end[c.sheet] ?? 0, c.row + 1);
  for (const c of first.cells) { const had = first.rows[c.sheet]; lay(had !== undefined && c.row >= had ? { ...c, row: end[c.sheet] + c.row - had } : c); }
  then.cells.forEach(lay);
  // Put together once already, if the later ones could not be let go of then.
  if (first.at === then.at && then.cells.every((c) => first.cells.some((x) => x.sheet === c.sheet && x.row === c.row && x.col === c.col && x.text === c.text))) return first;
  const { n: _, ...rest } = then;
  return { ...rest, rows, cells: [...cells.values()] };
}
export const fitsDraft = (d: Draft): boolean => new TextEncoder().encode(JSON.stringify(packed(d))).length <= MAX_DRAFT_BYTES;
export const fitsMade = (m: Made): boolean => new TextEncoder().encode(JSON.stringify(m)).length <= MAX_DRAFT_BYTES;
