// What it can touch in the Portal app (Labs: `labs.touch`, design hub portal.html#touch: "The same map shows on install,
// update, Builder, Portal approvals and App settings"; "Who it's for: ... approvers, who read the same map on a listing").
// The switch is a core setting the Portal app cannot read, so the shell tells every Portal frame whether it is on: a
// `labs.touch {on}` command when the lab changes, and to a new Portal document once it is ready while the lab is on (the
// same path as Pre-mended's word, premendedPortal.ts). The Portal then draws a listing's access as the map. It only shows:
// nothing an approver, the Agent or the Portal may do changes, and nothing is granted.
import { effect } from "@preact/signals";
import { labTouch } from "../state/labSignals";
import { broadcast, onFrameReady, post } from "./bridge";
import { PORTAL_APP } from "./premendedPortal";

/** The command the Portal listens for (apps/portal/src/touch.ts). */
export const TOUCH_COMMAND = "labs.touch";

const message = (on: boolean) => ({ type: "command", name: TOUCH_COMMAND, args: { on } });

let wired = false;
/** Keep the Portal's frames told whether What it can touch is on. Idempotent. */
export function wireTouchPortal(): void {
  if (wired) return;
  wired = true;
  let last: boolean | undefined;
  effect(() => {
    const on = labTouch.value;
    // The first run only records an off lab: a frame that is already ready heard nothing yet, and off needs no word.
    if (last === undefined && !on) { last = on; return; }
    if (on === last) return;
    last = on;
    broadcast(message(on), (c) => c.appId === PORTAL_APP);
  });
  // A new Portal document (first load or a reload) starts off; it hears only when the lab is on.
  onFrameReady((ctx) => { if (ctx.appId === PORTAL_APP && labTouch.peek()) post(ctx, message(true)); });
}
