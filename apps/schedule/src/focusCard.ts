// "Start focus" on the reminder at the top of Mini, before a block of a day plan (dayPlan.ts) and while it is on. The worker puts the
// button there when Focus is here; a press comes to the app as the card's other buttons do (readyPress.ts), and starts the block as
// "Start focus" in an event's dialog does. Nothing starts by itself. The card still names no private event.
import type { mini } from "@mini/sdk";
import { boardTaskOf } from "./about";
import { notesActionId, notesOfAction, type NotesPress } from "./aroundMeeting";
import { isPlanBlock } from "./dayPlan";
import { notStarted } from "./doing";
import { waitForScreen } from "./joinAction";
import type { Occurrence, ScheduleEvent } from "./model";
import { REMINDER_ACTIVITY_ID } from "./reminders";
import { focusMinutes } from "./taskBlocks";

const PREFIX = "focus.", NOTES = "notes.", ID_MAX = 64;
export const FOCUS_ACTION = "focus.session.start.v1";
export const START_LABEL = "Start focus";

/** The button's id: the event and its day, as the Notes button names them. Null for anything but a block of a day plan. */
export function focusActionId(o: Occurrence, onlyMe: boolean): string | null {
  const id = o.private && isPlanBlock(o.value) ? notesActionId(o, onlyMe)?.replace(NOTES, PREFIX) ?? null : null;
  return id && id.length <= ID_MAX ? id : null;
}
export const focusOfAction = (action: unknown): NotesPress | null =>
  typeof action === "string" && action.startsWith(PREFIX) ? notesOfAction(`${NOTES}${action.slice(PREFIX.length)}`) : null;

/** Starts a focus block for it, as long as what is left of it, and answers what to say. */
export async function startBlock(m: Pick<typeof mini, "intents" | "context">, value: ScheduleEvent, now: number): Promise<{ said: string; wrong?: true }> {
  const task = boardTaskOf(value), workspace = m.context?.workspace;
  if (value.end <= now) return { said: "The time for this has passed.", wrong: true };
  try {
    const r = await m.intents.send({ intent: "focus.start", data: { title: value.title, minutes: focusMinutes(value, now), ...(task === null ? {} : { linkedTaskId: task }), ...(workspace ? { expectedWorkspace: workspace } : {}) } });
    return r.ok ? { said: "Focus started." } : { said: notStarted(r), wrong: true };
  } catch { return { said: notStarted(null), wrong: true }; }
}

/** What App binds while an open schedule is on screen: null means it is not ready. */
export type Starter = (press: NotesPress) => Promise<{ said: string; wrong?: true } | null>;
let bound: Starter | null = null;
export const bindStarter = (fn: Starter | null): void => { bound = fn; };

/** Listens for presses on the button. Returns the unsubscribe. */
export function watchCardFocus(m: { activities: Pick<typeof mini.activities, "onAction"> }, say: (text: string, wrong: boolean) => void, waitMs = 4000, pollMs = 50): () => void {
  let working = false;
  const start = async (press: NotesPress) => {
    if (working) return;
    working = true;
    try {
      const got = await waitForScreen(() => (bound ? bound(press) : Promise.resolve(null)), waitMs, pollMs);
      if ("answer" in got) say(got.answer.said, got.answer.wrong === true);
      else say("failed" in got ? "Focus was not started. Open Focus to start it." : "Schedule is still opening. Try again in a moment.", true);
    } finally { working = false; }
  };
  return m.activities.onAction(({ id, action }) => {
    const press = id === REMINDER_ACTIVITY_ID ? focusOfAction(action) : null;
    if (press) void start(press);
  });
}
