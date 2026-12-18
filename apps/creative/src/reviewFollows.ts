// The review follows the sketch into the app (Trail, Labs: Creative `labsTrail`; docs/design/trail.md "The review follows the
// sketch into the app"). A screen drawn on a board was reviewed here first ("Start a session about this" from Canvas, Review a
// sketch before it's built), and later made into an app in Builder ("Make an app from this"). Canvas sent the review with a random
// `sketchKey` and Builder's hand-off with the same key; once the app is made, Builder tells Creative `made` (`work.feedback.creative`
// 1.5) with exactly `{ sketchKey, project, name, screen? }`. Creative then makes that session the app's review session:
//
// - It finds the session on this device by the key: the sessions started here from a sketch are listed with their key
//   (`mini.creative.sketchreviews.v1`), and the session's own `sketch` entry must carry the same key, so a key alone reaches
//   nothing else. No such session here, one not listed in this workspace, one this person can only view, or one whose sketch has
//   another key: `{ ok: false }`, and nothing changes.
// - It keeps the app in the session's room as a review session from Builder keeps it (`o:builder`, sessionInStep.ts): the app's
//   name and its parts by kind as the outline ("Headings", "Buttons", "Fields", as Builder's `canvasOutline` sends them), and its
//   screen in page order. The peek then shows the app's screen, with the sketch one press away ("The app" / "The sketch").
// - It notes on this device that the session is now that app's (`made` on the session's entry in the same record), so the paths
//   that find "the sessions from that Builder app" (Feedback comes home, Keeping the session in step, Ask the session) find it
//   too (`linkedBook`): its cards come home as notes, cards about a sketch's part come home as notes about that part, and Update
//   keeps it in step. The trail the session shows is left as it was: the session came from the board, not from Builder.
// - Told again for the same app, nothing is written again, so an Update made meanwhile is never undone; a later app made from the
//   same sketch takes the session over.
// - Only words: the app's name and its parts. Never a person, a vote, a card or an id of anyone.
// - Lab off: no key is kept, `made` is not served, and nothing is found.
//
// The review travels with the board (docs/design/trail.md "The review travels with the board"): the record above is only this
// device's, so on another device the review could not be opened again, counted live or followed into an app. Now a session started
// about a sketch is listed with the sketch's key, `review: "<key>"` beside its title and kind in the list of sessions (model.ts
// `SessionInfo`), which every device in the workspace syncs: the random key alone, no title, card, person or vote.
//
// - Read in this order: the sessions listed with the key, else the one this device's record names, only while it is listed here;
//   of several, the earliest listed (by when it was made, then its id), the same on every device (`reviewSessionOf`). This holds for
//   Open from Where this frame went (App.tsx), `review-live` (feedbackLink.ts) and Builder's `made` (`followSketch`).
// - A session found only by this device's record (started before this) gets the key on its listing when it is opened again here
//   (`listReviewOn`), merged, so other devices find it from then on.
// - What stays on this device: which app a session became the review of (`made`, above) and everything else in the record. The
//   session's own `sketch` entry must still carry the same key before anything is written or counted, so a key alone, even one
//   copied onto another listing, reaches nothing else.
//
// Every device knows where the app came from (docs/design/trail.md): which app a session became the review of stayed in this
// device's record (`made`, above), so on a third device, which neither sent the review nor made the app, Builder's `notes` found no
// review session for the app (its "Where this app is" had no review row) and "Where this session is" had no "Made from the reviewed
// sketch" row. Now the listing carries the minimum that says it: `made: { project }`, Builder's own way back to the app (its random
// project id), beside `review`. No name, no person, no card.
//
// - Written by `made` (`followSketch`, `listMadeOn`) once the session took the app over, on the listing, merged: a later app made
//   from the same sketch replaces it, as it takes the session over on any one device, and the list's room settles two at once the
//   same way for everyone. Told again for the same app, the listing is filled in when it has none (a review followed before this).
// - Read strictly (`listedMadeOf`): anything but exactly `{ project }` with a project Creative would open is no app, and the listing
//   stands. "Where this session is" takes the listing's app over this device's record (`madeHere`), so every device shows the same
//   row; its name is what Builder told the session's room, else this device's record for that same app, else "The app".
// - Finding "the sessions from that Builder app" (`linkedBook` with the list of sessions) adds the listing's app to this device's
//   record and never takes one away, so a device that followed a sketch into an app goes on finding its review exactly as before.
// - Older listings without the field behave exactly as before, from this device's record.
//
// Pure but for the functions handed the kv and the rooms.
import type { TrailEntry, TrailStop } from "@mini/kit";
import { parseWorkSketchKey, type Kv, type MiniCollab, type WorkReviewMade } from "@mini/sdk";
import { HANDOFF_KEY } from "./handoff";
import {
  appOutlineId, earliestListed, isAppOutline, OUTLINE_LIMITS, oneLine, roomOf, sessionProblem, SESSION_ID, validItem, type AppOutline, type CardApp, type Item,
  type OutlineWords, type ScreenWords, type SessionInfo,
} from "./model";
import { keptSketch } from "./sketchSession";
import type { TalkListRoom } from "./talkAgain";
import { readBack } from "./handoff";
import { readBook, roomSettled, TRAIL_BOOK_KEY } from "./trail";

/** Where this device keeps the sessions started from a sketch, by the sketch's key, and the app each became the review of. */
export const SKETCH_REVIEWS_KEY = "mini.creative.sketchreviews.v1";
export const SKETCH_REVIEWS_LIMITS = { entries: 40, name: 120 } as const;

/** One session started about a sketch: the sketch's key, the session, when, and (once Builder said so) the app it became. */
export interface SketchReview { sketchKey: string; session: string; at: number; made?: { project: string; name: string; at: number } }

/** The app whose review a sketch's session becomes (sessionInStep.ts `IN_STEP_APP`). */
const APP: CardApp = "builder";
const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const own = (o: Record<string, unknown>, keys: readonly string[], optional: readonly string[] = []) =>
  keys.every((k) => k in o) && Object.keys(o).every((k) => keys.includes(k) || optional.includes(k));
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const oneLineName = (v: unknown): v is string => typeof v === "string" && v.trim() === v && v.length > 0 && v.length <= SKETCH_REVIEWS_LIMITS.name && !/[\u0000-\u001f\u007f\u2028\u2029]/.test(v);

/** The key a "Start a session about this" from Canvas sent with its sketch: only from Canvas, for a review, read strictly. */
export function arrivalSketchKey(params: unknown): string | null {
  const h = rec(rec(params)?.[HANDOFF_KEY]);
  return h && h.from === "canvas" && h.kind === "review" && "sketchKey" in h ? parseWorkSketchKey(h.sketchKey) : null;
}

function readMade(v: unknown): SketchReview["made"] | null {
  const o = rec(v);
  if (!o || !own(o, ["project", "name", "at"]) || typeof o.project !== "string" || !PROJECT.test(o.project) || !oneLineName(o.name) || !isTime(o.at)) return null;
  return { project: o.project, name: o.name, at: Math.round(o.at) };
}
function readReview(v: unknown): SketchReview | null {
  const o = rec(v);
  if (!o || !own(o, ["sketchKey", "session", "at"], ["made"])) return null;
  const sketchKey = parseWorkSketchKey(o.sketchKey);
  if (!sketchKey || typeof o.session !== "string" || !SESSION_ID.test(o.session) || !isTime(o.at)) return null;
  const made = o.made === undefined ? undefined : readMade(o.made);
  if (made === null) return null;
  return { sketchKey, session: o.session, at: Math.round(o.at), ...(made ? { made } : {}) };
}

/** The record as stored (`{ v: 1, reviews }`): well-formed entries only, one per key (the last kept), the newest last. */
export function readSketchReviews(stored: unknown): SketchReview[] {
  const o = rec(stored);
  if (o?.v !== 1 || !Array.isArray(o.reviews)) return [];
  const by = new Map<string, SketchReview>();
  for (const raw of o.reviews.slice(-SKETCH_REVIEWS_LIMITS.entries * 2)) {
    const r = readReview(raw);
    if (!r) continue;
    by.delete(r.sketchKey);
    by.set(r.sketchKey, r);
  }
  return [...by.values()].slice(-SKETCH_REVIEWS_LIMITS.entries);
}
/** The record with `r` kept as the newest, replacing any with the same key. A bad entry is not kept. */
export function keepSketchReview(list: readonly SketchReview[], r: SketchReview): SketchReview[] {
  const read = readReview(r);
  return read ? [...list.filter((e) => e.sketchKey !== read.sketchKey), read].slice(-SKETCH_REVIEWS_LIMITS.entries) : [...list];
}
export const storedSketchReviews = (list: readonly SketchReview[]) => ({ v: 1 as const, reviews: [...list] });

/** Keep on this device that `session` was started about the sketch sent with `sketchKey`. Quiet when it cannot be kept. */
export async function keepSketchReviewIn(kv: Pick<Kv, "get" | "set"> | undefined, sketchKey: string, session: string, at: number = Date.now()): Promise<void> {
  if (!kv || !parseWorkSketchKey(sketchKey) || !SESSION_ID.test(session)) return;
  try { await kv.set(SKETCH_REVIEWS_KEY, storedSketchReviews(keepSketchReview(readSketchReviews(await kv.get(SKETCH_REVIEWS_KEY)), { sketchKey, session, at }))); } catch { /* the session starts either way */ }
}

/**
 * The session the sketch sent with `sketchKey` started on this device, or null: none kept, or the record cannot be read. Where this
 * frame went (Canvas, docs/design/trail.md): a board that sends the same sketch again with this key opens that session again.
 */
export async function reviewSessionIn(kv: Pick<Kv, "get"> | undefined, sketchKey: string): Promise<string | null> {
  if (!kv || !parseWorkSketchKey(sketchKey)) return null;
  try { return readSketchReviews(await kv.get(SKETCH_REVIEWS_KEY)).find((e) => e.sketchKey === sketchKey)?.session ?? null; } catch { return null; }
}

// ------------------------------------------------------------------ which session a review is, in the list of sessions

/** A listed session's sketch key (`review`), read strictly: 16 letters and digits. Null otherwise. */
export function reviewSketchOf(info: unknown): string | null {
  const r = rec(info)?.review;
  return typeof r === "string" ? parseWorkSketchKey(r) : null;
}

/**
 * The session the sketch with this key was sent to, as this device can tell: the earliest of those listed with the key and the one
 * this device's record names, counting only sessions still listed in `sessions` (the list's room as read). Null when there is none.
 */
export function reviewSessionOf(sketchKey: string, mine: string | null, sessions: Iterable<{ id: string; value: unknown }>): string | null {
  if (!parseWorkSketchKey(sketchKey)) return null;
  return earliestListed(sessions, (e) => reviewSketchOf(e.value) === sketchKey || e.id === mine);
}

/** `reviewSessionOf` with this device's record read from its kv (none when it cannot be read). */
export async function reviewSessionHere(kv: Pick<Kv, "get"> | undefined, sketchKey: string, sessions: Iterable<{ id: string; value: unknown }>): Promise<string | null> {
  return reviewSessionOf(sketchKey, await reviewSessionIn(kv, sketchKey), sessions);
}

/** The review's session from what a link handler reads: by the list of sessions when it has one, else by this device's record alone. */
export async function reviewSessionFor(pane: { kv: Pick<Kv, "get"> | undefined; sessions?: (() => Iterable<{ id: string; value: unknown }>) | undefined }, sketchKey: string): Promise<string | null> {
  return pane.sessions ? reviewSessionHere(pane.kv, sketchKey, pane.sessions()) : reviewSessionIn(pane.kv, sketchKey);
}

/**
 * Put the sketch's key on a listed session that carries none (one found only by this device's record), so every device that lists it
 * finds the review. Merged with any other change to the listing; quiet when it cannot be written (the record here still finds it).
 */
export async function listReviewOn(room: TalkListRoom | null | undefined, session: string, sketchKey: string): Promise<boolean> {
  const info = room?.get(session)?.value;
  if (!room || room.readOnly || !info || !parseWorkSketchKey(sketchKey) || "review" in info || sessionProblem(info) !== null) return false;
  try { await room.patch(session, { review: sketchKey }, info); return true; } catch { return false; }
}

// ------------------------------------------------------------------ which app a review became, in the list of sessions

/** The Builder app a listed session became the review of (`made` on its listing): exactly `{ project }`, read strictly. Null otherwise. */
export function listedMadeOf(info: unknown): string | null {
  const m = rec(rec(info)?.made);
  if (!m || !own(m, ["project"])) return null;
  const back = readBack("builder", m);
  return back?.app === "builder" ? back.params.project : null;
}

/**
 * Put the app on a listed session (`made: { project }`), merged with any other change to the listing: when it names no app or
 * another one, since the newest app made from the sketch is the one the review follows. Never on a list this person can only view,
 * a listing that cannot be read, or a project Creative would not open. Quiet when it cannot be written (this device's record still
 * knows). True when it wrote.
 */
export async function listMadeOn(room: TalkListRoom | null | undefined, session: string, project: string): Promise<boolean> {
  const info = room?.get(session)?.value;
  if (!room || room.readOnly || !info || sessionProblem(info) !== null || listedMadeOf({ made: { project } }) !== project) return false;
  if (listedMadeOf(info) === project) return false;
  try { await room.patch(session, { made: { project } }, info); return true; } catch { return false; }
}

/**
 * The app "Where this session is" names for a session: the one its listing carries (the same on every device), with the name this
 * device's record has for that same app, else no name (the session's room names it); else this device's record, as before; else null.
 */
export function madeHere(listed: unknown, mine: { project: string; name: string } | null | undefined): { project: string; name: string } | null {
  const project = listedMadeOf(listed);
  if (project) return { project, name: mine?.project === project ? mine.name : "" };
  return mine ? { project: mine.project, name: mine.name } : null;
}

// ------------------------------------------------------------------ the sessions from a Builder app

/**
 * Trail's book as the links that find "the sessions from a Builder app" read it: each session a sketch became the review of (by
 * Builder's `made`) reads as if its last stop were that app, in place, so it keeps its own place in time among the others. Only
 * for finding: what the session shows of its trail is the book as kept.
 *
 * With the list of sessions (Every device knows where the app came from), a listed session whose listing names the app it became
 * the review of (`made`) reads as from that app too: in place like this device's record when the record names none for it, after
 * the rest when the record names another app, so this device's own finding never changes. Only well-formed listings count.
 */
export function linkedBook(book: readonly TrailEntry[], reviews: readonly SketchReview[], sessions?: Iterable<{ id: string; value: unknown }>): TrailEntry[] {
  const made = new Map<string, TrailStop>();
  for (const r of reviews) if (r.made) made.set(r.session, { from: "builder", title: r.made.name, at: r.made.at, back: { project: r.made.project } });
  const also: TrailEntry[] = [];
  for (const e of sessions ?? []) {
    const project = SESSION_ID.test(e.id) && sessionProblem(e.value) === null ? listedMadeOf(e.value) : null;
    if (!project) continue;
    const mine = made.get(e.id);
    if (mine?.back?.project === project) continue;
    // The listing names no title of the app (the session's room does): only for finding, so none is needed.
    const stop: TrailStop = { from: "builder", title: "", at: (e.value as SessionInfo).at, back: { project } };
    if (mine) also.push({ key: e.id, trail: [stop] });
    else made.set(e.id, stop);
  }
  const out = book.map((e) => { const stop = made.get(e.key); if (!stop) return e; made.delete(e.key); return { key: e.key, trail: [stop] }; });
  for (const [key, stop] of made) out.push({ key, trail: [stop] });
  return [...out, ...also];
}

/** The same, read from this device's kv, with the list of sessions as read now when the link handler has it. */
export async function readLinkedBook(kv: Pick<Kv, "get">, sessions?: Iterable<{ id: string; value: unknown }>): Promise<TrailEntry[]> {
  const book = readBook(await kv.get(TRAIL_BOOK_KEY));
  let reviews: SketchReview[] = [];
  try { reviews = readSketchReviews(await kv.get(SKETCH_REVIEWS_KEY)); } catch { /* the book alone */ }
  return linkedBook(book, reviews, sessions);
}

// ------------------------------------------------------------------ made: the session becomes the app's review session

const GROUPS: { k: ScreenWords[number]["k"]; title: string }[] = [{ k: "heading", title: "Headings" }, { k: "button", title: "Buttons" }, { k: "field", title: "Fields" }];

/** The app as Builder's `canvasOutline` describes it, from its name and screen: its parts by kind, the kinds it has. */
export function outlineOfScreen(name: string, screen: ScreenWords | null | undefined): OutlineWords {
  const groups = GROUPS.map((g) => ({ title: g.title, items: (screen ?? []).filter((p) => p.k === g.k).map((p) => p.t).slice(0, OUTLINE_LIMITS.items) }))
    .filter((g) => g.items.length > 0);
  return { title: oneLine(name, OUTLINE_LIMITS.title) || "Untitled app", groups };
}

/**
 * What the session keeps of the app once it is made: the outline and screen, and, from what it already kept of this app, the card
 * it wrote ("What changed") and what that card is measured from. Null when it would not be a valid entry.
 */
export function madeEntry(m: Pick<WorkReviewMade, "name" | "screen">, at: number, was: AppOutline | null): AppOutline | null {
  const rest = was ? { ...(was.base ? { base: was.base } : {}), ...(was.card ? { card: was.card } : {}), ...(was.said ? { said: was.said } : {}) } : {};
  const e: AppOutline = { t: "outline", app: APP, outline: outlineOfScreen(m.name, m.screen), at, ...rest };
  const withScreen: AppOutline | null = m.screen?.length ? { ...e, screen: m.screen.map((p) => ({ k: p.k, t: p.t })) } : null;
  if (withScreen && isAppOutline(withScreen)) return withScreen;
  return isAppOutline(e) ? e : null;
}

/** What `made` reads of Creative at the moment it is asked. */
export interface FollowPane {
  collab: MiniCollab | undefined;
  kv: Kv | undefined;
  /** A session as the list of sessions has it in this workspace, or undefined when it is not listed here. */
  listed: (session: string) => SessionInfo | undefined;
  /** The list of sessions as read now, to find the review by the key its listing carries; left out: this device's record alone. */
  sessions?: () => Iterable<{ id: string; value: unknown }>;
  /** The room of a session a session screen has open; else undefined. */
  openRoom?: (session: string) => unknown;
  /** The list of sessions' room, to put the app on the session's listing (`listMadeOn`); left out: this device's record alone. */
  list?: () => TalkListRoom | null | undefined;
}

interface MadeRoom {
  get(id: string): { value: unknown } | undefined;
  entries(): Iterable<{ id: string; value: unknown }>;
  update(id: string, value: Item): Promise<unknown>;
  readOnly?: boolean;
  status?: string;
}
const isMadeRoom = (r: unknown): r is MadeRoom =>
  typeof r === "object" && r !== null && ["get", "entries", "update"].every((k) => typeof (r as Record<string, unknown>)[k] === "function");

async function writeMade(room: MadeRoom, m: WorkReviewMade, until: number, clock: () => number, again: boolean): Promise<boolean> {
  if (room.readOnly || room.status === "loading" || room.status === "closed" || room.status === "access-removed") return false;
  const sketch = keptSketch([...room.entries()]);
  if (!sketch || sketch.sketchKey !== m.sketchKey) return false;
  const key = appOutlineId(APP);
  const had = room.get(key)?.value;
  const was = isAppOutline(had) ? had : null;
  // Told again for the same app: the session already follows it, and an Update made since is not undone.
  if (again && was) return true;
  const entry = madeEntry(m, clock(), again ? was : null);
  if (!entry || clock() > until) return false;
  try { await room.update(key, entry); return true; } catch { return false; }
}

/**
 * Builder's `made`: the session started about the sketch with this key becomes the review session of the app. True when it did
 * (or already had); false when there is no such session here, it is not listed in this workspace, the person can only view it,
 * its sketch has another key, the write was refused, or `until` passed. A session not open here is opened with presence off, so
 * nobody is shown in it, and closed after. The review travels with the board: the session is found by the key its listing carries
 * first (`reviewSessionOf`), so an app made on another device than the one that sent the review still finds it; this device then
 * notes the session as that app's, and, given the list (`list`), so does its listing, for every device (`listMadeOn`).
 */
export async function followSketch(m: WorkReviewMade, until: number, pane: FollowPane, clock: () => number = Date.now): Promise<boolean> {
  const { collab, kv } = pane;
  if (!collab || !kv) return false;
  let reviews: SketchReview[];
  try { reviews = readSketchReviews(await kv.get(SKETCH_REVIEWS_KEY)); } catch { return false; }
  const mine = reviews.find((e) => e.sketchKey === m.sketchKey) ?? null;
  const session = pane.sessions ? reviewSessionOf(m.sketchKey, mine?.session ?? null, pane.sessions()) : mine?.session ?? null;
  if (!session || !pane.listed(session)) return false;
  const r: SketchReview = mine?.session === session ? mine : { sketchKey: m.sketchKey, session, at: clock() };
  const again = r.made?.project === m.project;
  const open = pane.openRoom?.(r.session);
  let ok = false;
  if (isMadeRoom(open)) ok = await writeMade(open, m, until, clock, again);
  else {
    let room: Awaited<ReturnType<MiniCollab["room"]>> | null = null;
    try {
      room = await collab.room<Item, unknown>(roomOf(r.session), { validate: validItem, presenceMs: 0 });
      await roomSettled(room as never);
      ok = isMadeRoom(room) && await writeMade(room, m, until, clock, again);
    } catch {
      ok = false;
    } finally {
      room?.close();
    }
  }
  if (!ok) return false;
  // Every device knows where the app came from: the listing says which app the session is the review of now.
  await listMadeOn(pane.list?.(), r.session, m.project);
  if (again && r.made?.name === m.name) return true;
  try {
    const now = readSketchReviews(await kv.get(SKETCH_REVIEWS_KEY));
    await kv.set(SKETCH_REVIEWS_KEY, storedSketchReviews(keepSketchReview(now, { ...r, made: { project: m.project, name: m.name, at: clock() } })));
    return true;
  } catch {
    return false;
  }
}
