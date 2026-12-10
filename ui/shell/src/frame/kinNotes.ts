// Kin in Notes (Labs: `labs.kin`, design hub sidebar.html#kin, "Kin crosses apps"; ROOMS-SPEC 3.8 `opened`). The switch is a
// core setting Notes cannot read, so the shell tells every Notes frame whether it is on: a `labs.kin {on}` command when the
// lab changes, and to a new Notes document once it is ready while the lab is on (the same path as Pre-mended's word,
// premendedPortal.ts). With it on, a web link followed in a pinned note's preview opens in the Browser through `open.url`
// with the note's row as `kinFrom` (apps/notes/src/kinLinks.ts), so the tab reads "Opened from" the note. Off, a link opens
// as it always did. It only shows: nothing the Agent or Notes may do changes, and a link opens only on the person's press.
import { effect } from "@preact/signals";
import { labKin } from "../state/labSignals";
import { broadcast, onFrameReady, post } from "./bridge";

/** The Notes app (its manifest id). */
export const NOTES_APP = "dev.mini.notes";

/** The command Notes listens for (apps/notes/src/kinLinks.ts `KIN_COMMAND`). */
export const KIN_COMMAND = "labs.kin";

const message = (on: boolean) => ({ type: "command", name: KIN_COMMAND, args: { on } });

let wired = false;
/** Keep Notes frames told whether Kin is on. Idempotent. */
export function wireKinNotes(): void {
  if (wired) return;
  wired = true;
  let last: boolean | undefined;
  effect(() => {
    const on = labKin.value;
    // The first run only records the state: a frame already ready heard nothing yet, and an off lab needs no word.
    if (last === undefined && !on) { last = on; return; }
    if (on === last) return;
    last = on;
    broadcast(message(on), (c) => c.appId === NOTES_APP);
  });
  // A new Notes document (first load or a reload) starts off; it hears only while the lab is on.
  onFrameReady((ctx) => { if (ctx.appId === NOTES_APP && labKin.peek()) post(ctx, message(true)); });
}
