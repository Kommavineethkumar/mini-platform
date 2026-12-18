// Arrive where you were sent (Trail, Labs; docs/design/trail.md): a prompt Canvas or Creative sent with Make an app from this
// lands in Start's box with the kit's arrival moment (ui/kit/src/trailArrive.tsx): the box lifts into place, a ring in the
// sender's tint lands with it, and "From Canvas · Launch board" says where the words came from, once per hand-off.
// A way back that only opens an app (`{ project }`) carries no sender and no place, so it has no moment.
import type { TrailArrival } from "@mini/kit";
import type { PromptArrival } from "../core/handoff";

/** The arrival the moment plays for Start's prompt: only with Builder's Trail lab on, and not once the note was dismissed. */
export function promptArrived(arrival: Pick<PromptArrival, "id" | "from" | "title"> & { quiet?: true } | null | undefined, on: boolean): TrailArrival | null {
  return on && arrival && !arrival.quiet ? { key: `prompt:${arrival.id}`, from: arrival.from, place: arrival.title } : null;
}

/** Start's prompt box, where the words arrived. */
export function promptBox(): Element | null {
  return typeof document === "undefined" ? null : document.querySelector(".bd-at-start .bd-start-box");
}
