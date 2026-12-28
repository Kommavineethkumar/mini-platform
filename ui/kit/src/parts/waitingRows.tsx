// WaitingRows: the shape of a list, of cards or of text while it is read, so nothing jumps when it comes. The apps stacked `Skeleton` by
// hand for it in about ninety places, many of them silent to a screen reader. One part, three shapes, and it says what is read.
//
//   shape   "rows" (a line, and a shorter one under it) · "cards" (blocks the height of a card) · "text" (a paragraph)
//   label   what is read, in words: "Reading your bills".
//   head    a line above the rows, for a list that has a heading or a bar over it.
// The grey itself fades in after a moment (motion.css `.mini-skel`), so a quick read shows no flash, and what comes in its place
// fades in (`Waiting`, arrive.tsx).
import { useEffect, useState } from "preact/hooks";
import { Waiting } from "../arrive";
import { Skeleton } from "../components";
import "./waitingRows.css";

export interface WaitingRowsProps {
  label: string;
  shape?: "rows" | "cards" | "text";
  rows?: number;
  /** The height of a card. Default 48. */
  height?: number;
  /** A round picture or an icon stands before each row. */
  lead?: boolean;
  head?: boolean;
  class?: string;
}

const LONG = [64, 48, 72, 56, 41, 68], SHORT = [38, 50, 31, 44, 36, 47], TEXT = [100, 94, 98, 61];

export function WaitingRows({ label, shape = "rows", rows = 4, height = 48, lead, head, class: extra }: WaitingRowsProps) {
  // Text that is already in a new live region is not spoken: it is put in after the first draw.
  const [said, setSaid] = useState("");
  useEffect(() => setSaid(label), [label]);
  return (
    <Waiting class={`mini-wait${extra ? ` ${extra}` : ""}`} data-shape={shape} role="status">
      <span class="sr-only">{said}</span>
      <div class="mini-wait-in" aria-hidden="true">
        {head && <Skeleton width="34%" height={22} radius={7} />}
        {Array.from({ length: rows }, (_, i) => shape === "cards" ? <Skeleton key={i} height={height} radius={10} />
          : shape === "text" ? <Skeleton key={i} width={`${TEXT[i % TEXT.length]}%`} height={11} />
          : <div key={i} class="mini-wait-row">{lead && <Skeleton width={24} height={24} radius={12} />}<span><Skeleton width={`${LONG[i % LONG.length]}%`} height={11} /><Skeleton width={`${SHORT[i % SHORT.length]}%`} height={9} /></span></div>)}
      </div>
    </Waiting>
  );
}
