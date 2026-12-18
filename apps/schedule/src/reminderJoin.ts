// The Join button on the reminder card. The worker starts the card (worker.ts) with an action `join.<event id>`; a press comes
// to the app as `command activity.action {id, action}` (the SDK's `activities.onAction`) (the shell opens Schedule's main view first when no Schedule view is
// open). It is handed to the same join as the Join button on the screen (joinAction.ts), which waits for the open schedule to be
// ready and says a refusal in one plain sentence. The handler returns at once: the shell gives a command about 2.5 s, and a
// join can wait longer.
import type { mini } from "@mini/sdk";
import { joinAndSay, type JoinAnswer } from "./joinAction";
import { REMINDER_ACTIVITY_ID, eventIdOfJoin } from "./reminders";

/**
 * Listens for presses on the reminder card. Returns the unsubscribe. `onAction` also answers the shell's command (it must be
 * answered, or the press shows as a failure), so the listener returns nothing: a returned promise would be waited for.
 */
export function watchReminderJoin(
  m: { activities: Pick<typeof mini.activities, "onAction"> },
  say: (text: string) => void,
  join: (input: unknown, say: (text: string) => void) => Promise<JoinAnswer> = joinAndSay,
): () => void {
  return m.activities.onAction(({ id, action }) => {
    if (id !== REMINDER_ACTIVITY_ID) return;
    const eventId = eventIdOfJoin(action);
    if (eventId === null) return;
    void join({ id: eventId }, say).catch(() => {});
  });
}
