// Frame hop (Labs, framehop.ts): after a nudge leaves the selection over another frame, a quiet note says where Enter
// would put it, and the frame it would go into is outlined. Escape, a press or another key that is not a nudge sets it
// aside; the shapes stay exactly where they are either way.
import { useLeaving } from "@mini/kit";
import type { JSX } from "preact";

export function HopNote(p: {
  /** "in": into the named frame; "out": out of it, onto the board or the frame around it. */
  way: "in" | "out";
  /** The frame's name: the one it would go into, or the one it would leave. */
  frame: string;
  /** How many shapes would move. */
  count: number;
  /** The outlined frame, in screen pixels over the board, when it is in view. */
  ring: { x: number; y: number; w: number; h: number } | null;
}): JSX.Element {
  const leaves = useLeaving<HTMLDivElement>();
  const what = p.count === 1 ? "it" : `these ${p.count}`;
  return (
    <>
      {p.ring && <div class="hop-ring" aria-hidden="true" data-way={p.way} style={{ left: `${p.ring.x}px`, top: `${p.ring.y}px`, width: `${p.ring.w}px`, height: `${p.ring.h}px` }} />}
      <div ref={leaves} class="hop-note" role="status">
        {p.way === "in" ? `Over ${p.frame}. Press Enter to put ${what} in.` : `Off ${p.frame}. Press Enter to take ${what} out.`}
        <span class="hop-keys"> Esc leaves {p.count === 1 ? "it" : "them"} as is.</span>
      </div>
    </>
  );
}
