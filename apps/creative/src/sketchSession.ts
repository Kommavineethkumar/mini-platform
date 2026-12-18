// Review a sketch before it's built (Trail, Labs: Creative `labsTrail`; docs/design/trail.md "Review a sketch before it's
// built"). A person draws a screen on a board, as a frame of texts and boxes, and before anyone makes it into an app they want
// people to look at it. "Start a session about this" on that one frame (Canvas, its lab on) offers a review session and sends the
// drawn parts in page order (`screen`, the same shape Builder's sketch of an app uses). Creative, its lab on, keeps them in the
// session's own room under `SKETCH_ID`, beside nothing else, so everyone in the session sees the same sketch in the session's
// header (ScreenPeek.tsx, "Sketched on the board"), and a part can be pressed to write a card about it, as for a Builder app.
//
// - Read only from Canvas, only for a review, with `readWorkScreen`: a part that cannot be read is left out, and a screen with
//   nothing left is no screen. A bad screen never refuses the hand-off; the session simply starts without a sketch.
// - Words only: the frame's name and its parts. No person, no id of a shape, no comment, no vote.
// - Sending the frame again offers a new session with the screen as it is then; nothing links the two yet. Writing the entry
//   again replaces it.
// - Lab off: nothing is read or kept, and a sketch already kept stays in the room, shown again when the lab is turned on.
//
// Pure but for `keepSketch`, which is handed the collab API.
import { readWorkScreen, type MiniCollab, type WorkScreen } from "@mini/sdk";
import { HANDOFF_KEY } from "./handoff";
import { isSketchEntry, oneLine, OUTLINE_LIMITS, roomOf, SESSION_ID, SKETCH_ID, validItem, type Item, type ScreenWords, type SketchEntry } from "./model";
import { roomSettled } from "./trail";

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/**
 * The screen a "Start a session about this" from Canvas carried: the parts of one frame drawn as a screen, in page order. Only
 * from Canvas and only for a review; read with `readWorkScreen` (unreadable parts left out). Null otherwise.
 */
export function arrivalSketch(params: unknown): WorkScreen | null {
  const h = rec(rec(params)?.[HANDOFF_KEY]);
  return h && h.from === "canvas" && h.kind === "review" && h.screen !== undefined ? readWorkScreen(h.screen) : null;
}

/** The entry a session keeps for a sketch, or null when it would not be a valid one. */
export function sketchEntry(title: string, screen: ScreenWords, at: number, sketchKey?: string | null): SketchEntry | null {
  const e: SketchEntry = {
    t: "sketch", from: "canvas", title: oneLine(title, OUTLINE_LIMITS.title) || "Sketch", screen: screen.map((p) => ({ k: p.k, t: p.t })), at,
    // The review follows the sketch into the app (reviewFollows.ts): the key Canvas sent it with, when it sent one.
    ...(sketchKey ? { sketchKey } : {}),
  };
  return isSketchEntry(e) ? e : null;
}

/** The sketch a session keeps, read strictly; null when there is none or it cannot be read. */
export function keptSketch(entries: readonly { id: string; value: unknown }[]): SketchEntry | null {
  const v = entries.find((e) => e.id === SKETCH_ID)?.value;
  return isSketchEntry(v) ? v : null;
}

/**
 * A session just started from a sketch keeps it in its own room, so everyone in it sees the same sketch. The room is opened with
 * presence off and closed; a session that cannot be written simply starts without one.
 */
export async function keepSketch(
  collab: MiniCollab | undefined, session: string, title: string, screen: ScreenWords, at: number = Date.now(), sketchKey?: string | null,
): Promise<boolean> {
  const entry = sketchEntry(title, screen, at, sketchKey);
  if (!collab || !entry || !SESSION_ID.test(session)) return false;
  let room: Awaited<ReturnType<MiniCollab["room"]>> | null = null;
  try {
    room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
    await roomSettled(room as never);
    if (room.readOnly) return false;
    await room.update(SKETCH_ID, entry);
    return true;
  } catch {
    return false; /* the session starts without a sketch */
  } finally {
    room?.close();
  }
}
