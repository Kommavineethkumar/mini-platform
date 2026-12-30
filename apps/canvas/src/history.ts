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
import { withoutMadeIn } from "./madeIn";
import { marked } from "./parts";
import { copiedLink } from "./prototype";
import { isBox, buildTree, isConnector, isOpaque, validShape, withContents, type Doc, type DocOp, type End, type Shape, type ShapeId } from "./model";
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
  /** Only in the room of named versions (savedVersions.ts), which a build that does not know these never opens: what it is called, */
  name?: string;
  /** the moment of the history it was named from, */
  of?: MomentId;
  /** and who named it, when. */
  saved?: { by: string; at: number };
}
/** The longest name a version takes. */
export const VERSION_NAME_MAX = 80;

export interface Delta { set: Record<string, Shape>; del: ShapeId[] }
/** An entry as the room hands it over. */
export interface HistoryEntry { id: string; value: Moment; seq: number }

const MOMENT_ID = /^m[0-9a-z]{9}-[0-9a-z]{1,24}$/;
const MOMENT_KEYS = new Set(["v", "at", "by", "base", "set", "del", "hidden", "note", "name", "of", "saved"]);
const isId = (s: unknown): s is ShapeId => typeof s === "string" && /^[a-z0-9]{1,16}:\d{1,9}$/.test(s);
const isTime = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;

/** Sorts by time: the moment's time in base 36, then who wrote it. */
export function momentId(at: number, client: string, n: number): MomentId {
  const who = `${client}${n.toString(36)}`.toLowerCase().replace(/[^0-9a-z]/g, "").slice(-24) || "0";
  return `m${Math.max(0, Math.floor(at)).toString(36).padStart(9, "0").slice(-9)}-${who}`;
}

/**
 * Whether this build can read a moment, given how it reads a shape. One it cannot read is not a broken one: a newer
 * build wrote it (a shape with a field this build does not know), so it is left where it is, see `readTimeline`.
 */
export const momentCheck = (shape: (id: string, value: unknown) => string | null) => (id: string, value: unknown): string | null => {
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
  if (m.name !== undefined && (typeof m.name !== "string" || !m.name.trim() || m.name.length > VERSION_NAME_MAX)) return `a name is 1 to ${VERSION_NAME_MAX} characters`;
  if (m.of !== undefined && (typeof m.of !== "string" || !MOMENT_ID.test(m.of))) return "of is a moment";
  if (m.saved !== undefined) {
    const by = m.saved as Partial<NonNullable<Moment["saved"]>> | null;
    if (typeof by !== "object" || by === null || typeof by.by !== "string" || by.by.length > MAX_NAME || !isTime(by.at)) return "saved is who named it, and when";
  }
  if (typeof m.set !== "object" || m.set === null || Array.isArray(m.set)) return "set is a map of shapes";
  for (const [sid, shape_] of Object.entries(m.set as Record<string, unknown>)) {
    const problem = shape(sid, shape_);
    if (problem) return `shape ${sid}: ${problem}`;
  }
  if (!Array.isArray(m.del) || !m.del.every(isId)) return "del is a list of shape ids";
  if (new Set(m.del).size !== m.del.length) return "del names a shape twice";
  if (m.del.some((sid) => sid in (m.set as object))) return "a shape is both set and deleted";
  return null;
};

/** Whether this build can read a moment. What it writes always passes. */
export const validMoment = momentCheck(validShape);

/**
 * The history room's `validate`. It refuses only what no build could have written as a moment, and lets through what
 * this build cannot read: the room has to show those entries, because an entry the room hides looks deleted, and what
 * is built on a deleted entry is thrown away.
 */
export function storedMoment(id: string, value: unknown): string | null {
  if (!MOMENT_ID.test(id)) return "a moment's id is m<time>-<writer>";
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "a moment is an object";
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

const UTF8 = new TextEncoder();
export const byteLength = (s: string): number => {
  // Fast ASCII path avoids allocating a TextEncoder and Uint8Array on every shape/moment.
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) > 0x7f) return UTF8.encode(s).length;
  }
  return s.length;
};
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
export interface MomentInfo { id: MomentId; at: number; by: readonly string[]; note?: MomentNote; /** Its name, and the entry that holds the name (savedVersions.ts). */ name?: string; saved?: MomentId }

/** A retained chain base can be reconstructed without still being available for human review. */
export const visibleMomentDoc = (timeline: Timeline, id: MomentId): Doc | null =>
  timeline.moments.some(moment => moment.id === id) ? timeline.docAt(id) : null;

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
  /**
   * Entries this build cannot read (a newer build's), with the entry each says it is built on when that much can be
   * read. They are never shown, rewritten or deleted, and they count as dependents of their base.
   */
  unread: ReadonlyMap<MomentId, { base: MomentId | null | undefined; bytes: number }>;
  /** Entries this build can read whose chain runs through one it cannot. Not broken: left alone, like `unread`. */
  held: readonly MomentId[];
  /** What the entries this build can read cost. */
  bytes: number;
  /** What the room costs, `unread` included. */
  stored: { bytes: number; entries: number };
}

const DOCS_KEPT = 24;

/** What the history view says when the room holds moments this build cannot read; "" when it holds none. */
export const unreadWords = (t: Pick<Timeline, "unread">): string =>
  t.unread.size === 0 ? "" : "Part of this board's history was recorded by a newer version of Canvas. It is kept, but not shown here. Update Canvas to see it.";

/**
 * Read the room. A moment is shown when this build can read it and every entry under it. An entry that fails `valid`
 * is kept apart as `unread`, and whatever is built on one is `held`; only a chain that ends at an entry that is not in
 * the room at all (or that loops) is `broken`.
 */
const timelineCache = new WeakMap<object, Timeline>();

export function readTimeline(raw: readonly { id: string; value: unknown; seq?: number }[], valid: (id: string, value: unknown) => string | null = validMoment): Timeline {
  if (valid === validMoment && Array.isArray(raw)) {
    const hit = timelineCache.get(raw);
    if (hit) return hit;
  }
  const entries = new Map<MomentId, HistoryEntry>();
  const unread = new Map<MomentId, { base: MomentId | null | undefined; bytes: number }>();
  const dependents = new Map<MomentId, MomentId[]>();
  const builtOn = (base: MomentId, id: MomentId) => {
    let list = dependents.get(base);
    if (!list) { list = []; dependents.set(base, list); }
    list.push(id);
  };
  for (const e of raw) {
    if (valid(e.id, e.value) === null) { entries.set(e.id, { id: e.id, value: e.value as Moment, seq: e.seq ?? 0 }); continue; }
    const said = e.value && typeof e.value === "object" ? (e.value as Record<string, unknown>).base : undefined;
    const base = said === null ? null : typeof said === "string" && MOMENT_ID.test(said) && said !== e.id ? said : undefined;
    unread.set(e.id, { base, bytes: byteLength(JSON.stringify(e.value) ?? "") + ENTRY_OVERHEAD });
    if (base) builtOn(base, e.id);
  }
  for (const e of entries.values()) if (e.value.base !== null) builtOn(e.value.base, e.id);

  // Where each entry's chain ends: at a root, at an entry this build cannot read, or nowhere. Walked once, every entry
  // on a walked path settled together.
  const ends = new Map<MomentId, "root" | "unread" | "nowhere">();
  for (const start of entries.keys()) {
    if (ends.has(start)) continue;
    const path: MomentId[] = [];
    const seen = new Set<MomentId>();
    let at: MomentId | null = start, end: "root" | "unread" | "nowhere" = "root";
    while (at !== null) {
      const known = ends.get(at);
      if (known !== undefined) { end = known; break; }
      const e = entries.get(at);
      if (!e || seen.has(at)) { end = !e && unread.has(at) ? "unread" : "nowhere"; break; }
      seen.add(at);
      path.push(at);
      at = e.value.base;
    }
    for (const id of path) ends.set(id, end);
  }
  const sound = { get: (id: MomentId) => ends.get(id) === "root" };
  const broken = [...entries.keys()].filter((id) => ends.get(id) === "nowhere").sort();
  const held = [...entries.keys()].filter((id) => ends.get(id) === "unread").sort();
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
    if (chain.length > 0) {
      const next = new Map(doc);
      for (const { value: d } of chain.reverse()) {
        for (const sid of d.del) next.delete(sid);
        for (const [sid, s] of Object.entries(d.set)) next.set(sid as ShapeId, s);
      }
      doc = next;
    }
    kept.delete(id); kept.set(id, doc);
    const eldest = kept.keys().next();
    if (kept.size > DOCS_KEPT && !eldest.done) kept.delete(eldest.value);
    return doc;
  };
  let bytes = 0;
  for (const e of entries.values()) bytes += momentBytes(e.value);
  let more = 0;
  for (const u of unread.values()) more += u.bytes;
  const result: Timeline = { moments, docAt, entries, dependents, broken, unread, held, bytes, stored: { bytes: bytes + more, entries: entries.size + unread.size } };
  if (valid === validMoment && Array.isArray(raw)) timelineCache.set(raw, result);
  return result;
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
export function chain(delta: Delta, base: MomentId | null, meta: Pick<Moment, "at" | "by" | "note" | "hidden" | "name" | "of" | "saved">, id: (n: number) => MomentId, entryBytes: number): { id: MomentId; value: Moment }[] {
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
 *
 * It only ever touches what this build can read down to a root. An entry it cannot read, and an entry built on one,
 * is never deleted, rewritten or counted toward the limits, however old: a newer build wrote it and can read it, and
 * the room is that build's to thin. An entry something unread is built on is not deleted either (`dependents`).
 */
export function thinStep(t: Timeline, now: number, l: HistoryLimits, id: (n: number) => MomentId): ThinStep | null {
  const deps = (m: MomentId) => t.dependents.get(m) ?? [];
  const heldSet = new Set(t.held);
  const brokenSet = new Set(t.broken);
  // 1. Hidden entries nothing is built on, once the grace is over; entries that lead nowhere, once they are old.
  const drop: MomentId[] = [];
  const dropSet = new Set<MomentId>();
  for (const e of t.entries.values()) {
    if (heldSet.has(e.id)) continue;
    const { hidden, at } = e.value;
    if (brokenSet.has(e.id)) {
      if (now - at >= l.orphanMs && deps(e.id).every((d) => dropSet.has(d))) { drop.push(e.id); dropSet.add(e.id); }
      continue;
    }
    if (hidden !== undefined && deps(e.id).length === 0 && now - hidden >= l.graceMs) { drop.push(e.id); dropSet.add(e.id); }
  }
  if (drop.length) return { kind: "drop", ids: drop };

  // 2. A hidden entry with one dependent folds into it, when the two fit in one entry.
  for (const e of t.entries.values()) {
    const [only, ...more] = deps(e.id);
    if (e.value.hidden === undefined || !only || more.length || brokenSet.has(e.id) || heldSet.has(e.id)) continue;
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
  for (const w of t.entries.values()) if (heldSet.has(w.id) || (w.value.hidden !== undefined && deps(w.id).length === 0)) { bytes -= momentBytes(w.value); entries--; }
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
  return t.stored.bytes + more <= caps.bytes && t.stored.entries + entries <= caps.entries;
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
  // A prototype starts on one frame (prototype.ts): the one the board has already.
  const startless = ![...live.values()].some((s) => isBox(s) && s.starts === true);
  for (const id of order) {
    const stored = past.get(id), to = fresh.get(id);
    if (!stored || !to) continue;
    // A copy of a part's original is a linked copy, and a shape copied out of a part is plain (parts.ts).
    const s = copiedLink(marked({ doc: past, tree }, id, stored, held), (x) => fresh.get(x), startless);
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
    // A kind this build does not know comes along whole: only where it hangs changes, never a field it stores.
    if (isOpaque(s)) { ops.push({ op: "create", id: to, shape: { ...s, parent: where } }); continue; }
    const m = layout.transform(id);
    const at = inside || !m ? { x: s.x, y: s.y, rot: s.rot } : placementOf(m, s.w, s.h);
    // A copy is not what an app was made from: it does not carry the made mark (madeIn.ts).
    ops.push({ op: "create", id: to, shape: { ...withoutMadeIn(s), parent: where, x: Math.round(at.x), y: Math.round(at.y), rot: at.rot } });
  }
  return { ops, ids: tops };
}
