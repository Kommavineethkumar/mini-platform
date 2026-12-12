// Baton, the shell's side (labs.baton; design hub moonshots.html, the grounded set). The lab lives in Notes
// (apps/notes/src/baton.ts): while the person types in a note, an edit the Agent makes to it is held and rebased instead of
// landing under their cursor. The shell only tells Notes frames the switch, as the command `baton.state { on }`: when a
// Notes frame starts (only while the lab is on; frame/AppFrame.tsx) and to every Notes frame whenever the switch changes.
// Nothing is read from Notes and nothing leaves this device.
import { effect } from "@preact/signals";
import { broadcast, post, type FrameCtx } from "../frame/bridge";
import { labBaton } from "./labSignals";

export const NOTES_APP = "dev.mini.notes";
/** The command Notes follows (apps/notes/src/baton.ts `BATON_STATE`). */
export const BATON_STATE = "baton.state";

/** The message that carries the switch. */
export const batonMessage = (on: boolean) => ({ type: "command", name: BATON_STATE, args: { on } });

/** A Notes frame that just got its `init` hears the switch, only while the lab is on (off is what it starts with). */
export function postBatonTo(ctx: FrameCtx): void {
  if (ctx.appId === NOTES_APP && labBaton.peek()) post(ctx, batonMessage(true));
}

let stop: (() => void) | null = null;
/** Tell every Notes frame when the switch changes. Idempotent. */
export function wireBaton(): void {
  if (stop) return;
  let last: boolean | null = null;
  stop = effect(() => {
    const on = labBaton.value;
    // The first run only records the value: a frame that starts later hears it from `postBatonTo`.
    if (last === null) { last = on; if (on) broadcast(batonMessage(true), (c) => c.appId === NOTES_APP); return; }
    if (on === last) return;
    last = on;
    broadcast(batonMessage(on), (c) => c.appId === NOTES_APP);
  });
}

/** Test hook. */
export function __resetBatonForTests(): void {
  stop?.();
  stop = null;
}
