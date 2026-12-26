// The review in front, as an item Mini's team features know (`mini.shared`): who else has it open, a discussion of the document
// as a whole, handing it to a teammate, and a link that opens it here.
//
// Its title is seen by everyone in the project in front, so it is named only while that project is the review's own: whoever is
// in it may read the review (the Portal's rule for both is the same). A PDF of the person's own is never named, nor is a review
// from another project, one opened from a whole workspace, or one the Portal has since refused. Every key that comes back is a
// teammate's word: only one that can be a review's id is looked up, and the Portal says whether this person may see it.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini, type MiniCollab, type SharedInfo } from "@mini/sdk";
import { mineId } from "@mini/sdk/linked";
import { parseReviewKey, reviewKey, type ReviewView } from "../review";
import { type ReviewPlace, scopeFits } from "./people";

type SharedApi = { show(item: { key: string; title: string } | null): void; onOpen(fn: (key: string) => unknown): () => void; discuss(): void; did?(words?: string): void; onInfo(cb: (info: SharedInfo) => void): () => void };
const api = (): SharedApi | undefined => (mini as { shared?: SharedApi }).shared; // an older Mini has none
const collab = (): MiniCollab | undefined => (mini as { collab?: MiniCollab }).collab;

/** For Mini's "What changed": this person did this to the review in front, by hand, and it is saved. Never what is in it. */
export const didReview = (words: string): void => { api()?.did?.(words); };

/** Whether the project in front is the review's own, as both the workspace and the rooms' scope name it. */
export function inFront(view: ReviewView): boolean {
  const { account, org, workspace, project } = mini.context ?? {};
  const r = view.review;
  if (!account || !org || !workspace || !project || r.orgId !== org || r.projectId !== project || `${account}/${r.workspaceId}` !== workspace) return false;
  const at: ReviewPlace = { account, org, workspace, project };
  try { return scopeFits(collab()?.scope(), at); } catch { return false; }
}

/** The discussion of the review in front, for the panel; undefined while Mini has none for it. */
export interface Discussion { comments: number; unread: number; open(): void }

export function useSharedReview(p: { /** The review whose place is checked, unless it is not to be named (presenting, refused). */ view: ReviewView | undefined; open(at: { reviewId: string; commentId?: string } | null): void; /** A link to a PDF of the person's own (linked.ts). */ mine?(id: string): void; /** Said once the review it is about is the one in front: a revision is shared before it opens. */ shared?: { current: { id: string; words: string } | undefined } }): Discussion | undefined {
  const [, moved] = useState(0);
  const [info, setInfo] = useState<SharedInfo>();
  const open = useRef(p.open);
  open.current = p.open;
  const mine = useRef(p.mine);
  mine.current = p.mine;
  const view = p.view && reviewKey(p.view.review.id) && inFront(p.view) ? p.view : undefined;
  const key = view?.review.id, title = view?.review.title;

  const named = !!p.view;
  useEffect(() => (named ? collab()?.onScope(() => moved((n) => n + 1)) : undefined), [named]);
  // Before the paint: the title of a review that is no longer in front is not left with the team for another moment.
  useLayoutEffect(() => {
    api()?.show(key && title ? { key, title } : null);
    const said = p.shared?.current;
    if (!key || !said) return;
    if (p.shared) p.shared.current = undefined;
    if (said.id === key) didReview(said.words);
  }, [key, title]);
  useEffect(() => () => { api()?.show(null); }, []);
  useEffect(() => {
    setInfo(undefined);
    return key ? api()?.onInfo(setInfo) : undefined;
  }, [key]);
  useEffect(() => api()?.onOpen((k) => { const id = mineId(k); if (id) mine.current?.(id); else open.current(parseReviewKey(k)); }), []);

  return key && info?.available ? { comments: info.comments, unread: info.unread, open: () => api()?.discuss() } : undefined;
}

/** "Discuss the whole document (2, 1 new)". */
export const discussWords = (d: Pick<Discussion, "comments" | "unread">): string =>
  `Discuss the whole document${d.comments ? ` (${d.comments}${d.unread ? `, ${d.unread} new` : ""})` : ""}`;
