// What was made of something another app sent here (`mini.intents.made`): Mini says "Event on Mon 28 Dec, 10:00" with Open, and the way back
// to where it came from. An Only me event goes without its title, as on its cards.
import { mini } from "@mini/sdk";
import { dayKey, type ScheduleEvent } from "./model";
import { isWholeDays } from "./wholeDays";

export interface MadeHere { id: string; value: ScheduleEvent; /** Only me. */ own: boolean }
/** Several are added from one list in more than one go when some did not land the first time. */
const soFar = new WeakMap<object, number>();

/** `got`: the view params it came in. */
export function tellMade(got: unknown, made: readonly MadeHere[]): void {
  const first = made[0];
  if (!first || typeof got !== "object" || !got) return;
  const count = (soFar.get(got) ?? 0) + made.length, { id, value, own } = first, day = dayKey(value.start);
  soFar.set(got, count);
  // The first of several opens the week they begin in.
  mini.intents?.made?.(got, { kind: "event", ...(count > 1 ? { count } : { at: isWholeDays(value) ? day : value.start, ...(own ? {} : { title: value.title }) }), open: { view: "main", params: { eventId: id, day } } });
}
