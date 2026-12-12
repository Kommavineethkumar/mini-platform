// Gravity, with Pins as places (labs, core setting `labs.gravity`; design hub sidebar.html#places, "Open app & split panes":
// "A pin opens in the focused pane, or in the pane that already shows its page"). Notes, the Editor and the Reader already tell
// the shell which pinned item their pane shows (apps/notes/src/placePane.ts and the others), so going back to a place opens it in
// the pane that already shows it. The Agent's pinned chats got only the focused-pane rule: with two Agent panes, going back to a
// pinned chat the left pane shows, while the right one was focused, opened it again on the right. Now, while the shell says
// Gravity is on, each Agent pane tells the shell which pinned chat it shows: the chat's sidebar row id (its id) only, or null when
// the pane shows no pinned chat with a row. Nothing else: no words, no spot, no position. The shell keeps it in memory per pane
// (ui/shell/src/state/gravityPlacePane.ts) and uses it only on the person's own press. Pure: no DOM, no host.
import type { GravityWord } from "./placeMarks";

/** The message posted (ui/shell/src/state/gravityPlacePaneMsg.ts `GRAVITY_PLACE`). */
export const GRAVITY_PLACE = "gravity.place";

export type PostPlace = (msg: { type: string; row: string | null }) => void;

/** A chat as this needs it: its id, and whether it is pinned. */
export interface PaneChat { id: string; pinned?: boolean }

/**
 * The row id of the pinned chat this pane shows, or null: `openId` is the chat open here, `rows` the chats that have a sidebar row
 * (pinned first, archived left out). A chat with no row, or not pinned, is no place.
 */
export function shownPlace(openId: string | undefined, rows: readonly PaneChat[]): string | null {
  if (!openId) return null;
  return rows.some((c) => c.id === openId && c.pinned) ? openId : null;
}

export interface PlaceTeller {
  /** The pinned chat this pane shows now (null for none). Told at once while the lab is on, and only when it changed. */
  set(row: string | null): void;
  /** Stop hearing the lab, and say the pane shows nothing if it had said otherwise. */
  stop(): void;
}

/**
 * Keep the shell told which pinned chat this pane shows while the lab is on: nothing said while it is off (the shell starts out
 * knowing of none); when it goes on, the chat shown then if any; after that, only a change; null once when the lab goes off or
 * the pane stops publishing.
 */
export function placeTeller(lab: GravityWord, post: PostPlace): PlaceTeller {
  let row: string | null = null;
  let last: string | null = null;
  const tell = () => {
    const now = lab.on ? row : null;
    if (now === last) return;
    last = now;
    post({ type: GRAVITY_PLACE, row: now });
  };
  const off = lab.subscribe(tell);
  return {
    set(next) { row = next; tell(); },
    stop() {
      off();
      if (last !== null) { last = null; post({ type: GRAVITY_PLACE, row: null }); }
    },
  };
}
