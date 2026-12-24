// A block that ends when the time planned for its task does: Schedule hands over the task with the minutes left
// (`handedTask` in focusTasks.ts), and Focus offers "Focus until 3:00 PM". Pure; App.tsx draws it.
import { BLOCK_MAX, BLOCK_MIN } from "./moreTime";
import { lineOf, type DayEvent } from "./nextEvent";
import { sameName } from "./planned";

const MIN = 60_000;

/** The whole minutes a block has until the minute `at` is in; null when that is too short or too long for a block. */
export function minutesUntil(at: number, now: number): number | null {
  const n = Math.ceil((Math.floor(at / MIN) * MIN - now) / MIN);
  return n >= BLOCK_MIN && n <= BLOCK_MAX ? n : null;
}

/** The day's events without the time set aside for `title` itself, which is no reason to end a block for it. */
export const withoutOwnTime = (events: DayEvent[], title: string | undefined): DayEvent[] =>
  title ? events.filter((e) => e.team || !e.title || sameName(e.title) !== sameName(lineOf(title))) : events;
