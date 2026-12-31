// Under "Memory right now": what the memory did since this page started counting, and a way to count from now (core/since.ts).
import { LinkButton } from "@mini/kit";
import { useMemo, useState } from "preact/hooks";
import { readAt } from "../core/format";
import type { Point } from "../core/model";
import { type Start, sinceWords, startFrom } from "../core/since";
import type { MetricsGroup, MetricsSnapshot } from "../core/types";

export function Since({ snap, hist, nameOf }: { snap: MetricsSnapshot; hist: readonly Point[]; nameOf: (g: MetricsGroup) => string }) {
  const [start, setStart] = useState<Start | null>(null);
  const from = startFrom(start, hist);
  if (from !== start) setStart(from);
  // Set by the press alone: the change itself moves with every reading, and would be read out every two seconds.
  const [said, setSaid] = useState("");
  const names = useMemo(() => new Map(snap.groups.map((g) => [g.id, nameOf(g)])), [snap]);
  const change = sinceWords(from, snap, names), last = hist[hist.length - 1];
  return (
    <p class="muted sm-since">
      <span class="num">{change ?? (from?.asked ? `Counting since ${readAt(from.point.t, snap.t)}. Close something, then look here again.` : "Close a tab or an app, then look here again to see how much memory it gave back.")}</span>
      {/* It stays after a press, so focus does too. */}
      {last && <> <LinkButton onClick={() => { setStart({ point: last, asked: true }); setSaid("Counting from now."); }}>Count from now</LinkButton></>}
      <span class="sr-only" role="status">{said}</span>
    </p>
  );
}
