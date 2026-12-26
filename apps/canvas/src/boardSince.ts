// Since you last looked. A person who comes back to a team board that others changed gets one line, "Since Tuesday: Ben and Asha
// changed 6 things, 2 new comments", and can be taken through the places. This file works out what that line may say.
//
// What was there is what this device kept as they left (`Visit`): how far the board's room and the comments room had got, by the
// rooms' own numbers and not by anybody's clock, and which moment of the board's history (history.ts) stood nearest. Then:
// - a shape that is new or changed is one whose last write has a later number and is not mine: the room says who wrote it;
// - whether it was there before, and what has gone since, only the history knows: the kept moment against the live board;
// - who took something away is said only when a later moment names people and I am not one of them.
// What cannot be known is not said: without the history nothing "went away", and with a writer nobody can name the line counts
// without names. History can lag the board by minutes, so the ids that differed as they left are kept beside the moment.
//
// Kept per person and board on this device, and never sent. Pure: useBoardSince.tsx reads, keeps and shows.
import { validNote, type Note, type ThreadId } from "./feedback";
import { sameShape, type MomentId, type Timeline } from "./history";
import type { Doc, Rect, Shape, ShapeId, Tree } from "./model";
import { isMiniReceipt } from "./nextVersion";
import { frameOf, layerName } from "./review";

export interface Visit {
  v: 1;
  at: number;
  /** How far the board's room and the comments room had got. */
  seq: number; notes: number;
  /** The newest moment then, and what the board held and that moment did not, and the other way round. */
  past?: { moment: MomentId; fresh: ShapeId[]; gone: ShapeId[] };
}
/** More than this between the board and its newest moment, and the moment says too little of what the person saw. */
const DRIFT_MAX = 300;
export const visitKey = (scope: string, me: string): string => `canvas-last-visit:v1:${JSON.stringify([scope, me])}`;

const SHAPE = /^[a-z0-9]{1,16}:\d{1,9}$/;
const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const ids = (v: unknown): v is ShapeId[] => Array.isArray(v) && v.length <= DRIFT_MAX && v.every((x) => typeof x === "string" && SHAPE.test(x));
export function readVisit(stored: unknown): Visit | null {
  const o = stored as Partial<Visit> | null | undefined;
  if (!o || typeof o !== "object" || o.v !== 1 || typeof o.at !== "number" || !Number.isFinite(o.at) || !count(o.seq) || !count(o.notes)) return null;
  const p = o.past;
  return { v: 1, at: o.at, seq: o.seq, notes: o.notes, ...(p && typeof p === "object" && typeof p.moment === "string" && ids(p.fresh) && ids(p.gone) ? { past: { moment: p.moment, fresh: p.fresh, gone: p.gone } } : {}) };
}

export interface Row<T> { id: string; value: T; seq: number; by: string; pending?: true }
/** The board as it stood at one instant. Cheap to keep: each part is replaced, never changed, as the board moves on. */
export interface Stand { at: number; shapes: readonly Row<Shape>[]; notes: readonly Row<Note>[]; timeline: Timeline | null }

const reached = (rows: readonly Row<unknown>[]): number => rows.reduce((m, r) => (r.pending ? m : Math.max(m, Math.floor(r.seq))), 0);
/** What to keep of the board as the person leaves it. */
export function visitOf(s: Stand): Visit {
  const head = s.timeline?.moments.at(-1), then = head && s.timeline?.docAt(head.id);
  const out: Visit = { v: 1, at: s.at, seq: reached(s.shapes), notes: reached(s.notes) };
  if (!head || !then) return out;
  const now = new Set(s.shapes.map((r) => r.id as ShapeId));
  const fresh = [...now].filter((id) => !then.has(id)), gone = [...then.keys()].filter((id) => !now.has(id));
  return fresh.length > DRIFT_MAX || gone.length > DRIFT_MAX ? out : { ...out, past: { moment: head.id, fresh, gone } };
}

export interface NewComment { thread: ThreadId; frame: ShapeId; by: string; reply: boolean }
export interface Since {
  at: number;
  /** New on the board, changed, and what those that went away said they were. `known` false: new and changed cannot be told apart. */
  added: ShapeId[]; changed: ShapeId[]; gone: { id: ShapeId; words: string }[]; known: boolean;
  /** Who made what is new or changed; empty when one of them is not known. */
  who: string[];
  /** Who took things away, as the history names them; empty when it does not say for all of them. */
  took: string[];
  comments: NewComment[];
}

/** What others did since `v`, or null when there is nothing to say. */
export function sinceVisit(v: Visit, s: Stand, me: { id: string; name: string }): Since | null {
  if (v.at > s.at) return null;
  const live: Doc = new Map(s.shapes.map((r) => [r.id as ShapeId, r.value])), t = v.past ? s.timeline : null;
  const base = v.past && t ? t.docAt(v.past.moment) : null, fresh = new Set(v.past?.fresh), missing = new Set(v.past?.gone);
  const added: ShapeId[] = [], changed: ShapeId[] = [], writers = new Set<string>(), names = new Set<string>();
  let nobody = false, unsaid = false;
  for (const r of s.shapes) {
    if (r.pending || r.seq <= v.seq || r.by === me.id) continue;
    const id = r.id as ShapeId, was = base?.get(id);
    // Changed and put back as it was: nothing to look at.
    if (was && !missing.has(id) && !fresh.has(id) && sameShape(was, r.value)) continue;
    ((base ? (was && !missing.has(id)) || fresh.has(id) : true) ? changed : added).push(id);
    if (r.by) writers.add(r.by); else nobody = true;
  }
  const gone: Since["gone"] = [];
  if (base && t && v.past) {
    // The last moment that says a shape went, and whom it saw.
    const took = new Map<ShapeId, readonly string[]>();
    for (const e of [...t.entries.values()].filter((x) => x.value.at > v.at).sort((a, b) => a.value.at - b.value.at)) for (const id of e.value.del) took.set(id, e.value.by);
    for (const [id, shape] of base) {
      if (live.has(id) || missing.has(id)) continue;
      const by = took.get(id) ?? [];
      // I may be the one who took it away: then it is not news.
      if (by.includes(me.name)) continue;
      gone.push({ id, words: layerName(shape) });
      // A moment two people were seen in does not say which of them did it.
      if (by.length === 1 && by[0]) names.add(by[0]); else unsaid = true;
    }
  }
  const comments: NewComment[] = [], frames = new Map<string, ShapeId>();
  for (const r of s.notes) if (r.value.kind === "thread") frames.set(r.id, r.value.frame);
  for (const r of s.notes) {
    if (r.pending || r.seq <= v.notes || r.by === me.id || r.value.author?.id === me.id || validNote(r.id, r.value)) continue;
    const n = r.value;
    // Resolving or asking writes a thread again: only one that was begun since is new.
    if (n.kind === "thread") { if (n.created > v.at) comments.push({ thread: r.id as ThreadId, frame: n.frame, by: r.by, reply: false }); continue; }
    const frame = frames.get(n.thread);
    if (frame && !n.reviewRevision && !isMiniReceipt(n.author)) comments.push({ thread: n.thread, frame, by: r.by, reply: true });
  }
  if (!added.length && !changed.length && !gone.length && !comments.length) return null;
  return { at: v.at, added, changed, gone, known: !!base, who: nobody ? [] : [...writers], took: unsaid ? [] : [...names], comments };
}

// ------------------------------------------------------------------ the words

const DAY = 86_400_000;
/** "3:40 PM" today, "yesterday", "Tuesday" within the week, then the date. */
export function sinceWhen(at: number, now: number, locale?: string): string {
  const d = new Date(at), today = new Date(now).setHours(0, 0, 0, 0), day = new Date(at).setHours(0, 0, 0, 0), days = Math.round((today - day) / DAY);
  if (days <= 0) return d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  if (days === 1) return "yesterday";
  if (days < 7) return d.toLocaleDateString(locale, { weekday: "long" });
  return d.toLocaleDateString(locale, { day: "numeric", month: "short", ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}
/** "Ben", "Ben and Asha", "Ben, Asha and 2 others" */
export function people(names: readonly string[]): string {
  const [a, b, ...rest] = names;
  if (!a || !b) return a ?? "";
  return rest.length ? `${a}, ${b} and ${rest.length === 1 ? "1 other" : `${rest.length} others`}` : `${a} and ${b}`;
}
const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * "Since Tuesday: Ben and Asha changed 6 things, 2 new comments". What went away is one of the things while the history says who
 * took it; else it is counted by itself, "Ben changed 5 things, 1 thing went away". Without names, "6 things changed".
 */
export function sinceLine(s: Since, nameOf: (id: string) => string | undefined, now: number, locale?: string): string {
  const all = (ids: readonly string[]): string[] => { const n = ids.map(nameOf); return n.every((x): x is string => !!x) ? n : []; };
  const order = (names: readonly string[]): string[] => [...new Set(names)].sort((a, b) => a.localeCompare(b));
  const made = s.added.length + s.changed.length, away = s.gone.length, by = all(s.who), knownMade = !made || by.length > 0, knownAway = !away || s.took.length > 0;
  const did = (names: readonly string[], n: number) => `${people(order(names))} changed ${plural(n, "thing")}`;
  const things = !made && !away ? [] : knownMade && knownAway ? [did([...by, ...s.took], made + away)]
    : made && knownMade ? [did(by, made), `${plural(away, "thing")} went away`] : [`${plural(made + away, "thing")} changed`];
  const said = all([...new Set(s.comments.map((c) => c.by))]), n = s.comments.length;
  return `Since ${sinceWhen(s.at, now, locale)}: ${[...things, ...(n ? [`${plural(n, "new comment")}${!things.length && said.length ? ` from ${people(order(said))}` : ""}`] : [])].join(", ")}`;
}

// ------------------------------------------------------------------ the places

export interface Place { key: string; title: string; frame: ShapeId | null; added: ShapeId[]; changed: ShapeId[]; comments: NewComment[] }
export interface PlacesIn { doc: Doc; tree: Pick<Tree, "parents">; bounds(id: ShapeId): Rect | undefined; frameName(id: ShapeId): string }

/** Loose shapes this near to each other are one place, unless it would grow past what a screen shows. */
const NEAR = 240, WIDE = 1600, TALL = 1100;
const join = (a: Rect, b: Rect): Rect => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };

/** Where to look, from the top of the board down: a frame with what is in it, or loose shapes that lie together. */
export function placesOf(s: Since, on: PlacesIn): Place[] {
  const isNew = new Set(s.added), out: (Place & { box: Rect | null })[] = [], byFrame = new Map<ShapeId, (typeof out)[number]>();
  const outermost = (id: ShapeId): ShapeId | null => {
    let f = frameOf(on.doc, on.tree, id);
    for (let p = f && on.tree.parents.get(f), i = 0; p && p !== "root" && i < 100; p = on.tree.parents.get(p), i++) f = frameOf(on.doc, on.tree, p) ?? f;
    return f;
  };
  const place = (frame: ShapeId): (typeof out)[number] => {
    let p = byFrame.get(frame);
    if (!p) { p = { key: frame, title: on.frameName(frame), frame, added: [], changed: [], comments: [], box: on.bounds(frame) ?? null }; byFrame.set(frame, p); out.push(p); }
    return p;
  };
  const loose: { id: ShapeId; box: Rect | null }[] = [];
  for (const id of [...s.added, ...s.changed]) {
    if (!on.doc.has(id)) continue;
    const frame = outermost(id);
    if (frame) place(frame)[isNew.has(id) ? "added" : "changed"].push(id); else loose.push({ id, box: on.bounds(id) ?? null });
  }
  const alone: (typeof out)[number][] = [];
  for (const { id, box } of loose.sort((a, b) => (a.box?.y ?? 0) - (b.box?.y ?? 0) || (a.box?.x ?? 0) - (b.box?.x ?? 0))) {
    const near = box && alone.find((p) => {
      if (!p.box || box.x > p.box.x + p.box.w + NEAR || p.box.x > box.x + box.w + NEAR || box.y > p.box.y + p.box.h + NEAR || p.box.y > box.y + box.h + NEAR) return false;
      const all = join(p.box, box);
      return all.w <= WIDE && all.h <= TALL;
    });
    const at = near || { key: id, title: "", frame: null, added: [], changed: [], comments: [], box };
    if (!near) alone.push(at); else if (at.box && box) at.box = join(at.box, box);
    at[isNew.has(id) ? "added" : "changed"].push(id);
  }
  for (const p of alone) { const all = [...p.added, ...p.changed], first = on.doc.get(all[0] as ShapeId); p.title = first ? `${layerName(first)}${all.length > 1 ? ` and ${all.length - 1} more` : ""}` : "On the board"; }
  // A comment's frame may be gone; the thread is still in Comments, and the line has counted it.
  for (const c of s.comments) if (on.doc.get(c.frame)?.kind === "frame") place(outermost(c.frame) ?? c.frame).comments.push(c);
  return [...out, ...alone].sort((a, b) => (a.box?.y ?? 0) - (b.box?.y ?? 0) || (a.box?.x ?? 0) - (b.box?.x ?? 0)).map(({ box: _box, ...p }) => p);
}

/** "2 new, 1 changed, 1 new comment" */
export const placeWords = (p: Pick<Place, "added" | "changed" | "comments">): string =>
  [p.added.length ? `${p.added.length} new` : "", p.changed.length ? `${p.changed.length} changed` : "", p.comments.length ? plural(p.comments.length, "new comment") : ""].filter(Boolean).join(", ");

const NAMED = 3;
/** "Went away: Sticky note: Old plan, Arrow and 2 more" */
export const goneWords = (gone: Since["gone"]): string => {
  const said = gone.slice(0, NAMED).map((g) => g.words), more = gone.length - said.length;
  return more ? `${said.join(", ")} and ${more} more` : said.join(", ");
};
