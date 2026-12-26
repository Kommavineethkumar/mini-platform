// Feedback comes home (Trail, Labs: Creative `labsTrail`; docs/design/trail.md "Feedback comes home"). When a Builder app
// started a review session here ("Send to… › Get feedback in a session"), the cards people add to it go back to that app:
// Creative serves `work.feedback.creative` and answers Builder's `notes` for one project. It finds the sessions started from that
// project in Trail's book on this device, and reads each session's cards from its own room: the one a session screen already
// has open, or one it opens just to read, with presence off, so nobody is shown in the session.
//
// What leaves: each card's words and when it was written, and for a card about a part of the app's screen (aboutPart.ts) that
// part's words, the app's own; and the session as the way back. Never who wrote it, a vote, a count
// of votes or the vote order (so hidden votes stay hidden), a reaction, a lane's id or a card's id. Off, nothing answers.
//
// Closing the loop (1.1, `answered`): when the person presses Done on a note in Builder, the card it came from is marked
// "Changed in Builder" in the session's room, where everyone in the session sees it; done: false takes the mark off. The mark
// is one field on the card (as its label is), holding when and the Builder app's name, never who.
//
// Keeping the session in step (1.2, `update`; sessionInStep.ts): Builder's Update tells the newest session from that app what
// changed, in one card written by no person. That card is Creative's own words, so it never goes back to Builder as a note.
//
// Ask the session (1.3, `ask`; askLink.ts): Builder puts one question to the newest session from that app, as a card written by
// no person. The cards people put right under it, or stack on it, come back as notes with `answers` (the question's opaque id).
// So do the answers people give on that card itself (answers.ts): each one's words and when, never who, as for a card. An answer to
// a question a person wrote stays in the session: Builder would read it without the question it is about.
//
// How the talk is going (1.6, `talk`; talkAgain.ts): Canvas asks, by the key of a "Talk it over", whether that talk's session was
// started here and is still listed, and how many of its cards about a part are done. Counts only, read with presence off.
// 1.8 (`talk-back`): Builder, which learned the talk's key from Canvas, asks the same with `back: true`, and a started talk's
// answer also carries the session's way back (its id, title and kind, as `notes`' place does), so Builder can open it.
//
// Live across apps (1.10, `talk-live`; talkAgain.ts `talkLiveCount`): Canvas and Builder ask, by the same key, how many people are in
// that talk's session right now. Creative counts only from a session room a session screen here already has open; it never opens one
// to look. Not open here, or not live: it says it cannot see (`{}`), never that nobody is there. A count, and nothing else.
//
// Live in the review too (1.11, `review-live`; `readReviewLive`): the same count for the review a sketch was sent to before it was
// built, asked by the sketch's key. The session is the one listed with that key, else the one this device's record started with it
// (reviewFollows.ts, The review travels with the board), still listed here, open here, and its kept sketch carries the same key;
// with Builder's `session`, only when it is that session.
import { useEffect, useRef } from "preact/hooks";
import { frameHidden, type TrailEntry } from "@mini/kit";
import {
  feedbackNoteId, fitFeedback, mini, serveWorkFeedback, type CollabRoom, type FeedbackAnswer, type FeedbackNote, type Kv, type LinkProvider, type MiniCollab,
  type MiniLink, type WorkFeedback, type WorkReviewLiveAsk, type WorkTalkAnswer, type WorkTalkLiveAnswer,
} from "@mini/sdk";
import { MAX_CHANGED_APP, roomOf, SESSION_ID, validItem, type Card, type Item, type SessionInfo } from "./model";
import type { Answer } from "./answerItems";
import { answersOf, askSession, questionId } from "./askLink";
import { updateSession } from "./sessionInStep";
import { checkBack, openRoomEntries, openRoomOf, roomSettled } from "./trail";
import { followSketch, readLinkedBook, reviewSessionFor } from "./reviewFollows";
import { keptSketch } from "./sketchSession";
import { talkLiveCount, talkProgress, talkSessionHere, talkSessionIn, type LiveRoom, type TalkListRoom } from "./talkAgain";

/** At most this many sessions from one app are read for one answer, the newest. */
export const FEEDBACK_SESSIONS = 3;

/** The sessions started here from this Builder project, oldest first: the sender is the last stop of each. */
export function sessionsFrom(book: readonly TrailEntry[], project: string): string[] {
  return book.filter((e) => {
    const last = e.trail.at(-1);
    return SESSION_ID.test(e.key) && last?.from === "builder" && last.back?.project === project;
  }).map((e) => e.key);
}

/**
 * A session's cards as notes: every card, which everyone in the session can see, its words and when it was written. Votes are
 * never read, so whether they are hidden or shown changes nothing here.
 */
export function sessionNotes(session: string, entries: Iterable<{ id: string; value: unknown }>): FeedbackNote[] {
  const list = [...entries];
  // Ask the session (askLink.ts): a card right under a question from Builder, or stacked on it, says which question it answers.
  const answers = answersOf(list);
  const notes: FeedbackNote[] = [];
  for (const e of list) {
    if (validItem(e.id, e.value) !== null) continue;
    const c = e.value as Item;
    if (c.t === "answer") {
      const q = answers.get(e.id);
      if (q) notes.push({ id: feedbackNoteId("creative", session, e.id), text: c.text, at: c.at, ...(c.changed ? { answered: true } : {}), answers: questionId(session, q) });
      continue;
    }
    if (c.t !== "card") continue;
    // What Creative itself wrote about the app ("What changed in …", a question from Builder) is not what people said about it.
    // An action brought in from last time went home from the session it was written in.
    if (c.fromApp || c.last) continue;
    const q = answers.get(e.id);
    notes.push({
      id: feedbackNoteId("creative", session, e.id), text: c.text, at: c.at, ...(c.about ? { part: c.about.t } : {}),
      ...(c.changed ? { answered: true } : {}), ...(q ? { answers: questionId(session, q) } : {}),
    });
  }
  return notes;
}

/** What the provider reads of Creative at the moment it is asked. */
export interface SessionFeedbackPane {
  collab: MiniCollab | undefined;
  kv: Kv | undefined;
  /** A session as the list of sessions has it in this workspace, or undefined when it is not listed here. */
  listed: (session: string) => SessionInfo | undefined;
  /** The list of sessions as read now (its room's entries), to find a talk's session by the key its listing carries; left out: none. */
  sessions?: () => Iterable<{ id: string; value: unknown }>;
  /** The entries of a session's room when a session screen has it open; else null. */
  openEntries?: (session: string) => { id: string; value: unknown }[] | null;
  /** Closing the loop: the room of a session a session screen has open, to mark a card in; else undefined. */
  openRoom?: (session: string) => unknown;
  /** Every device knows where the app came from: the list of sessions' room, so Builder's `made` puts the app on the listing. */
  list?: () => TalkListRoom | null | undefined;
}

/** Read what came back for `project`, from Trail's book and the sessions' rooms, without joining any room's presence. */
export async function readSessionFeedback(project: string, pane: SessionFeedbackPane): Promise<WorkFeedback | null> {
  const { collab, kv } = pane;
  if (!collab || !kv) return null;
  // The review follows the sketch into the app (reviewFollows.ts): a sketch's session an app was made from counts as from it, by this
  // device's record or, on any device, by the app its listing names (Every device knows where the app came from).
  const book = await readLinkedBook(kv, pane.sessions?.());
  const sessions = sessionsFrom(book, project).filter((s) => pane.listed(s) !== undefined).slice(-FEEDBACK_SESSIONS);
  const newest = sessions.at(-1);
  const info = newest ? pane.listed(newest) : undefined;
  if (!newest || !info) return null;
  const back = checkBack("creative", { session: newest, title: info.title, kind: info.kind });
  if (!back) return null;
  const notes: FeedbackNote[] = [];
  for (const session of sessions) {
    const open = pane.openEntries?.(session) ?? null;
    if (open) { notes.push(...sessionNotes(session, open)); continue; }
    // Presence off: reading the cards must never show this person in the session.
    let room: Awaited<ReturnType<MiniCollab["room"]>> | null = null;
    try {
      room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
      await roomSettled(room as never);
      if (room.status !== "access-removed") notes.push(...sessionNotes(session, room.entries()));
    } catch {
      /* a session that cannot be read says nothing */
    } finally {
      room?.close();
    }
  }
  return fitFeedback(notes, { title: info.title, back });
}

// ------------------------------------------------------------------ closing the loop

/** The sessions a note from `project` may be in: the ones `readSessionFeedback` reads, and nothing else. */
async function sessionsAsked(project: string, pane: SessionFeedbackPane): Promise<{ session: string; app?: string }[]> {
  if (!pane.kv) return [];
  const book = await readLinkedBook(pane.kv, pane.sessions?.());
  const titles = new Map(book.map((e) => [e.key, e.trail.at(-1)?.title ?? ""]));
  return sessionsFrom(book, project).filter((s) => pane.listed(s) !== undefined).slice(-FEEDBACK_SESSIONS).map((session) => {
    const app = (titles.get(session) ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_CHANGED_APP);
    return { session, ...(app ? { app } : {}) };
  });
}

/** The card (or the answer on a card) behind note `id` in `session`'s entries, matched as `sessionNotes` made it; null when it is not there. */
export function findSessionCard(session: string, id: string, entries: Iterable<{ id: string; value: unknown }>): { id: string; card: Card | Answer } | null {
  for (const e of entries) {
    if (validItem(e.id, e.value) !== null) continue;
    const v = e.value as Item;
    if (v.t !== "answer" && (v.t !== "card" || v.fromApp)) continue;
    if (feedbackNoteId("creative", session, e.id) === id) return { id: e.id, card: v };
  }
  return null;
}

/** The one field Done (or its undo) changes on a card: when and the app, never who. */
export const changedField = (done: boolean, app: string | undefined, now: number): Pick<Card, "changed"> =>
  ({ changed: done ? { at: now, ...(app ? { app } : {}) } : null });

type CardRoom = Pick<CollabRoom<Item, unknown>, "entries" | "patch" | "readOnly" | "status">;
const isCardRoom = (r: unknown): r is CardRoom =>
  typeof r === "object" && r !== null && typeof (r as CardRoom).entries === "function" && typeof (r as CardRoom).patch === "function";

/** Mark (or unmark) the card in `room`. Some true/false when the card is there, undefined when it is not. */
async function markIn(room: CardRoom, session: string, a: FeedbackAnswer, app: string | undefined, now: number): Promise<boolean | undefined> {
  const found = findSessionCard(session, a.id, room.entries());
  if (!found) return undefined;
  if (!!found.card.changed === a.done) return true;
  if (room.readOnly || room.status === "access-removed" || room.status === "closed") return false;
  try {
    const wrote = await room.patch(found.id, changedField(a.done, app, now), found.card);
    return !wrote.pending;
  } catch {
    return false;
  }
}

/**
 * Mark the card behind note `id` "Changed in Builder" (done) or take the mark off (not done), in one of the sessions that
 * project started here. True when the session now says what was asked, including when it already did; false when the card is
 * not one of that project's, the session is view only, or the change was not confirmed. A session not open here is opened with
 * presence off, so nobody is shown in it, and closed after.
 */
export async function markSessionNote(a: FeedbackAnswer, pane: SessionFeedbackPane, now: () => number = Date.now): Promise<boolean> {
  const { collab } = pane;
  if (!collab) return false;
  for (const { session, app } of await sessionsAsked(a.project, pane)) {
    const open = pane.openRoom?.(session);
    if (isCardRoom(open)) {
      const out = await markIn(open, session, a, app, now());
      if (out !== undefined) return out;
      continue;
    }
    let room: Awaited<ReturnType<MiniCollab["room"]>> | null = null;
    try {
      room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
      await roomSettled(room as never);
      if (room.status === "access-removed") continue;
      const out = await markIn(room as unknown as CardRoom, session, a, app, now());
      if (out !== undefined) return out;
    } catch {
      /* a session that cannot be read has nothing to mark */
    } finally {
      room?.close();
    }
  }
  return false;
}

// ------------------------------------------------------------------ how the talk is going

/**
 * How the talk with this key is going (`talk`, 1.6): not started when no session listed in this workspace now carries the key and
 * this device's record names none that still is (The talk travels with the board, talkAgain.ts `talkSessionOf`); else started,
 * with the counts of `talkProgress` when its room could be read (the one a session screen has open, or one opened just to read,
 * with presence off, and closed after). Null with neither the list nor a device record to read. 1.8:
 * with `back`, a started talk also says the session's way back, as Creative's own rule (`checkBack`) reads it.
 */
export async function readTalkStatus(key: string, pane: SessionFeedbackPane, o: { back?: boolean } = {}): Promise<WorkTalkAnswer | null> {
  const { collab, kv } = pane;
  if (!kv && !pane.sessions) return null;
  // The talk travels with the board (talkAgain.ts): the session listed with the key, else the one this device's record names.
  const session = pane.sessions ? await talkSessionHere(kv, key, pane.sessions()) : await talkSessionIn(kv, key);
  const info = session ? pane.listed(session) : undefined;
  if (!session || !info) return { started: false };
  const b = o.back ? checkBack("creative", { session, title: info.title, kind: info.kind }) : undefined;
  const started = { started: true as const, ...(b ? { back: b } : {}) };
  const open = pane.openEntries?.(session) ?? null;
  if (open) return { ...started, ...talkProgress(info.kind, open) };
  if (!collab) return started;
  // Presence off: asking how the talk is going must never show this person in the session.
  let room: Awaited<ReturnType<MiniCollab["room"]>> | null = null;
  try {
    room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
    await roomSettled(room as never);
    return room.status === "access-removed" || room.status === "loading" ? started : { ...started, ...talkProgress(info.kind, room.entries()) };
  } catch {
    return started;
  } finally {
    room?.close();
  }
}

// ------------------------------------------------------------------ live across apps

/** Where the live count looks: the session room a session screen here has open, and whether this frame is on screen now. */
export interface TalkLiveLook {
  room?: (session: string) => LiveRoom | null | undefined;
  hidden?: () => boolean;
}

/**
 * How many people are in the session of the talk with this key right now (`talk-live`, 1.10): `{ here }` from the presence of the
 * session's room when a session screen here has it open and live (`talkLiveCount`), else `{}`: Creative cannot see who is there,
 * which never means nobody is. The session is found as `talk` finds it (the listing's key first, then this device's record), and
 * only while it is listed in this workspace. Null with neither the list nor a device record to read. It never opens a room.
 */
export async function readTalkLive(key: string, pane: SessionFeedbackPane, look: TalkLiveLook = {}): Promise<WorkTalkLiveAnswer | null> {
  const { kv } = pane;
  if (!kv && !pane.sessions) return null;
  const session = pane.sessions ? await talkSessionHere(kv, key, pane.sessions()) : await talkSessionIn(kv, key);
  if (!session || !pane.listed(session)) return {};
  const here = talkLiveCount((look.room ?? openRoomOf)(session) as LiveRoom | undefined, (look.hidden ?? frameHidden)());
  return here === null ? {} : { here };
}

/**
 * How many people are in the review the sketch with this key was sent to, right now (`review-live`, 1.11): `{ here }` from the
 * presence of that session's room when a session screen here has it open and live, else `{}` (Creative cannot see who is there,
 * which never means nobody is). The session is found as Open finds it (The review travels with the board, reviewFollows.ts
 * `reviewSessionOf`: the listing's key first, then this device's record), only while it is listed in this workspace, and only when the
 * open room's kept sketch carries the same key, so a key alone reaches nothing else. With `session` (Builder's review row), only when
 * the sketch's review is that session. Null with neither the list nor a device record to read. It never opens a room.
 */
export async function readReviewLive(ask: WorkReviewLiveAsk, pane: Pick<SessionFeedbackPane, "kv" | "listed" | "sessions">, look: TalkLiveLook = {}): Promise<WorkTalkLiveAnswer | null> {
  if (!pane.kv && !pane.sessions) return null;
  const session = await reviewSessionFor(pane, ask.sketch);
  if (!session || (ask.session !== undefined && ask.session !== session) || !pane.listed(session)) return {};
  const room = (look.room ?? openRoomOf)(session) as (LiveRoom & { entries?: () => Iterable<{ id: string; value: unknown }> }) | null | undefined;
  let sketch: ReturnType<typeof keptSketch> = null;
  try { sketch = typeof room?.entries === "function" ? keptSketch([...room.entries()]) : null; } catch { sketch = null; }
  if (sketch?.sketchKey !== ask.sketch) return {};
  const here = talkLiveCount(room, (look.hidden ?? frameHidden)());
  return here === null ? {} : { here };
}

const linkApi = (): MiniLink | undefined => { try { return (mini as { link?: MiniLink }).link; } catch { return undefined; } };

/** Serve `work.feedback.creative` while Creative's Trail lab is on. `pane` is read at each call. */
export function useServeSessionFeedback(on: boolean, pane: () => Omit<SessionFeedbackPane, "openEntries">): void {
  const now = useRef(pane);
  now.current = pane;
  useEffect(() => {
    const link = linkApi();
    if (!on || !link) return;
    let served: LinkProvider | null = null;
    try {
      served = serveWorkFeedback(link, "creative", {
        notes: (project) => readSessionFeedback(project, { ...now.current(), openEntries: openRoomEntries }),
        answered: (a) => markSessionNote(a, { ...now.current(), openRoom: openRoomOf }),
        // Keeping the session in step (sessionInStep.ts): the newest session from that app hears what changed.
        update: (u, until) => updateSession(u, until, { ...now.current(), openRoom: openRoomOf }),
        // The screen in the session (1.4): an update may carry the app's parts in page order, kept beside the outline.
        screen: true,
        // Ask the session (askLink.ts): one question from Builder, as a card no person wrote, in the newest session from that app.
        ask: (q, until) => askSession(q, until, { ...now.current(), openRoom: openRoomOf }),
        // The review follows the sketch into the app (reviewFollows.ts): a sketch's review session becomes the app's.
        reviewMade: (m, until) => followSketch(m, until, { ...now.current(), openRoom: openRoomOf }),
        // How the talk is going (talkAgain.ts): Canvas asks how a "Talk it over" session is going, counts only.
        talk: (key, o) => readTalkStatus(key, { ...now.current(), openEntries: openRoomEntries }, o),
        // The talk in Where this app is (1.8): Builder may ask for the talk's way back too, to open it.
        talkBack: true,
        // Live across apps (1.10): how many are in the talk's session now, only from a room already open here.
        talkLive: (key) => readTalkLive(key, now.current()),
        // Live in the review too (1.11): how many are in the review a sketch was sent to, by the sketch's key, only from a room open here.
        reviewLive: (ask) => readReviewLive(ask, now.current()),
      });
    } catch { return; }
    return () => served?.close();
  }, [on]);
}
