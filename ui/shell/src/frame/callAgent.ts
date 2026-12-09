// "Copy as call" in the Agent's run steps (Labs: `labs.copycall`, design hub frontier.html#copy-as-call, LABS-BUILT.md "Copy as
// call"). The switch is a core setting the Agent cannot read, so the shell tells every Agent frame whether it is on: a
// `labs.copycall {on}` command when the lab changes, and to a new Agent document once it is ready while the lab is on. The
// Agent then shows, in an opened tool step, the `mini call` line of that step's action with placeholders, and Copy. It only
// shows and copies a line; nothing runs, and nothing the Agent may do changes.
import { effect } from "@preact/signals";
import { labCopyCall } from "../state/labSignals";
import { broadcast, onFrameReady, post } from "./bridge";

/** The Agent app (the same id as `AGENT_APP` in state/labs.ts, kept here so this module stays a leaf). */
const AGENT = "dev.mini.agent";
/** The command the Agent listens for (apps/agent/src/ui/copyCall.ts). */
export const COPYCALL_COMMAND = "labs.copycall";

const message = (on: boolean) => ({ type: "command", name: COPYCALL_COMMAND, args: { on } });

let wired = false;
/** Keep the Agent's frames told whether Copy as call is on. Idempotent. */
export function wireCallAgent(): void {
  if (wired) return;
  wired = true;
  let last: boolean | undefined;
  effect(() => {
    const on = labCopyCall.value;
    // The first run only records the state: a frame that is already ready heard nothing yet, and an off lab needs no word.
    if (last === undefined && !on) { last = on; return; }
    last = on;
    broadcast(message(on), (c) => c.appId === AGENT);
  });
  // A new Agent document (first load or a reload) starts off; it hears only when the lab is on.
  onFrameReady((ctx) => { if (ctx.appId === AGENT && labCopyCall.peek()) post(ctx, message(true)); });
}
