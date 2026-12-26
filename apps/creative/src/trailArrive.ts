// Arrive where you were sent (Trail, Labs; docs/design/trail.md): a session started from a hand-off (Review the sketch, Talk it
// over, Get feedback in a session), or a talk or review opened again from one, arrives with the kit's moment
// (ui/kit/src/trailArrive.tsx): the session's screen settles in, a ring in the sender's tint lights the inside of the window's
// edge, and "From Canvas · Launch board" says where it came from, once per hand-off. The session's own screen (Session.tsx) is
// not changed for it: the moment rings the whole screen, so its seeded cards are not ringed one by one.
//
// Leave as one motion (docs/design/trail.md): a way back that opens a session (`{ session, title, kind }`) and says where it came
// from (its optional `from`, read strictly by the kit) arrives with the same moment: "From Builder · Tally". An older app's way
// back, with no `from`, opens the session as before, with no moment.
import { readTrailFrom, type TrailArrival } from "@mini/kit";
import type { SessionArrival } from "./handoff";

/** The arrival the moment plays for the session a hand-off started or opened again; only with Creative's Trail lab on. */
export function sessionArrived(h: Pick<SessionArrival, "id" | "from" | "title"> | null | undefined, on: boolean): TrailArrival | null {
  return on && h && h.from !== "agent" ? { key: `session:${h.id}`, from: h.from, place: h.title } : null;
}

/** The session's screen, where the work arrived. */
export function sessionScreen(): Element | null {
  return typeof document === "undefined" ? null : document.querySelector("main.creative-app.session");
}

let backs = 0;
/** The arrival for a way back that opened a session and says where it came from; only with Creative's Trail lab on. One per open. */
export function backArrived(params: unknown, on: boolean): TrailArrival | null {
  const from = on ? readTrailFrom(params, "creative") : null;
  return from ? { key: `back:${++backs}`, from: from.app, place: from.place } : null;
}
