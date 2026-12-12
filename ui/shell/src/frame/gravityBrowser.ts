// Gravity in the Browser (Labs: `labs.gravity`, design hub sidebar.html#gravity and #places, "press Pin this place"). The
// switch is a core setting the Browser cannot read, so the shell tells every Browser frame whether it is on: a `labs.gravity
// {on}` command when the lab changes, and to a new Browser document once it is ready while the lab is on (the same path as
// Pre-mended's word, premendedPortal.ts). With it on, the page's own right-click menu offers Pin this place and the other place
// steps (apps/browser/src/core/pagePlace.ts), each only on the person's press and with Undo where it moves or forgets. Off, the
// menu is as it was. Nothing the Agent may do changes.
//
// Notes hears the same word (apps/notes/src/gravityFront.ts): with it on, Notes posts `gravity.front` for the note open in its
// pane (ids, its title and the pages its links point to), which the shell keeps in memory (state/gravityFront.ts) so the
// sidebar can offer back sunk tabs related to the note in the focused pane, on a press, with Undo. A message from any other
// app, or while the lab is off, is dropped; turning the lab off forgets every note.
//
// Schedule hears it too (apps/schedule/src/gravitySoon.ts): with it on, Schedule posts `gravity.soon` for the events on now
// or soon that link to a page (ids, titles, times and the pages), which the shell keeps in memory per Schedule frame
// (state/gravitySoon.ts) for the same offer. Dropped from any other app, while the lab is off, and when the frame reloads.
//
// The Editor hears it too (apps/editor/src/placeLight.ts): with it on, going back to a pinned file's place lights the line it
// lands on for a moment, and the Editor posts `gravity.front` for the file open in its pane (apps/editor/src/gravityFront.ts:
// its path, name and the pages it links to), kept like a note's, so a file focused or beside you is a reason too. A file's id
// must be a folder path and a note's a Notes id; the sending frame, not the message, says which app it is.
//
// So does the Reader (apps/reader/src/placeLight.ts): with it on, going back to a pinned PDF's place lights the words the person
// had selected as they kept it, for a moment.
//
// Notes, the Editor and the Reader also post `gravity.place` with the sidebar row id of the pinned item open in their pane
// (state/gravityPlacePaneMsg.ts), so going back to a place opens it in the pane that already shows it (state/gravityPlacePane.ts).
// Dropped from any other app and while the lab is off; a reloaded frame's word is forgotten, and turning the lab off forgets all.
//
// The Browser posts `gravity.spots`: for each place it keeps on a pinned tab, roughly how far down its page the spot is (a
// share in twentieths, never the page's words or offsets; state/gravitySpotsMsg.ts), so the Places section can draw a small page
// with the spot marked (state/gravitySpots.ts). The Editor, the Reader and Notes post the same for their pinned files, PDFs and
// notes (apps/editor/src/placeMarks.ts, apps/reader/src/placeMarks.ts, apps/notes/src/placeMarks.ts), and the Agent for its pinned
// chats (apps/agent/src/core/placeMarks.ts: how far through the chat the kept message is), so the Agent hears the switch too.
// Read only from those five apps while the lab is on; each app's newest word replaces its own last, and turning the lab off
// forgets it all.
import { effect } from "@preact/signals";
import { labGravity } from "../state/labSignals";
import { clearFrontNotes, noteFront } from "../state/gravityFront";
import { FRONT_APPS, FRONT_NOTES_APP, frontIdFits } from "../state/gravityFrontMsg";
import { clearSoonEvents, scheduleSoon } from "../state/gravitySoon";
import { SOON_SCHEDULE_APP } from "../state/gravitySoonMsg";
import { clearPlacePanes, placeShown } from "../state/gravityPlacePane";
import { PLACE_PANE_APPS } from "../state/gravityPlacePaneMsg";
import { clearPlaceMarks, setPlaceMarks, SPOTS_AGENT_APP, SPOTS_APPS } from "../state/gravitySpots";
import { broadcast, onFrameReady, post, tapFrameMessages } from "./bridge";

/** The Browser app (its manifest id). */
export const BROWSER_APP = "dev.mini.browser";

/** The command the Browser listens for (apps/browser/src/gravity.ts `GRAVITY_COMMAND`). */
export const GRAVITY_COMMAND = "labs.gravity";

/** The Editor app (its manifest id). */
export const EDITOR_APP = "dev.mini.editor";

/** The Reader app (its manifest id). */
export const READER_APP = "dev.mini.reader";

/**
 * The apps told the switch: the Browser (its page menu), Notes (the note in front), Schedule (the events on now or soon), the
 * Editor and the Reader (the light on a place gone back to), and the Agent (where its pinned chats' spots are).
 */
const told = (appId: string) =>
  appId === BROWSER_APP || appId === FRONT_NOTES_APP || appId === SOON_SCHEDULE_APP || appId === EDITOR_APP || appId === READER_APP
  || appId === SPOTS_AGENT_APP;

const message = (on: boolean) => ({ type: "command", name: GRAVITY_COMMAND, args: { on } });

let wired = false;
/** Keep Browser, Notes, Schedule, Editor, Reader and Agent frames told whether Gravity is on, and read what Notes and Schedule say. Idempotent. */
export function wireGravityBrowser(): void {
  if (wired) return;
  wired = true;
  let last: boolean | undefined;
  effect(() => {
    const on = labGravity.value;
    // The first run only records the state: a frame already ready heard nothing yet, and an off lab needs no word.
    if (last === undefined && !on) { last = on; return; }
    if (on === last) return;
    last = on;
    if (!on) { clearFrontNotes(); clearSoonEvents(); clearPlacePanes(); clearPlaceMarks(); }
    broadcast(message(on), (c) => told(c.appId));
  });
  // A new Browser, Notes, Schedule, Editor, Reader or Agent document (first load or a reload) starts off; it hears only while the lab is on. A reloaded Notes
  // pane has nothing open yet, so what it said before is forgotten until it says again.
  onFrameReady((ctx) => {
    if (FRONT_APPS.includes(ctx.appId)) noteFront(ctx.itemId, null, ctx.appId);
    if (ctx.appId === SOON_SCHEDULE_APP) scheduleSoon(ctx.itemId, []);
    if (PLACE_PANE_APPS.includes(ctx.appId)) placeShown(ctx.itemId, ctx.appId, null);
    if (told(ctx.appId) && labGravity.peek()) post(ctx, message(true));
  });
  tapFrameMessages((ctx, msg) => {
    if (!labGravity.peek()) return;
    if (msg.type === "gravity.front" && FRONT_APPS.includes(ctx.appId)) {
      noteFront(ctx.itemId, msg.note && frontIdFits(ctx.appId, msg.note.id) ? msg.note : null, ctx.appId);
    }
    else if (msg.type === "gravity.soon" && ctx.appId === SOON_SCHEDULE_APP) scheduleSoon(ctx.itemId, msg.events);
    else if (msg.type === "gravity.place" && PLACE_PANE_APPS.includes(ctx.appId)) placeShown(ctx.itemId, ctx.appId, msg.row);
    else if (msg.type === "gravity.spots" && SPOTS_APPS.includes(ctx.appId)) setPlaceMarks(msg.marks, ctx.appId);
  });
}
