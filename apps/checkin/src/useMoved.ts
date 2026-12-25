// Reads what moved between people since the person's last check-in, when they press "Draft from my tasks" in a shared project.
// The Board once, then the comments of a few of its tasks. Read only: nothing is written anywhere until lines are put in.
import { useEffect, useRef, useState } from "preact/hooks";
import type { HandoverComment } from "@mini/briefs/handover";
import { bare, type Context, type Update } from "./core";
import { lastOwn } from "./leftOff";
import { commentsWanted, movedLines, movedSince, type MovedLine, type MovedTask } from "./moved";
import type { Client } from "./service";
import { readPeople } from "./whosin";

/** Reads at the same time. */
const AT_ONCE = 4;
export interface Offer {
  lines: MovedLine[];
  /** The person's last check-in, or null when they have none here. */
  last: number | null;
  /** Some comments could not be read, so a line may be missing. */
  missed: boolean;
}

function commentsOf(answer: unknown): HandoverComment[] {
  const list = (answer as { comments?: unknown } | null | undefined)?.comments;
  if (!Array.isArray(list)) throw new Error("Portal returned an incomplete list of comments.");
  return (list as (Partial<HandoverComment> | null)[]).flatMap((c): HandoverComment[] => typeof c?.id !== "string" || typeof c.author?.id !== "string" || typeof c.body !== "string" ? []
    : [{ id: c.id, author: { id: c.author.id, name: String(c.author.name ?? "") }, from: c.from ?? null, body: c.body, createdAt: Number(c.createdAt) || 0 }]);
}

export async function readMoved(client: Client, ctx: Context, me: string, last: number | null, live: () => boolean, now = Date.now()): Promise<Offer | null> {
  const answer = await client.request<{ board?: { columns?: { id?: unknown; name?: unknown }[] }; tasks?: MovedTask[] }>("GET", `projects/${encodeURIComponent(bare(ctx.project))}/board`);
  if (!Array.isArray(answer?.board?.columns) || !Array.isArray(answer.tasks)) throw new Error("Portal returned an incomplete task board.");
  const tasks = answer.tasks.filter(t => t && typeof t.id === "string" && typeof t.title === "string" && typeof (t.columnId ?? t.column) === "string");
  const doneColumn = String(answer.board.columns.at(-1)?.id ?? "done"), since = movedSince(last, now);
  const queue = commentsWanted(tasks, me, since, doneColumn), comments = new Map<string, HandoverComment[]>();
  const places = new Map(answer.board.columns.map(c => [String(c?.id), String(c?.name ?? c?.id)]));
  let missed = false;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let t = queue.shift(); t && live(); t = queue.shift()) {
      try { comments.set(t.id, commentsOf(await client.request("GET", `tasks/${encodeURIComponent(t.id)}/comments`))); }
      catch { missed = true; }
    }
  }));
  return live() ? { lines: movedLines({ tasks, doneColumn, people: readPeople(answer), me, since, comments, now, places }), last, missed } : null;
}

export interface Moved { offer: Offer | null; failed: boolean; look(): void; close(): void }

/** `me`: the signed-in person's id; null while it is not known, and then nothing is offered. `feed`: null until the check-ins are read. */
export function useMoved({ on, ctx, client, feed, me }: { on: boolean; ctx: Context; client: Client; feed: Update[] | null; me: string | null }): Moved {
  const [state, setState] = useState<{ ctx: Context; offer: Offer | null } | null>(null);
  const turn = useRef(0);
  const close = () => { turn.current++; setState(null); };
  const last = on && feed && me ? lastOwn(feed, me) : null;
  // A check-in that was posted has told it: the offer goes with it, and so does an answer that is still on its way.
  useEffect(() => close, [ctx, last?.id]);
  const look = () => {
    if (!on || !feed || !me) return;
    const seq = ++turn.current, live = () => turn.current === seq;
    readMoved(client, ctx, me, last?.createdAt ?? null, live).then(
      offer => { if (live() && offer) setState({ ctx, offer }); },
      () => { if (live()) setState({ ctx, offer: null }); });
  };
  const mine = on && state?.ctx === ctx ? state : null;
  return { offer: mine?.offer ?? null, failed: !!mine && !mine.offer, look, close };
}
