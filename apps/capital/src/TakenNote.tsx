import type { Row } from "./core";
import { clockOf } from "./dayTime";

/** Said when the start time a person picked is already taken: which hour is there, and that both can stay. Never a refusal. */
export function TakenNote({ hour, id }: { hour: Row | null; id: string }) {
  return <output id={id} class={hour ? "taken-note" : "sr-only"}>
    {hour && `“${String(hour.intention)}” is already at ${clockOf(hour.startTime)}. You can still save this one, and both are kept.`}
  </output>;
}
