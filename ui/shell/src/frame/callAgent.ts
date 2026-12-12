// "Copy as call" in the Agent's run steps and on the Dashboard's own tiles (Labs: `labs.copycall`, design hub
// frontier.html#copy-as-call, LABS-BUILT.md "Copy as call"). The switch is a core setting neither app can read, so the shell
// tells their frames whether it is on: a `labs.copycall {on}` command when the lab changes, and to a new document once it is
// ready while the lab is on.
// - The Agent then shows, in an opened tool step, the `mini call` line of that step's action with placeholders, and Copy.
// - The Dashboard also hears whether the window's show-calls toggle is on (`{on, shown}`, from `callsToggled` in callView.tsx),
//   because its tiles are drawn inside its own frame where the shell's chips cannot reach. While shown (or ⌥ held in its frame
//   on a Mac) its pinned action tiles and its widgets' action buttons tell their line instead of running. With the keyboard in
//   its frame the shell hears neither the show-calls chord nor Escape, so the Dashboard says what the person pressed there:
//   `calls.show {show}`, read from the Dashboard only and only with the lab on. It turns the window's toggle, nothing else.
// - The Agent's "Open in the bar" sends a line it shows (`calls.open {line}`), and the shell puts it in ⌘K's bar as if pasted,
//   only while the Agent's frame has the keyboard (callOpen.ts). The palette's confirm step is still the only thing that runs it.
// - The Terminal hears `labs.copycall {on}` too: with the lab on, a `mini call` line selected in its output offers "Open in
//   Mini's bar", the same `calls.open {line}` (apps/terminal/src/callOpen.ts).
// It only shows, copies and opens a line; nothing runs, and nothing the Agent may do changes.
import { effect } from "@preact/signals";
import { labCopyCall } from "../state/labSignals";
import { broadcast, handleCentrally, onFrameReady, post } from "./bridge";
import { callsToggled } from "./callView";
import { openCallLine, wireCallOpen } from "./callOpen";
import { TERMINAL, wireCallTerminal } from "./callTerminal";
import { wirePastedDash } from "./pastedDash";

/** The Agent app (the same id as `AGENT_APP` in state/labs.ts, kept here so this module stays small). */
const AGENT = "dev.mini.agent";
/** The Dashboard app, whose tiles are drawn in its own frame. */
export const DASHBOARD = "dev.mini.dashboard";
/** The command both apps listen for (apps/agent/src/ui/copyCall.tsx, apps/dashboard/src/ui/copyCall.tsx). */
export const COPYCALL_COMMAND = "labs.copycall";

const message = (on: boolean) => ({ type: "command", name: COPYCALL_COMMAND, args: { on } });
const dashMessage = (on: boolean, shown: boolean) => ({ type: "command", name: COPYCALL_COMMAND, args: { on, shown: on && shown } });

let wired = false;
/** Keep the Agent's and the Dashboard's frames told whether Copy as call is on (and the Dashboard whether calls are shown). Idempotent. */
export function wireCallAgent(): void {
  if (wired) return;
  wired = true;
  let last: boolean | undefined;
  effect(() => {
    const on = labCopyCall.value;
    // The first run only records the state: a frame that is already ready heard nothing yet, and an off lab needs no word.
    if (last === undefined && !on) { last = on; return; }
    if (last === on) return;
    last = on;
    broadcast(message(on), (c) => c.appId === AGENT || c.appId === TERMINAL);
  });
  let lastDash: string | undefined;
  effect(() => {
    const on = labCopyCall.value;
    const shown = callsToggled.value;
    const key = `${on}:${on && shown}`;
    if (lastDash === undefined && !on) { lastDash = key; return; }
    if (lastDash === key) return;
    lastDash = key;
    broadcast(dashMessage(on, shown), (c) => c.appId === DASHBOARD);
  });
  // A new document (first load or a reload) starts off; it hears only when the lab is on.
  onFrameReady((ctx) => {
    if (!labCopyCall.peek()) return;
    if (ctx.appId === AGENT || ctx.appId === TERMINAL) post(ctx, message(true));
    else if (ctx.appId === DASHBOARD) post(ctx, dashMessage(true, callsToggled.peek()));
  });
  // The chord or Escape pressed with the keyboard in the Dashboard's frame: the window's toggle follows.
  handleCentrally("calls.show", (ctx, msg) => {
    if (ctx.appId !== DASHBOARD || !labCopyCall.peek()) return;
    if (callsToggled.peek() !== msg.show) callsToggled.value = msg.show;
  });
  // A line the Agent shows, opened in the bar on the person's press there. Refused quietly: nothing runs either way.
  wireCallOpen();
  // "Type in Terminal" beside Copy, while a Terminal is on screen: the line typed at its prompt, never run (callTerminal.ts).
  wireCallTerminal();
  handleCentrally("calls.open", (ctx, msg) => { openCallLine(ctx, msg.line); });
  // A pasted line's tile on the Dashboard: where it is while marked, or that it went (pastedDash.ts). Runs nothing.
  wirePastedDash();
}
