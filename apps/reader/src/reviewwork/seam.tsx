// See a review through (Labs: the Reader's `labsReviewWork`): the small part every Reader loads. The switch, and what App.tsx
// hands to the review panel and to the markers on the page. The rest (ReviewWork.tsx) is fetched only with the switch on and a
// review of the project in front open.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { lazyPanel } from "../lazyPanel";
import type { Note, ReviewView } from "../review";

/** The panel's own way to send a reply, with its receipts and its checks. */
export interface SayInComment {
  /** A reply can be sent to this comment now: none is half written, saved or waiting there. */
  can(noteId: string): boolean;
  /** False when it was not sent, for the same reasons, or because the panel or the comment is gone. */
  send(noteId: string, body: string): boolean;
}

export interface WorkApi {
  /** The comments whose task is done. */
  settled: ReadonlySet<string>;
  /** Under the panel's title: how much is settled. */
  head: ComponentChildren;
  /** In the panel's title row. */
  more: ComponentChildren;
  /** Under a comment: its task, or the way to make one. */
  note(note: Note, say: SayInComment): ComponentChildren;
}

const Work = lazyPanel(() => import("./ReviewWork").then((m) => m.ReviewWork));

const settingsNow = (): unknown => { try { return mini.settings; } catch { return undefined; } };
/** Anything but `true` is off. */
export const reviewWorkOn = (settings: unknown): boolean => !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsReviewWork === true;

/** `view`: the review in front, only while this person may read it and its project is in front. */
export function useReviewWork(view: ReviewView | undefined): { api: WorkApi | null; element: JSX.Element | null } {
  const [on, setOn] = useState(() => reviewWorkOn(settingsNow()));
  const [api, setApi] = useState<WorkApi | null>(null);
  useEffect(() => {
    let off: unknown;
    try { off = mini.on("settings", (v) => setOn(reviewWorkOn(v))); } catch { return undefined; }
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, []);
  if (!on || !view) return { api: null, element: null };
  const { account, workspace, project } = mini.context ?? {};
  // Another review, or another place, starts from nothing.
  return { api, element: <Work key={JSON.stringify([account, workspace, project, view.review.id])} view={view} onApi={setApi} /> };
}
