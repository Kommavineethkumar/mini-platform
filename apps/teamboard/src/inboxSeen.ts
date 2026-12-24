// A teammate's words that name this person are in their inbox too. Once such a comment was in sight in the opened task, the
// Portal is told, and their inbox lets go of it. In sight, not only drawn: the comments are at the foot of the sheet, and
// nobody may lose a note that they never saw. Nobody else hears of it. A question, a hand-over and a request stay in the
// inbox, because they wait for an answer (notifications_looked in crates/mini-portal).
import { mini } from "@mini/sdk";
import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { bare, type Comment } from "./core";
import type { BoardApi } from "./portal";
import { byOthers } from "./readMarks";

/** The comments that somebody else wrote and that name this person, by their place. A hand-over's words do too. */
export const namesMe = (comments: readonly Pick<Comment, "id" | "author" | "from" | "body">[], meId: string): number[] =>
  byOthers(comments, meId).filter((i) => comments[i]?.body.includes(`@{${bare(meId)}}`));

/** Half of it, or as much of a long one as fills a good part of a small sheet. */
const inSight = (e: IntersectionObserverEntry) => e.isIntersecting && (e.intersectionRatio >= 0.5 || e.intersectionRect.height >= 160);

/** `end` is anything inside the sheet that holds the comments. */
export function useInboxSeen({ on, api, taskId, comments, meId, end }: {
  on: boolean; api: Pick<BoardApi, "readComments">; taskId: string; comments: readonly Comment[] | null; meId: string; end: RefObject<HTMLElement>;
}): void {
  const last = useRef<{ task: string; at: number }>({ task: taskId, at: -1 });
  if (last.current.task !== taskId) last.current = { task: taskId, at: -1 };
  useEffect(() => {
    if (!on || !comments || !meId || typeof IntersectionObserver !== "function") return;
    const mine = namesMe(comments, meId).filter((i) => i > last.current.at);
    const rows = end.current?.closest(".mini-sheet")?.querySelectorAll(".cm-list > .cm");
    if (!mine.length || !rows) return;
    const places = new Map<Element, number>(mine.flatMap((i) => (rows[i] ? [[rows[i], i] as const] : [])));
    const io = new IntersectionObserver((entries) => {
      if (mini.visible === false) return;
      const at = Math.max(-1, ...entries.filter(inSight).map((e) => places.get(e.target) ?? -1)), id = comments[at]?.id;
      if (!id || at <= last.current.at) return;
      last.current.at = at;
      for (const [row, i] of places) if (i <= at) io.unobserve(row);
      // An older Portal does not know this: then it stays in the inbox until it is read there.
      api.readComments(taskId, id).catch(() => {});
    }, { threshold: [0, 0.25, 0.5, 0.75, 1] });
    for (const row of places.keys()) io.observe(row);
    return () => io.disconnect();
  }, [on, api, taskId, comments, meId]);
}
