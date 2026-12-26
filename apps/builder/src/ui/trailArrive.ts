// Arrive where you were sent (Trail, Labs; docs/design/trail.md): a prompt Canvas or Creative sent with Make an app from this
// lands in Start's box with the kit's arrival moment (ui/kit/src/trailArrive.tsx): the box lifts into place, a ring in the
// sender's tint lands with it, and "From Canvas · Launch board" says where the words came from, once per hand-off.
//
// Leave as one motion (docs/design/trail.md): a way back that opens an app (`{ project }`) now says where it came from, in its
// optional `from` (read strictly by the kit), and the app's working screen arrives with the same moment: "From Creative · Spring
// launch". An older app's way back, with no `from`, opens the app as before, with no moment. Builder's own way backs carry the
// open app's name as their `from`, and its hand-offs give the kit's send-off on the control pressed.
import { readTrailFrom, type TrailArrival } from "@mini/kit";
import type { PromptArrival } from "../core/handoff";

/** The arrival the moment plays for Start's prompt: only with Builder's Trail lab on, and not once the note was dismissed. */
export function promptArrived(arrival: Pick<PromptArrival, "id" | "from" | "title"> & { quiet?: true } | null | undefined, on: boolean): TrailArrival | null {
  return on && arrival && !arrival.quiet ? { key: `prompt:${arrival.id}`, from: arrival.from, place: arrival.title } : null;
}

/** Start's prompt box, where the words arrived. */
export function promptBox(): Element | null {
  return typeof document === "undefined" ? null : document.querySelector(".bd-at-start .bd-start-box");
}

/** The open app's name, as Builder's title shows it, for the `from` of a way back; none on Start, where no app is open. */
export function appPlace(d: { name: string; app?: { header: { name: string } } } | null | undefined, atStart: boolean): string {
  return !atStart && d?.app ? d.name.trim() || d.app.header.name : "";
}

let backs = 0;
/** The arrival for a way back that opened an app and says where it came from; only with Builder's Trail lab on. One per open. */
export function backArrived(params: unknown, on: boolean): TrailArrival | null {
  const from = on ? readTrailFrom(params, "builder") : null;
  return from ? { key: `back:${++backs}`, from: from.app, place: from.place } : null;
}

/** The app's working screen, where a way back arrived. */
export function workScreen(): Element | null {
  return typeof document === "undefined" ? null : document.querySelector(".bd.bd-working");
}
