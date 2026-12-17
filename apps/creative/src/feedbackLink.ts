// Feedback comes home (Trail, Labs: Creative `labsTrail`; docs/design/trail.md "Feedback comes home"). When a Builder app
// started a review session here ("Send to… › Get feedback in a session"), the cards people add to it go back to that app:
// Creative serves `work.feedback.creative` and answers Builder's `notes` for one project. It finds the sessions started from that
// project in Trail's book on this device, and reads each session's cards from its own room: the one a session screen already
// has open, or one it opens just to read, with presence off, so nobody is shown in the session.
//
// What leaves: each card's words and when it was written; and the session as the way back. Never who wrote it, a vote, a count
// of votes or the vote order (so hidden votes stay hidden), a reaction, a lane's id or a card's id. Off, nothing answers.
import { useEffect, useRef } from "preact/hooks";
import type { TrailEntry } from "@mini/kit";
import { feedbackNoteId, fitFeedback, mini, serveWorkFeedback, type FeedbackNote, type Kv, type LinkProvider, type MiniCollab, type MiniLink, type WorkFeedback } from "@mini/sdk";
import { roomOf, SESSION_ID, validItem, type Card, type Item, type SessionInfo } from "./model";
import { checkBack, openRoomEntries, readBook, TRAIL_BOOK_KEY } from "./trail";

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
  const notes: FeedbackNote[] = [];
  for (const e of entries) {
    if (validItem(e.id, e.value) !== null || (e.value as Item).t !== "card") continue;
    const c = e.value as Card;
    notes.push({ id: feedbackNoteId("creative", session, e.id), text: c.text, at: c.at });
  }
  return notes;
}

/** What the provider reads of Creative at the moment it is asked. */
export interface SessionFeedbackPane {
  collab: MiniCollab | undefined;
  kv: Kv | undefined;
  /** A session as the list of sessions has it in this workspace, or undefined when it is not listed here. */
  listed: (session: string) => SessionInfo | undefined;
  /** The entries of a session's room when a session screen has it open; else null. */
  openEntries?: (session: string) => { id: string; value: unknown }[] | null;
}

/** Wait for a room that is still loading, at most `ms`. */
function settled(room: { status: string; subscribe(type: "status", cb: (e: { status: string }) => void): () => void }, ms = 1500): Promise<void> {
  if (room.status !== "loading") return Promise.resolve();
  return new Promise((resolve) => {
    let off: () => void = () => {};
    const timer = setTimeout(() => { off(); resolve(); }, ms);
    off = room.subscribe("status", ({ status }) => { if (status !== "loading") { clearTimeout(timer); off(); resolve(); } });
  });
}

/** Read what came back for `project`, from Trail's book and the sessions' rooms, without joining any room's presence. */
export async function readSessionFeedback(project: string, pane: SessionFeedbackPane): Promise<WorkFeedback | null> {
  const { collab, kv } = pane;
  if (!collab || !kv) return null;
  const book = readBook(await kv.get(TRAIL_BOOK_KEY));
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
      await settled(room as never);
      if (room.status !== "access-removed") notes.push(...sessionNotes(session, room.entries()));
    } catch {
      /* a session that cannot be read says nothing */
    } finally {
      room?.close();
    }
  }
  return fitFeedback(notes, { title: info.title, back });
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
    try { served = serveWorkFeedback(link, "creative", (project) => readSessionFeedback(project, { ...now.current(), openEntries: openRoomEntries })); } catch { return; }
    return () => served?.close();
  }, [on]);
}
