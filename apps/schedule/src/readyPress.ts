// The button "Open 3 things" on Schedule's reminder card (readyCard.ts). A press comes to the app as the ones on Join and Notes do
// (reminderJoin.ts, aroundPress.ts): the shell opens Schedule first when it is not open, and the listener answers at once.
import type { mini } from "@mini/sdk";
import type { NotesPress } from "./aroundMeeting";
import { waitForScreen } from "./joinAction";
import { readyOfAction } from "./readyCard";
import { REMINDER_ACTIVITY_ID } from "./reminders";

/** What App binds while an open schedule is on screen: null means it is not ready. It answers what to say, or nothing. */
export type Opener = (press: NotesPress) => Promise<{ said: string | null; wrong?: true } | null>;
let bound: Opener | null = null;
export const bindOpener = (fn: Opener | null): void => { bound = fn; };

/** Listens for presses on the button. Returns the unsubscribe. */
export function watchCardReady(m: { activities: Pick<typeof mini.activities, "onAction"> }, say: (text: string, wrong: boolean) => void, waitMs = 4000, pollMs = 50): () => void {
  let working = false;
  const open = async (press: NotesPress) => {
    if (working) return;
    working = true;
    try {
      const got = await waitForScreen(() => (bound ? bound(press) : Promise.resolve(null)), waitMs, pollMs);
      if ("answer" in got) { if (got.answer.said) say(got.answer.said, got.answer.wrong === true); }
      else say("failed" in got ? "Could not open them. Open the event in Schedule instead." : "Schedule is still opening. Try again in a moment.", true);
    } catch { say("Could not open them. Open the event in Schedule instead.", true); }
    finally { working = false; }
  };
  return m.activities.onAction(({ id, action }) => {
    const press = id === REMINDER_ACTIVITY_ID ? readyOfAction(action) : null;
    if (press) void open(press);
  });
}
