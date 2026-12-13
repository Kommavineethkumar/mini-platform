import { useLayoutEffect, useMemo, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { CanvasRoom } from "./collab";
import { isThreadId, type ThreadId } from "./feedback";
import type { ShapeId } from "./model";
import type { FeedbackRoom } from "./panelHooks";

export interface ReviewQueueSource {
  board: CanvasRoom;
  current(): boolean;
  frameName(id: ShapeId): string | undefined;
}

const numbered = (row: { seq: number; pending?: true }) => !row.pending && Number.isSafeInteger(row.seq) && row.seq > 0;
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export function ReviewQueue({ source, comments, resolving }: {
  source: ReviewQueueSource; comments: FeedbackRoom; resolving(id: ThreadId): boolean;
}) {
  const { board } = source;
  const pair = useMemo(() => ({}), [board, comments]);
  const [opened, setOpened] = useState<object>();
  useLayoutEffect(() => {
    const close = () => setOpened(undefined);
    const status = () => { if (board.status !== "live" || comments.status !== "live") close(); };
    const offs = [board.subscribe("replaced", close), comments.subscribe("replaced", close),
      board.subscribe("status", status), comments.subscribe("status", status)];
    return () => { for (const off of offs) off(); };
  }, [board, comments]);
  if (!source.current()) return null;

  const expanded = opened === pair;
  const frames = new Map<ShapeId, { name: string; open: number }>();
  let pending = 0, unavailable = 0;
  if (expanded) for (const row of comments.entries()) {
    if (!isThreadId(row.id) || row.value.kind !== "thread") continue;
    if (!numbered(row) || resolving(row.id)) { pending++; continue; }
    if (row.value.resolved) continue;
    const id = row.value.frame, frame = board.get(id), name = source.frameName(id);
    if (!frame || !numbered(frame) || frame.value.kind !== "frame" || !name) { unavailable++; continue; }
    frames.set(id, { name, open: (frames.get(id)?.open ?? 0) + 1 });
  }
  return <section class="chat-note" aria-label="Review queue">
    <Button size="sm" kind="ghost" class="flush" aria-expanded={expanded}
      onClick={() => { if (source.current()) setOpened(expanded ? undefined : pair); }}>
      {expanded ? "Hide review queue" : "Review queue"}
    </Button>
    {expanded && <div>
      <p>Based on the board and comments currently visible in Mini.</p>
      {frames.size > 0 && <ul aria-label="Frames with open feedback">
        {[...frames].map(([id, { name, open }]) => <li key={id}>{name}: {count(open, "open thread")}</li>)}
      </ul>}
      {pending > 0 && <p>{count(pending, "thread")} awaiting confirmation.</p>}
      {unavailable > 0 && <p>{count(unavailable, "open thread")} on frames that aren’t available.</p>}
      {!frames.size && !pending && !unavailable && <p>No confirmed open threads in this view.</p>}
    </div>}
  </section>;
}
