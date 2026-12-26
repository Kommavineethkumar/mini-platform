// The Notes and Review buttons on Schedule's card (aroundMeeting.ts). A press comes to the app as Join's does (reminderJoin.ts):
// the shell opens Schedule first when it is not open, and the listener answers at once. Review names a note, so it opens Notes
// straight away. Notes names an event, and its note may not be made yet, so it waits for the open schedule, as Join does.
import type { mini } from "@mini/sdk";
import { noteOfReview, notesOfAction, reviewView, type NotesPress } from "./aroundMeeting";
import { waitForScreen } from "./joinAction";
import { NOTES_APP, type NotesAnswer } from "./meetingNotes";
import { REMINDER_ACTIVITY_ID } from "./reminders";

/** What App binds while an open schedule is on screen: null means it is not ready. */
export type Noter = (press: NotesPress) => Promise<NotesAnswer | null>;
let bound: Noter | null = null;
export const bindNoter = (fn: Noter | null): void => { bound = fn; };

type Host = { activities: Pick<typeof mini.activities, "onAction" | "end">; ui: Pick<typeof mini.ui, "openView"> };

/** Listens for presses on Notes and Review. Returns the unsubscribe. A refusal is said once, in one plain sentence, through `say`. */
export function watchCardNotes(m: Host, say: (text: string) => void, waitMs = 4000, pollMs = 50): () => void {
  let working = false;
  const notes = async (press: NotesPress) => {
    if (working) return;
    working = true;
    try {
      const got = await waitForScreen(() => (bound ? bound(press) : Promise.resolve(null)), waitMs, pollMs);
      if (!("answer" in got)) say("failed" in got ? "Could not open the notes. Try again." : "Schedule is still opening. Try again in a moment.");
      else if ("open" in got.answer) m.ui.openView({ app: NOTES_APP, view: "main", params: { noteId: got.answer.open, write: true } });
      else say(got.answer.message);
    } catch { say("Could not open the notes. Try again."); }
    finally { working = false; }
  };
  return m.activities.onAction(({ id, action }) => {
    if (id !== REMINDER_ACTIVITY_ID) return;
    const press = notesOfAction(action), noteId = noteOfReview(action);
    if (press) void notes(press);
    if (!noteId) return;
    m.ui.openView(reviewView(noteId, Date.now()));
    // Looked at: the card has done its work.
    void Promise.resolve(m.activities.end(REMINDER_ACTIVITY_ID, { dismissAfterMs: 0 })).catch(() => {});
  });
}
