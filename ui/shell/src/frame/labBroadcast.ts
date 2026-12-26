// Shared helper for forwarding a core lab signal (`labs.*`) to matching app frames on change and on frame ready.
import { effect, type ReadonlySignal } from "@preact/signals";
import { broadcast, onFrameReady, post, type FrameCtx } from "./bridge";

export interface LabBroadcastOpts {
  /** Extra cleanup/side effect run whenever the lab toggles (before broadcasting). */
  onToggle?: (on: boolean) => void;
  /** Extra per-frame hook run on every `onFrameReady` (before sending the lab command). */
  onReady?: (ctx: FrameCtx) => void;
}

/**
 * Keep frames matching `match` told whether `lab` is on via `{ type: "command", name: command, args: { on } }`:
 * nothing sent initially while off, broadcast on every change, and posted to a newly ready frame while on.
 */
export function wireLabBroadcast(
  lab: ReadonlySignal<boolean>,
  command: string,
  match: (appId: string) => boolean,
  opts: LabBroadcastOpts = {},
): void {
  const message = (on: boolean) => ({ type: "command", name: command, args: { on } });
  let last: boolean | undefined;
  effect(() => {
    const on = lab.value;
    // The first run only records an off lab: a frame already ready heard nothing yet, and off needs no word.
    if (last === undefined && !on) {
      last = on;
      return;
    }
    if (on === last) return;
    last = on;
    opts.onToggle?.(on);
    broadcast(message(on), (c) => match(c.appId));
  });
  // A new document (first load or a reload) starts off; it hears only while the lab is on.
  onFrameReady((ctx) => {
    opts.onReady?.(ctx);
    if (match(ctx.appId) && lab.peek()) post(ctx, message(true));
  });
}
