// The sketch knows its app (Trail, Labs; sketchMade.ts): a frame a Builder app was made from says so, quietly, just below its
// bottom-left corner: Builder's icon and "Made in Builder · Tally", in the muted meta type of the "Changed in Builder" mark
// (ChangedMark.tsx) and the kit's Trail chips. It is a real button, named for what it does ("Made in Builder · Tally, open it in
// Builder"), and opens the app in Builder through its way back (`{ project }`), checked again by Builder.
//
// The marks are placed by the board's draw loop beside the comment markers (useDrawLoop.ts `placePins`, the bottom-left corner),
// so they follow a pan, a zoom or a drag as it happens. A mark that arrives while the board is on screen fades in once, as the
// comment markers drop in; with reduced motion (the Settings choice, else the system's), or in a hidden frame, it simply
// appears. Marks that were there when the board opened do not move. With the lab off there are none.
//
// The mark is the board's (the frame's `madeIn`, madeIn.ts), so everyone on the board sees it. Where this device keeps the frame as
// the app's sketch (Trail's book knows its project) it is the button; anywhere else it is the same pill as plain words, with no
// pointer, hover or press, since only the device Builder told knows the way to the app.
//
// The board remembers the sketch (sketchKept.ts, KeptLine.tsx): a frame that keeps its parts as drawn, and no longer shows exactly
// them, has one quiet line beside the mark, "Keeps 4 of 6 sketched parts", which opens the sketch and the app part for part.
// Pick the talk up again (talkAgain.ts): the frames talked over in Creative on this device are read with the book, so that list
// can open the same talk, and ask Creative how it is going when the list opens (talkGoing.ts). The talk travels with the board:
// a frame that carries a talk's key on the board has that talk on every device, ahead of this device's record (`talkHere`).
// Where this frame went (frameWhere.ts, FrameWhereMark.tsx): the frames sent for review from this device are read with the book too.
// Once this device knows the frame went somewhere besides the app (a review or a talk), the mark opens one panel listing every
// place in order (the app, the review, the talk, the saved sketch); otherwise it is exactly as above. The kept line stays.
// Live in the review too: the review's sketch key goes with the mark from that record (never shown), so the mark can ask Creative
// how many people are in that review now (FrameWhereMark.tsx). The review travels with the board: a frame that carries a sketch's
// key on the board has that review on every device, ahead of this device's record (`reviewHere`), so another device lists the
// review, opens it and asks its live count too.
// Every step has its moment (sketchSent.ts): the frames this device sent to Builder as a sketch are read with the book too, so the
// story can say when the sketch left for Builder (the send before the app was made, `sentBefore`).
import type { RefObject } from "preact";
import type { MutableRef } from "preact/hooks";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { frameHidden, Icon, motionLevel, TRAIL_APP_ICON } from "@mini/kit";
import type { Kv, WorkTalk } from "@mini/sdk";
import type { Doc } from "./model";
import { KeptLine } from "./KeptLine";
import { madeMarks, onMade, type MadeMark } from "./sketchMade";
import { keptCompare, type KeptCompare } from "./sketchKept";
import { readBook, TRAIL_BOOK_KEY } from "./trail";
import { frameTalkKey, onTalked, readTalksIn, talkFor, talkHere, type TalkHere, type TalkRecord } from "./talkAgain";
import { FrameWhereMark } from "./FrameWhereMark";
import { madeWords, whereOpens, type WhereAct } from "./frameWhere";
import { frameReviewKey, onSketchReviewKept, readSketchReviewsIn, reviewHere, sketchReviewEntry, type ReviewHere, type SketchReview } from "./sketchReview";
import { onSketchSentKept, readSketchSentIn, sentBefore, sketchSentEntry, type SketchSent } from "./sketchSent";
import "./madeMark.css";

export { madeWords };
/** What the mark's button is called: its words, then what pressing it does. */
export const madeLabel = (app: string): string => `${madeWords(app)}, open it in Builder`;

/** A mark as shown: with the kept sketch against the frame now, when there is something to say (sketchKept.ts). */
export type ShownMark = MadeMark & {
  kept?: KeptCompare; talked?: TalkHere; review?: Partial<ReviewHere>;
  /**
   * The story so far: when this device sent the frame's talk and review, only for the keys the frame carries now; and when it sent
   * the frame to Builder as a sketch, the send before the app was made.
   */
  talkAt?: number; reviewAt?: number; sentAt?: number;
};

/**
 * The frames on `board` that apps were made from, read from Trail's book on this device: when the lab is on, when the board
 * changes, and again whenever a frame is kept here (`onMade`). `doc` is the board's shapes now, so a mark goes with its frame.
 */
export function useMadeMarks(on: boolean, kv: Kv | undefined, board: string | null, doc: Doc): ShownMark[] | null {
  // Null until the book was read for this board, so marks already there when the board opens do not arrive.
  const [book, setBook] = useState<ReturnType<typeof readBook> | null>(null);
  useEffect(() => {
    setBook(null);
    if (!on) return;
    // Without the device's book (no host kv, or no board yet) the marks still show, as words: the frames say so themselves.
    if (!kv || !board) { setBook([]); return; }
    let live = true;
    const read = () => { kv.get(TRAIL_BOOK_KEY).then((stored) => { if (live) setBook(readBook(stored)); }, () => {}); };
    read();
    const off = onMade(read);
    return () => { live = false; off(); };
  }, [on, kv, board]);
  const [talks, setTalks] = useState<TalkRecord[]>([]);
  useEffect(() => {
    setTalks([]);
    if (!on || !kv || !board) return;
    let live = true;
    const read = () => { void readTalksIn(kv).then((t) => { if (live) setTalks(t); }); };
    read();
    const off = onTalked(read);
    return () => { live = false; off(); };
  }, [on, kv, board]);
  const [reviews, setReviews] = useState<SketchReview[]>([]);
  useEffect(() => {
    setReviews([]);
    if (!on || !kv || !board) return;
    let live = true;
    const read = () => { void readSketchReviewsIn(kv).then((r) => { if (live) setReviews(r); }); };
    read();
    const off = onSketchReviewKept(read);
    return () => { live = false; off(); };
  }, [on, kv, board]);
  const [sends, setSends] = useState<SketchSent[]>([]);
  useEffect(() => {
    setSends([]);
    if (!on || !kv || !board) return;
    let live = true;
    const read = () => { void readSketchSentIn(kv).then((r) => { if (live) setSends(r); }); };
    read();
    const off = onSketchSentKept(read);
    return () => { live = false; off(); };
  }, [on, kv, board]);
  return useMemo(() => {
    if (!on) return [];
    if (!book) return null;
    return madeMarks(book, board, doc).map((m) => {
      const mineTalk = talkFor(talks, board, m.frame), mineReview = sketchReviewEntry(reviews, board, m.frame);
      const kept = keptCompare(doc, m.frame), talked = talkHere(mineTalk, frameTalkKey(doc.get(m.frame)));
      const review = reviewHere(mineReview, frameReviewKey(doc.get(m.frame)));
      // The story so far: a time only where this device's record is of the very talk or review the frame carries now.
      const talkAt = talked && mineTalk?.key === talked.key ? mineTalk.at : undefined;
      const reviewAt = review && mineReview?.sketchKey === review.key ? mineReview.at : undefined;
      const sentAt = sentBefore(sketchSentEntry(sends, board, m.frame), m.at);
      return {
        ...m, ...(kept ? { kept } : {}), ...(talked ? { talked } : {}), ...(review ? { review } : {}),
        ...(talkAt !== undefined ? { talkAt } : {}), ...(reviewAt !== undefined ? { reviewAt } : {}), ...(sentAt !== undefined ? { sentAt } : {}),
      };
    });
  }, [on, book, board, doc, talks, reviews, sends]);
}

export interface MadeMarksProps {
  /** Null while the book is still being read. */
  marks: readonly ShownMark[] | null;
  /** The layer the draw loop places (useDrawLoop.ts `placePins`). */
  layer: RefObject<HTMLDivElement>;
  /** Place the marks now: after they change, before the frame paints. */
  place: () => void;
  open: (project: string) => void;
  /** Talk over the differences (talkOver.ts): start a review session about this frame, its differences as the first cards. */
  talk?: (frame: string) => void;
  /** How the talk is going (talkGoing.ts): ask Creative by the talk's key; left out with the lab off or no link. */
  askTalk?: (key: string) => Promise<WorkTalk>;
  /** Live across apps (talkGoing.ts `useTalkLive`): ask Creative how many are in the talk now; left out with the lab off or no link. */
  askLive?: (key: string) => Promise<number | null>;
  /** Live in the review too (talkGoing.ts `useReviewLive`): ask Creative how many are in the review of the sketch now, by its key. */
  askReviewLive?: (sketch: string) => Promise<number | null>;
  /** Where this frame went: open the review the frame's sketch had in Creative. */
  openReview?: (frame: string) => void;
  /** Where this frame went: open the frame's talk in Creative, adding nothing. */
  openTalk?: (frame: string) => void;
}

/** The layer of marks over the board. Nothing at all when no frame here was made into an app. */
export function MadeMarks({ marks: read, layer, place, open, talk, askTalk, askLive, askReviewLive, openReview, openTalk }: MadeMarksProps) {
  // Compare in Where this frame went opens the frame's kept list in its place (KeptLine.tsx `openRef`).
  const keptOpen = useRef(new Map<string, MutableRef<(() => void) | null>>());
  const keptRef = (frame: string) => {
    let r = keptOpen.current.get(frame);
    if (!r) { r = { current: null }; keptOpen.current.set(frame, r); }
    return r;
  };
  // The frames whose mark was drawn before: a mark is arriving only when its frame had none at the last draw, after the first read.
  const had = useRef<Set<string> | null>(null);
  const marks = read ?? [];
  const first = had.current === null;
  const arriving = new Set(first || motionLevel() !== "full" || frameHidden() ? [] : marks.filter((m) => !had.current?.has(m.frame)).map((m) => m.frame));
  if (read) had.current = new Set(marks.map((m) => m.frame));
  const shown = marks.map((m) => `${m.frame}:${m.project ?? ""}:${m.app}:${m.kept?.line ?? ""}`).join("|");
  // Placed again whenever which marks show changes.
  useLayoutEffect(() => { place(); }, [shown]);
  if (!marks.length) return <div ref={layer} class="fb-pins made-pins" hidden />;
  return (
    <div ref={layer} class="fb-pins made-pins">
      {marks.map((m) => {
        const project = m.project, talkKey = m.talked?.key;
        const arrive = {
          "data-arriving": arriving.has(m.frame) ? "" : undefined,
          onAnimationEnd: (e: AnimationEvent) => { if (e.target === e.currentTarget) (e.currentTarget as HTMLElement).removeAttribute("data-arriving"); },
        };
        const inside = <><Icon name={TRAIL_APP_ICON.builder} size={12} /><span>{madeWords(m.app)}</span></>;
        const act = (a: WhereAct) => {
          if (a === "open-app") { if (project) open(project); }
          else if (a === "open-review") openReview?.(m.frame);
          else if (a === "open-talk") openTalk?.(m.frame);
          else keptRef(m.frame).current?.();
        };
        // Where this frame went: only where the frame went somewhere besides the app, and only where it can be opened from here.
        const where = whereOpens({ review: openReview ? m.review : null, talked: !!(openTalk && m.talked) });
        return (
          <div key={m.frame} class="pin-at" data-frame={m.frame}>
            {where
              ? <FrameWhereMark where={{ app: m.app, project, review: openReview ? m.review : null, talked: !!(openTalk && m.talked), kept: m.kept?.line ?? null,
                madeAt: m.at, ...(m.reviewAt !== undefined ? { reviewAt: m.reviewAt } : {}), ...(m.talkAt !== undefined ? { talkAt: m.talkAt } : {}),
                ...(m.sentAt !== undefined ? { sentAt: m.sentAt } : {}) }}
                ask={askTalk && talkKey ? () => askTalk(talkKey) : undefined} onAct={act} arriving={arriving.has(m.frame)}
                live={askLive && talkKey ? { key: talkKey, ask: askLive } : undefined} reviewLive={askReviewLive} />
              : project
              ? <button type="button" class="made-mark" aria-label={madeLabel(m.app)} title="Open it in Builder" {...arrive} onClick={() => open(project)}>{inside}</button>
              // Made where this device was not told: the same pill, as words only.
              : <span class="made-mark made-mark-words" {...arrive}>{inside}</span>}
            {m.kept && <KeptLine kept={m.kept} talked={m.talked} onTalk={talk && (() => talk(m.frame))} ask={askTalk && talkKey ? () => askTalk(talkKey) : undefined} openRef={keptRef(m.frame)} />}
          </div>
        );
      })}
    </div>
  );
}
