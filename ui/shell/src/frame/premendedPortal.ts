// Pre-mended in the Portal app (Labs: `labs.premended`, design hub settings.html#premended; STA-05 portal unreachable, STA-14
// load failed with retry, STA-18 rate limited; LABS-BUILT.md "Pre-mended"). The switch is a core setting the Portal app
// cannot read, so the shell tells every Portal frame whether it is on: a `labs.premended {on}` command when the lab changes,
// and to a new Portal document once it is ready while the lab is on (the same path as Copy as call's word to the Agent,
// callAgent.ts). The Portal then draws its failed reads as the three-part card. It only changes words and when a read is
// asked again; nothing the Agent or the Portal may do changes.
// The Browser hears the same word (STA-02 page failed to open, STA-03 page crashed twice; apps/browser/src/premended.ts): a
// page that did not open is then drawn as the three-part card, with the buttons it already had, each only on a press.
// Editor hears it too (STA-17 storage full or write failed; apps/editor/src/premended.ts): a save that failed is then the
// three-part card, whose one button (Try again or Save a copy) runs only on a press.
// Notes hears it too (STA-17 for a note's save; apps/notes/src/premended.ts): a save of a note on this device that failed is
// then the three-part card, whose one button (Try again or Copy the text) runs only on a press.
// Files hears it too (STA-17 for an edited file's save; apps/files/src/premended.ts): a save that failed is then the
// three-part card, whose one button (Try again, Compare with disk, Save a copy or Copy your edits) runs only on a press.
import { effect } from "@preact/signals";
import { labPremended } from "../state/labSignals";
import { broadcast, onFrameReady, post } from "./bridge";

/** The Portal app (its manifest id). */
export const PORTAL_APP = "dev.mini.portal";
/** The Browser app (its manifest id). */
export const BROWSER_APP = "dev.mini.browser";
/** The Editor app (its manifest id). */
export const EDITOR_APP = "dev.mini.editor";
/** The Notes app (its manifest id). */
export const NOTES_APP = "dev.mini.notes";
/** The Files app (its manifest id). */
export const FILES_APP = "dev.mini.files";
/** The apps told whether the lab is on. */
const TOLD: ReadonlySet<string> = new Set([PORTAL_APP, BROWSER_APP, EDITOR_APP, NOTES_APP, FILES_APP]);

/** The command the Portal, the Browser and Editor listen for (each app's src/premended.ts). */
export const PREMENDED_COMMAND = "labs.premended";

const message = (on: boolean) => ({ type: "command", name: PREMENDED_COMMAND, args: { on } });

let wired = false;
/** Keep the Portal's, the Browser's and Editor's frames told whether Pre-mended is on. Idempotent. */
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
    broadcast(message(on), (c) => TOLD.has(c.appId));
  });
  // A new Portal, Browser or Editor document (first load or a reload) starts off; it hears only when the lab is on.
  onFrameReady((ctx) => { if (TOLD.has(ctx.appId) && labPremended.peek()) post(ctx, message(true)); });
}
