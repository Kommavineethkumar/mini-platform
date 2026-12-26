import type { Row } from "./core";
import { clockWord } from "./planTimes";

/** Said when the start time a person picked is already taken: which hour is there, and that both can stay. Never a refusal. */
export function TakenNote({ hour }: { hour: Row | null }) {
  return <output class={hour ? "taken-note" : "sr-only"}>
    {hour && `“${String(hour.intention)}” is already at ${clockWord(hour.startTime)}. You can still save this one, and both are kept.`}
  </output>;
}
