// Pre-mended in the Portal app (Labs: `labs.premended`, design hub settings.html#premended; STA-05 portal unreachable, STA-14
// load failed with retry, STA-18 rate limited; LABS-BUILT.md "Pre-mended"). The switch is a core setting the Portal app
// cannot read, so the shell tells every Portal frame whether it is on: a `labs.premended {on}` command when the lab changes,
// and to a new Portal document once it is ready while the lab is on (the same path as Copy as call's word to the Agent,
// callAgent.ts). The Portal then draws its failed reads as the three-part card. It only changes words and when a read is
// asked again; nothing the Agent or the Portal may do changes.
import { effect } from "@preact/signals";
import { labPremended } from "../state/labSignals";
import { broadcast, onFrameReady, post } from "./bridge";

/** The Portal app (its manifest id). */
export const PORTAL_APP = "dev.mini.portal";
/** The command the Portal listens for (apps/portal/src/premended.ts). */
export const PREMENDED_COMMAND = "labs.premended";

const message = (on: boolean) => ({ type: "command", name: PREMENDED_COMMAND, args: { on } });

let wired = false;
/** Keep the Portal's frames told whether Pre-mended is on. Idempotent. */
export function wirePremendedPortal(): void {
  if (wired) return;
  wired = true;
  let last: boolean | undefined;
  effect(() => {
    const on = labPremended.value;
    // The first run only records the state: a frame that is already ready heard nothing yet, and an off lab needs no word.
    if (last === undefined && !on) { last = on; return; }
    if (on === last) return;
    last = on;
    broadcast(message(on), (c) => c.appId === PORTAL_APP);
  });
  // A new Portal document (first load or a reload) starts off; it hears only when the lab is on.
  onFrameReady((ctx) => { if (ctx.appId === PORTAL_APP && labPremended.peek()) post(ctx, message(true)); });
}
