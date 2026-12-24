// "Copy to another workspace…" in Canvas (Labs, Canvas's `labsCarry`; state/boardCopy.ts). The shell tells Canvas's views only that there is
// somewhere to copy to, and opens its own sheet when one of them asks. Only a Canvas frame is heard, and asking copies nothing.
import { COPY_ASKED, COPY_LAB } from "@mini/types/boardCopy";
import { askWhereTo, canCopyAway } from "../state/boardCopy";
import { CANVAS_APP } from "../state/labs";
import { activeContext } from "../state/store";
import { tapFrameMessages } from "./bridge";
import { wireLabBroadcast } from "./labBroadcast";

let wired = false;
/** Idempotent. */
export function wireCopyFrames(): void {
  if (wired) return;
  wired = true;
  wireLabBroadcast(canCopyAway, COPY_LAB, (id) => id === CANVAS_APP);
  tapFrameMessages((ctx, msg) => {
    if (msg.type !== COPY_ASKED || ctx.appId !== CANVAS_APP) return;
    // A pane may show another workspace's Canvas (D103): the board is in the frame's own workspace.
    const from = ctx.context ?? activeContext.peek();
    if (from) askWhereTo(from, { title: msg.title, scope: msg.scope, count: msg.count, shapes: msg.shapes });
  });
}
