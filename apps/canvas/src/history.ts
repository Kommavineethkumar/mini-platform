// Board history: the board as it was at moments in the past, to play back, restore, or copy shapes out of.
// (Not the Review lab's "versions", which are frames the Agent proposes: nextVersion.ts.)
//
// Storage. A second room beside the board's, `canvas-history`, same scope and members. One entry is one moment, and it
// holds a delta, not a board: the shapes set and the ids deleted since the moment it names as its `base` (null: the
// empty board). A board is read by folding the deltas from the root. Two editors who record at once both name the same
// base, so both moments are exact whatever order they arrive in. A delta too large for one entry is written as a chain
// of hidden entries ("carries") ending in the visible moment, which is written last: a chain cut short is never seen.
//
// Staying under the room's caps (2000 entries, 4 MB, 64 KB an entry: sdk/types/collab.ts) is `thinStep`, one safe write
// at a time: hide a moment (it stays for those built on it), fold a hidden entry into its only dependent, drop hidden
// entries nothing depends on, and rewrite the oldest moment as a fresh snapshot when its chain holds more than it needs.
// Pure: the room and the clock are useBoardHistory.tsx.
import { between } from "./fractional";
import { buildTree, isConnector, validShape, withContents, type Doc, type DocOp, type End, type Shape, type ShapeId } from "./model";
import { Layout } from "./spatial";
import { apply, placementOf } from "./transform";

export const HISTORY_ROOM = "canvas-history";
/** A copy board's history: its own room name with the prefix swapped, so it is as long and as unique. */
export const HISTORY_COPY_PREFIX = "canvas.past.";

export interface HistoryLimits {
  /** Moments on the timeline. */
  moments: number;
  /** Entries in the room, hidden ones included. */
  entries: number;
  /** Bytes in the room. */
  bytes: number;
  /** Bytes in one entry. */
  entryBytes: number;
  /** The board has been still this long: a good time to record. */
  quietMs: number;
  /** Moments are at least this far apart, */
  gapMs: number;
  /** and unrecorded work is never older than this, however busy the board. */
  longestMs: number;
  /** How long the editors who are not the recorder leave it to the one who is. */
  standbyMs: number;
  /** A hidden entry nothing depends on is dropped once it has been hidden this long. */
  graceMs: number;
  /** An entry whose base never arrived is dropped after this long. */
  orphanMs: number;
}

/** The portal allows 2000 entries, 4 MB and 64 KB an entry: history keeps well inside each. */
export const HISTORY_LIMITS: HistoryLimits = {
  moments: 120, entries: 400, bytes: 3 * 1024 * 1024, entryBytes: 48 * 1024,
  quietMs: 15_000, gapMs: 60_000, longestMs: 5 * 60_000, standbyMs: 30_000, graceMs: 10 * 60_000, orphanMs: 24 * 3_600_000,
};
/** What the room is opened with: the portal's most for one entry, above `entryBytes` so a rewrite has room. */
export const HISTORY_ENTRY_MAX = 64 * 1024;
/** What an entry costs beside its JSON (the portal counts its per-field version numbers too). */
const ENTRY_OVERHEAD = 160;
const MAX_NAMES = 8, MAX_NAME = 80;

export type MomentId = string;
export type MomentNote = "before-restore";

/** One entry of the history room. */
export interface Moment {
  v: 1;
  /** When it was recorded, by the recorder's clock (never before its base). */
  at: number;
  /** Who changed the board since the moment before, by name. Empty when nobody was seen to. */
  by: string[];
  /** The moment this delta is applied to. Null: the empty board. */
  base: MomentId | null;
  /** Shapes created or changed since the base, whole. */
  set: Record<string, Shape>;
  /** Shapes deleted since the base. */
  del: ShapeId[];
  /** Set (to when) on an entry that is not on the timeline: it is there for the entries built on it. */
  hidden?: number;
  note?: MomentNote;
}

export interface Delta { set: Record<string, Shape>; del: ShapeId[] }
/** An entry as the room hands it over. */
export interface HistoryEntry { id: string; value: Moment; seq: number }

const MOMENT_ID = /^m[0-9a-z]{9}-[0-9a-z]{1,24}$/;
const MOMENT_KEYS = new Set(["v", "at", "by", "base", "set", "del", "hidden", "note"]);
const isId = (s: unknown): s is ShapeId => typeof s === "string" && /^[a-z0-9]{1,16}:\d{1,9}$/.test(s);
const isTime = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;

/** Sorts by time: the moment's time in base 36, then who wrote it. */
export function momentId(at: number, client: string, n: number): MomentId {
  const who = `${client}${n.toString(36)}`.toLowerCase().replace(/[^0-9a-z]/g, "").slice(-24) || "0";
  return `m${Math.max(0, Math.floor(at)).toString(36).padStart(9, "0").slice(-9)}-${who}`;
}

/** The history room's `validate`: a malformed entry is refused on the way in and skipped on the way out. */
export function validMoment(id: string, value: unknown): string | null {
  if (!MOMENT_ID.test(id)) return "a moment's id is m<time>-<writer>";
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "a moment is an object";
  const m = value as Record<string, unknown>;
  for (const k of Object.keys(m)) if (!MOMENT_KEYS.has(k)) return `a moment has no ${k}`;
  if (m.v !== 1) return "unknown moment version";
  if (!isTime(m.at)) return "a moment has a time";
  if (!Array.isArray(m.by) || m.by.length > MAX_NAMES || !m.by.every((n) => typeof n === "string" && n.length > 0 && n.length <= MAX_NAME)) return "by is a short list of names";
  if (m.base !== null && (typeof m.base !== "string" || !MOMENT_ID.test(m.base) || m.base === id)) return "base is another moment or null";
  if (m.hidden !== undefined && !isTime(m.hidden)) return "hidden is a time";
  if (m.note !== undefined && m.note !== "before-restore") return "unknown note";
  if (typeof m.set !== "object" || m.set === null || Array.isArray(m.set)) return "set is a map of shapes";
  for (const [sid, shape] of Object.entries(m.set as Record<string, unknown>)) {
    const problem = validShape(sid, shape);
    if (problem) return `shape ${sid}: ${problem}`;
  }
  if (!Array.isArray(m.del) || !m.del.every(isId)) return "del is a list of shape ids";
  if (new Set(m.del).size !== m.del.length) return "del names a shape twice";
  if (m.del.some((sid) => sid in (m.set as object))) return "a shape is both set and deleted";
  return null;
}

// ---- deltas ----

/** JSON with its keys in order, so two shapes that say the same thing read the same. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (typeof v !== "object" || v === null) return JSON.stringify(v) ?? "null";
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
}
export const sameShape = (a: Shape | undefined, b: Shape | undefined): boolean => a === b || (!!a && !!b && stable(a) === stable(b));

export const byteLength = (s: string): number => new TextEncoder().encode(s).length;
/** What an entry costs the room. */
export const momentBytes = (m: Moment): number => byteLength(JSON.stringify(m)) + ENTRY_OVERHEAD;

/** What turns `from` into `to`. */
export function deltaOf(from: Doc, to: Doc): Delta {
  const set: Record<string, Shape> = {}, del: ShapeId[] = [];
  for (const [id, s] of to) if (!sameShape(from.get(id), s)) set[id] = s;
  for (const id of from.keys()) if (!to.has(id)) del.push(id);
  return { set, del };
}
export const emptyDelta = (d: Delta): boolean => d.del.length === 0 && Object.keys(d.set).length === 0;

export function applyDelta(doc: Doc, d: Delta): Doc {
  const next = new Map(doc);
  for (const id of d.del) next.delete(id);
  for (const [id, s] of Object.entries(d.set)) next.set(id as ShapeId, s);
  return next;
}

/** One delta that does what `first` then `then` do. */
export function compose(first: Delta, then: Delta): Delta {
  const set: Record<string, Shape> = {};
  const gone = new Set(then.del);
  for (const [id, s] of Object.entries(first.set)) if (!gone.has(id as ShapeId)) set[id] = s;
  Object.assign(set, then.set);
  const del = [...new Set([...first.del, ...then.del])].filter((id) => !(id in then.set));
  return { set, del };
}

/** A delta as several, applied in order, each small enough for one entry. Always at least one. */
export function splitDelta(d: Delta, entryBytes: number): Delta[] {
  // Room for the rest of the entry (time, names, base, brackets) beside the shapes.
  const budget = Math.max(1024, entryBytes - ENTRY_OVERHEAD - (MAX_NAMES * (MAX_NAME * 3 + 3) + 160));
  const out: Delta[] = [];
  let cur: Delta = { set: {}, del: [] }, size = 0;
  const add = (cost: number, put: (into: Delta) => void) => {
    if (size > 0 && size + cost > budget) { out.push(cur); cur = { set: {}, del: [] }; size = 0; }
    put(cur); size += cost;
  };
  for (const id of d.del) add(byteLength(JSON.stringify(id)) + 1, (into) => into.del.push(id));
  for (const [id, s] of Object.entries(d.set)) add(byteLength(JSON.stringify(id)) + byteLength(JSON.stringify(s)) + 2, (into) => { into.set[id] = s; });
  out.push(cur);
  return out;
}

// ---- the timeline ----

/** A moment on the timeline. */
export interface MomentInfo { id: MomentId; at: number; by: readonly string[]; note?: MomentNote }

export interface Timeline {
  /** Oldest first. Only moments whose whole chain is there. */
  moments: readonly MomentInfo[];
  /** The board at a moment (hidden ones too), or null when its chain is broken. */
  docAt(id: MomentId): Doc | null;
  entries: ReadonlyMap<MomentId, HistoryEntry>;
  /** The entries built directly on each entry. */
  dependents: ReadonlyMap<MomentId, readonly MomentId[]>;
  /** Entries whose base is missing somewhere up the chain, or whose chain loops. */
  broken: readonly MomentId[];
  bytes: number;
}

const DOCS_KEPT = 24;

/** Read the room. Entries that fail `validMoment` are left out, as are those that cannot be traced to a root. */
export function readTimeline(raw: readonly { id: string; value: unknown; seq?: number }[]): Timeline {
  const entries = new Map<MomentId, HistoryEntry>();
  for (const e of raw) if (validMoment(e.id, e.value) === null) entries.set(e.id, { id: e.id, value: e.value as Moment, seq: e.seq ?? 0 });
  const dependents = new Map<MomentId, MomentId[]>();
  for (const e of entries.values()) if (e.value.base !== null) dependents.set(e.value.base, [...(dependents.get(e.value.base) ?? []), e.id]);

  // Whether each entry reaches a root: walked once, every entry on a walked path settled together.
  const sound = new Map<MomentId, boolean>();
  for (const start of entries.keys()) {
    const path: MomentId[] = [];
    let at: MomentId | null = start, ok = true;
    while (at !== null) {
      const known = sound.get(at);
      if (known !== undefined) { ok = known; break; }
      const e = entries.get(at);
      if (!e || path.includes(at)) { ok = false; break; }
      path.push(at);
      at = e.value.base;
    }
    for (const id of path) sound.set(id, ok);
  }
  const broken = [...entries.keys()].filter((id) => !sound.get(id)).sort();
  const moments: MomentInfo[] = [...entries.values()]
    .filter((e) => sound.get(e.id) && e.value.hidden === undefined)
    .sort((a, b) => a.value.at - b.value.at || (a.id < b.id ? -1 : 1))
    .map((e) => ({ id: e.id, at: e.value.at, by: e.value.by, ...(e.value.note ? { note: e.value.note } : {}) }));

  // The few boards last asked for are kept: playing forward folds one delta a step.
  const kept = new Map<MomentId, Doc>();
  const docAt = (id: MomentId): Doc | null => {
    if (!sound.get(id)) return null;
    const chain: HistoryEntry[] = [];
    let doc: Doc = new Map(), at: MomentId | null = id;
    while (at !== null) {
      const hit = kept.get(at);
      if (hit) { doc = hit; break; }
      const e: HistoryEntry | undefined = entries.get(at);
      if (!e) return null;
      chain.push(e);
      at = e.value.base;
    }
    for (const e of chain.reverse()) doc = applyDelta(doc, e.value);
    kept.delete(id); kept.set(id, doc);
    const eldest = kept.keys().next();
    if (kept.size > DOCS_KEPT && !eldest.done) kept.delete(eldest.value);
    return doc;
  };
  let bytes = 0;
  for (const e of entries.values()) bytes += momentBytes(e.value);
  return { moments, docAt, entries, dependents, broken, bytes };
}

/** What changed between two boards, for the view to say and to mark. */
export interface DocDiff { added: ShapeId[]; changed: ShapeId[]; removed: ShapeId[] }
export function diffDocs(from: Doc, to: Doc): DocDiff {
  const added: ShapeId[] = [], changed: ShapeId[] = [], removed: ShapeId[] = [];
  for (const [id, s] of to) { const was = from.get(id); if (!was) added.push(id); else if (!sameShape(was, s)) changed.push(id); }
  for (const id of from.keys()) if (!to.has(id)) removed.push(id);
  return { added, changed, removed };
}
const count = (n: number, what: string) => `${n} ${what}`;
/** "2 added, 1 changed", or "No changes". */
export function diffText(d: DocDiff): string {
  const parts = [d.added.length && count(d.added.length, "added"), d.changed.length && count(d.changed.length, "changed"), d.removed.length && count(d.removed.length, "removed")].filter(Boolean);
  return parts.length ? parts.join(", ") : "No changes";
}

// ---- recording ----

export interface RecordState {
  /** When the first change not yet in a moment was made. Null: nothing to record. */
  dirtySince: number | null;
  /** When the latest change was made. */
  lastChange: number;
  /** When the newest moment in the room was recorded (by anyone). Null: there is none. */
  lastMoment: number | null;
}

/** Whether to record now. The first moment waits only for the board to go quiet. */
export function recordDue(s: RecordState, now: number, l: Pick<HistoryLimits, "quietMs" | "gapMs" | "longestMs">): boolean {
  if (s.dirtySince === null) return false;
  const quiet = now - s.lastChange >= l.quietMs;
  if (s.lastMoment === null) return quiet;
  if (now - s.dirtySince >= l.longestMs && now - s.lastMoment >= l.gapMs) return true;
  return quiet && now - s.lastMoment >= l.gapMs;
}

/**
 * One editor records: of the people here who can write, the one whose id sorts first. The others keep the same watch
 * `standbyMs` behind, so a recorder who has stalled or just left is covered. (Two devices of one person both lead, and
 * a standby can fall due as the recorder comes back: when both record at once, `twinOf` finds the second moment.)
 */
export function leads(self: string, writers: readonly string[]): boolean {
  return writers.every((id) => self <= id);
}

/** The entries that add the board as it is now after `head`, in the order to write them. Empty: nothing changed. */
export function recordEntries(
  t: Timeline, doc: Doc, o: { at: number; by: readonly string[]; note?: MomentNote; id: (n: number) => MomentId; limits: Pick<HistoryLimits, "entryBytes"> },
): { id: MomentId; value: Moment }[] {
  const head = t.moments[t.moments.length - 1];
  const delta = deltaOf(head ? t.docAt(head.id) ?? new Map() : new Map(), doc);
  if (emptyDelta(delta) && (head || doc.size === 0)) return [];
  const at = Math.max(o.at, head ? head.at + 1 : 0);
  const by = [...new Set(o.by.map((n) => n.trim().slice(0, MAX_NAME)).filter(Boolean))].slice(0, MAX_NAMES);
  return chain(delta, head?.id ?? null, { at, by, ...(o.note ? { note: o.note } : {}) }, o.id, o.limits.entryBytes);
}

/** A delta as entries: carries, hidden, then the one that carries the meta. */
function chain(delta: Delta, base: MomentId | null, meta: Pick<Moment, "at" | "by" | "note" | "hidden">, id: (n: number) => MomentId, entryBytes: number): { id: MomentId; value: Moment }[] {
  const parts = splitDelta(delta, entryBytes);
  const out: { id: MomentId; value: Moment }[] = [];
  parts.forEach((part, i) => {
    const last = i === parts.length - 1, at = meta.at - (parts.length - 1 - i);
    const value: Moment = last ? { v: 1, ...meta, base, ...part } : { v: 1, at: Math.max(0, at), by: [], base, ...part, hidden: meta.at };
    const mine = id(i);
    out.push({ id: mine, value });
    base = mine;
  });
  return out;
}

// ---- thinning ----

export type ThinStep =
  /** Delete entries nothing is built on. */
  | { kind: "drop"; ids: MomentId[] }
  /** Rewrite one entry in place (compare-and-set on `seq`). */
  | { kind: "rewrite"; id: MomentId; seq: number; value: Moment }
  /** Write `carries` (new, hidden), then rewrite `id` onto the last of them. */
  | { kind: "rebase"; carries: { id: MomentId; value: Moment }[]; id: MomentId; seq: number; value: Moment };

/**
 * The next step that brings the room toward its limits, or null when there is none to take. Each step leaves every
 * moment's board as it was, and is safe to lose halfway: what it leaves behind is hidden entries a later `drop` takes.
 */
export function thinStep(t: Timeline, now: number, l: HistoryLimits, id: (n: number) => MomentId): ThinStep | null {
  const deps = (m: MomentId) => t.dependents.get(m) ?? [];
  // 1. Hidden entries nothing is built on, once the grace is over; entries that lead nowhere, once they are old.
  const drop: MomentId[] = [];
  for (const e of t.entries.values()) {
    const { hidden, at } = e.value;
    if (t.broken.includes(e.id)) { if (now - at >= l.orphanMs && deps(e.id).every((d) => drop.includes(d))) drop.push(e.id); continue; }
    if (hidden !== undefined && deps(e.id).length === 0 && now - hidden >= l.graceMs) drop.push(e.id);
  }
  if (drop.length) return { kind: "drop", ids: drop };

  // 2. A hidden entry with one dependent folds into it, when the two fit in one entry.
  for (const e of t.entries.values()) {
    const [only, ...more] = deps(e.id);
    if (e.value.hidden === undefined || !only || more.length || t.broken.includes(e.id)) continue;
    const child = t.entries.get(only);
    if (!child) continue;
    const value: Moment = { ...child.value, base: e.value.base, ...compose(e.value, child.value) };
    if (momentBytes(value) <= l.entryBytes) return { kind: "rewrite", id: child.id, seq: child.seq, value };
  }

  // 3. Too many moments: hide the one that leaves the timeline most even for its age. The newest two always stay.
  const ms = t.moments;
  const hide = (m: MomentInfo | undefined): ThinStep | null => {
    const e = m && t.entries.get(m.id);
    return e ? { kind: "rewrite", id: e.id, seq: e.seq, value: { ...e.value, hidden: now } } : null;
  };
  if (ms.length > l.moments) {
    let best = 0, least = Infinity;
    for (let i = 0; i < ms.length - 2; i++) {
      const m = ms[i], next = ms[i + 1];
      if (!m || !next) continue;
      const before = ms[i - 1]?.at ?? m.at - (next.at - m.at);
      const score = (next.at - before) / (now - next.at + l.gapMs);
      if (score < least) { least = score; best = i; }
    }
    return hide(ms[best]);
  }

  // 4. Too much kept: the oldest moment's chain is rewritten as the board it stands for when that is smaller;
  //    otherwise the oldest moment goes (and what it held folds into the next, or is rewritten away, in later steps).
  //    Entries already waiting out their grace are not counted: they go by themselves, and counting them would take
  //    moments that need not go.
  let bytes = t.bytes, entries = t.entries.size;
  for (const w of t.entries.values()) if (w.value.hidden !== undefined && deps(w.id).length === 0) { bytes -= momentBytes(w.value); entries--; }
  if (bytes <= l.bytes && entries <= l.entries) return null;
  const oldest = ms[0];
  if (!oldest) return null;
  const e = t.entries.get(oldest.id), doc = t.docAt(oldest.id);
  if (!e || !doc) return null;
  let held = 0, links = 0;
  for (let at: MomentId | null = oldest.id; at !== null; ) {
    const link: HistoryEntry | undefined = t.entries.get(at);
    if (!link) break;
    held += momentBytes(link.value); links++;
    at = link.value.base;
  }
  const fresh = chain({ set: Object.fromEntries(doc), del: [] }, null, { at: e.value.at, by: e.value.by, ...(e.value.note ? { note: e.value.note } : {}) }, id, l.entryBytes);
  const needs = fresh.reduce((n, f) => n + momentBytes(f.value), 0);
  const last = fresh[fresh.length - 1];
  if (last && links > 1 && (needs * 1.2 + 4096 < held || fresh.length < links)) {
    return { kind: "rebase", carries: fresh.slice(0, -1).map((f) => ({ id: f.id, value: { ...f.value, hidden: now } })), id: e.id, seq: e.seq, value: last.value };
  }
  return ms.length > 2 ? hide(oldest) : null;
}

/** Whether another moment of `more` bytes may be written: never past the portal's own caps. */
export function hasRoom(t: Timeline, more: number, entries: number, caps: { bytes: number; entries: number }): boolean {
  return t.bytes + more <= caps.bytes && t.entries.size + entries <= caps.entries;
}

// ---- restore and copy ----

const sameKeys = (a: Shape, b: Shape): boolean => {
  const ka = Object.keys(a).filter((k) => (a as unknown as Record<string, unknown>)[k] !== undefined).sort();
  const kb = Object.keys(b).filter((k) => (b as unknown as Record<string, unknown>)[k] !== undefined).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i]);
};

/**
 * The moment someone else recorded at the same time as `id`, when the room took theirs first: built on the same moment
 * of the timeline, written before `id`, and holding the same board. Two recorders whose watches fall due together both
 * name the same base before either hears the other, so the timeline would show one moment twice; the one written
 * second finds the first here and hides its own. Null when there is none.
 */
export function twinOf(t: Timeline, id: MomentId): MomentId | null {
  const mine = t.entries.get(id), doc = t.docAt(id);
  if (!mine || !doc) return null;
  /** The newest entry under this one that is on the timeline (carries and thinned moments are stepped over). */
  const under = (e: HistoryEntry): MomentId | null => {
    let at = e.value.base;
    while (at !== null) {
      const b = t.entries.get(at);
      if (!b || b.value.hidden === undefined) break;
      at = b.value.base;
    }
    return at;
  };
  const base = under(mine);
  for (const m of t.moments) {
    const e = t.entries.get(m.id);
    if (!e || m.id === id || e.seq >= mine.seq || under(e) !== base) continue;
    const theirs = t.docAt(m.id);
    if (theirs && restoreOps(theirs, doc).length === 0) return m.id;
  }
  return null;
}

/**
 * The one transaction that makes the board `target` again: shapes since made are deleted, shapes since deleted come
 * back under their own ids (so connectors and frames find them), and the rest are set back field by field.
 */
export function restoreOps(live: Doc, target: Doc): DocOp[] {
  const gone: DocOp[] = [], back: DocOp[] = [], changed: DocOp[] = [];
  for (const id of live.keys()) if (!target.has(id)) gone.push({ op: "delete", id });
  for (const [id, shape] of target) {
    const now = live.get(id);
    if (!now) { back.push({ op: "create", id, shape }); continue; }
    if (sameShape(now, shape)) continue;
    // A field the old shape lacked cannot be patched away: the shape is replaced whole.
    if (now.kind !== shape.kind || !sameKeys(now, shape)) { gone.push({ op: "delete", id }); back.push({ op: "create", id, shape }); continue; }
    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(shape)) if (stable(v) !== stable((now as unknown as Record<string, unknown>)[k])) patch[k] = v;
    changed.push({ op: "update", id, patch: patch as Partial<Shape> });
  }
  return [...gone, ...back, ...changed];
}

/**
 * Shapes of an old board, added to the live one as new shapes: the picked ones, what picked frames hold, and the
 * connectors that run between them. They land where they stood on the canvas, on the root, in front.
 */
export function copyOps(live: Doc, past: Doc, picked: readonly ShapeId[], newId: () => ShapeId): { ops: DocOp[]; ids: ShapeId[] } {
  const layout = new Layout(past), tree = layout.tree;
  const all = withContents(tree, picked.filter((id) => past.has(id)));
  const held = new Set(all);
  const attached = (e: End): ShapeId | null => ("shape" in e ? e.shape : null);
  // A connector comes along when it was picked or both its shapes were, and never with an end left on a shape that stays behind.
  for (const [id, s] of past) {
    if (!isConnector(s)) continue;
    const ends = [attached(s.from), attached(s.to)];
    const loose = ends.some((x) => x !== null && !held.has(x));
    if (loose) held.delete(id);
    else if (ends.every((x) => x !== null)) held.add(id);
  }
  const order = tree.order.filter((id) => held.has(id));
  const fresh = new Map<ShapeId, ShapeId>(order.map((id) => [id, newId()]));
  let pos: string | null = null;
  for (const s of buildTree(live).children.get("root") ?? []) { const p = live.get(s)?.parent.pos; if (p && (pos === null || p > pos)) pos = p; }
  const front = (): string => { pos = between(pos, null); return pos; };
  const ops: DocOp[] = [], tops: ShapeId[] = [];
  for (const id of order) {
    const s = past.get(id), to = fresh.get(id);
    if (!s || !to) continue;
    const parent = tree.parents.get(id) ?? "root";
    // The copy of the frame this shape sits in, when that frame comes along too.
    const into = parent !== "root" && held.has(parent) ? fresh.get(parent) : undefined;
    const inside = into !== undefined;
    const where = into ? { id: into, pos: s.parent.pos } : { id: "root" as const, pos: front() };
    if (!inside) tops.push(to);
    if (isConnector(s)) {
      const space = layout.space(parent);
      const end = (e: End): End => {
        if ("shape" in e) { const shape = fresh.get(e.shape); return shape ? { ...e, shape } : e; }
        if (inside) return e;
        const p = apply(space, e);
        return { x: Math.round(p.x), y: Math.round(p.y) };
      };
      ops.push({ op: "create", id: to, shape: { ...s, parent: where, from: end(s.from), to: end(s.to) } });
      continue;
    }
    const m = layout.transform(id);
    const at = inside || !m ? { x: s.x, y: s.y, rot: s.rot } : placementOf(m, s.w, s.h);
    ops.push({ op: "create", id: to, shape: { ...s, parent: where, x: Math.round(at.x), y: Math.round(at.y), rot: at.rot } });
  }
  return { ops, ids: tops };
}
