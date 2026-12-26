import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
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

export function ReviewQueue({ source, comments, resolving, replyNeedsAttention, onShow }: {
  source: ReviewQueueSource;
  comments: FeedbackRoom;
  resolving(id: ThreadId): boolean;
  replyNeedsAttention(): boolean;
  onShow(frame: ShapeId, source: EventTarget | null): void;
}) {
  const { board } = source;
  const pair = useMemo(() => ({}), [board, comments]);
  const [opened, setOpened] = useState<object>();
  const openNow = useRef<object>();
  const section = useRef<HTMLElement>(null);
  const setOpen = (value: object | undefined) => { openNow.current = value; setOpened(value); };
  useLayoutEffect(() => {
    const close = () => setOpen(undefined);
    const status = () => { if (board.status !== "live" || comments.status !== "live") close(); };
    const offs = [board.subscribe("replaced", close), comments.subscribe("replaced", close),
      board.subscribe("status", status), comments.subscribe("status", status)];
    return () => { openNow.current = undefined; for (const off of offs) off(); };
  }, [board, comments]);
  const current = source.current();

  const expanded = opened === pair;
  const openFrame = (id: ShapeId, trigger: EventTarget | null) => {
    if (openNow.current !== pair || !source.current() || replyNeedsAttention()) return;
    const frame = board.get(id);
    if (!frame || !numbered(frame) || frame.value.kind !== "frame" || !source.frameName(id)) return;
    if (!comments.entries().some(row => isThreadId(row.id) && numbered(row) && !resolving(row.id) &&
      row.value.kind === "thread" && !row.value.resolved && row.value.frame === id)) return;
    setOpen(undefined);
    onShow(id, trigger);
  };
  const blocked = replyNeedsAttention();
  const frames = new Map<ShapeId, { name: string; open: number }>();
  let pending = 0, unavailable = 0;
  if (current && expanded) for (const row of comments.entries()) {
    if (!isThreadId(row.id) || row.value.kind !== "thread") continue;
    if (!numbered(row) || resolving(row.id)) { pending++; continue; }
    if (row.value.resolved) continue;
    const id = row.value.frame, frame = board.get(id), name = source.frameName(id);
    if (!frame || !numbered(frame) || frame.value.kind !== "frame" || !name) { unavailable++; continue; }
    frames.set(id, { name, open: (frames.get(id)?.open ?? 0) + 1 });
  }
  // A peer can resolve the last thread or remove its frame while the row has keyboard focus.
  const active = section.current?.ownerDocument.activeElement;
  const activeRow = current && expanded && active && section.current?.contains(active)
    ? active.closest<HTMLElement>("li[data-review-frame]") : null;
  const frameKey = activeRow?.dataset.reviewFrame;
  const retired = frameKey && ![...frames.keys()].some(id => id === frameKey) ? active : null;
  useLayoutEffect(() => {
    if (!retired || openNow.current !== pair || !source.current()) return;
    const target = section.current?.querySelector<HTMLButtonElement>("button.review-queue-toggle");
    const doc = target?.ownerDocument;
    if (doc && (doc.activeElement === doc.body || doc.activeElement === retired)) target.focus({ preventScroll: true });
  });
  if (!current) return null;
  return <section ref={section} class="chat-note fb-queue" aria-label="Review queue">
    <Button size="sm" kind="ghost" class="flush review-queue-toggle" expanded={expanded}
      onClick={() => { if (source.current()) setOpen(openNow.current === pair ? undefined : pair); }}>
      {expanded ? "Hide review queue" : "Review queue"}
    </Button>
    {expanded && <div>
      <p>Based on the board and comments currently visible in Mini.</p>
      {frames.size > 0 && blocked && <p role="status">Close the reply editor before switching frames from the review queue.</p>}
      {frames.size > 0 && <ul aria-label="Frames with open feedback">
        {[...frames].map(([id, { name, open }]) => <li key={id} data-review-frame={id}>
          <Button size="sm" kind="ghost" class="flush" disabled={blocked} label={`Open comments on ${name}, ${count(open, "open thread")}`}
            onClick={e => openFrame(id, e.currentTarget)}>{name}: {count(open, "open thread")}</Button>
        </li>)}
      </ul>}
      {pending > 0 && <p>{count(pending, "thread")} awaiting confirmation.</p>}
      {unavailable > 0 && <p>{count(unavailable, "open thread")} on frames that aren’t available.</p>}
      {!frames.size && !pending && !unavailable && <p>No confirmed open threads in this view.</p>}
    </div>}
  </section>;
}
