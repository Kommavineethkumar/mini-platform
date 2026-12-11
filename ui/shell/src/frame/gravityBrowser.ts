// Gravity in the Browser (Labs: `labs.gravity`, design hub sidebar.html#gravity and #places, "press Pin this place"). The
// switch is a core setting the Browser cannot read, so the shell tells every Browser frame whether it is on: a `labs.gravity
// {on}` command when the lab changes, and to a new Browser document once it is ready while the lab is on (the same path as
// Pre-mended's word, premendedPortal.ts). With it on, the page's own right-click menu offers Pin this place and the other place
// steps (apps/browser/src/core/pagePlace.ts), each only on the person's press and with Undo where it moves or forgets. Off, the
// menu is as it was. Nothing the Agent may do changes.
import { effect } from "@preact/signals";
import { labGravity } from "../state/labSignals";
import { broadcast, onFrameReady, post } from "./bridge";

/** The Browser app (its manifest id). */
export const BROWSER_APP = "dev.mini.browser";

/** The command the Browser listens for (apps/browser/src/gravity.ts `GRAVITY_COMMAND`). */
export const GRAVITY_COMMAND = "labs.gravity";

const message = (on: boolean) => ({ type: "command", name: GRAVITY_COMMAND, args: { on } });

let wired = false;
/** Keep Browser frames told whether Gravity is on. Idempotent. */
export function wireGravityBrowser(): void {
  if (wired) return;
  wired = true;
  let last: boolean | undefined;
  effect(() => {
    const on = labGravity.value;
    // The first run only records the state: a frame already ready heard nothing yet, and an off lab needs no word.
    if (last === undefined && !on) { last = on; return; }
    if (on === last) return;
    last = on;
    broadcast(message(on), (c) => c.appId === BROWSER_APP);
  });
  // A new Browser document (first load or a reload) starts off; it hears only while the lab is on.
  onFrameReady((ctx) => { if (ctx.appId === BROWSER_APP && labGravity.peek()) post(ctx, message(true)); });
}
