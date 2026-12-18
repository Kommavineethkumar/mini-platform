// Make an app from a sketch (Trail, Labs; core/arrivedSketch.ts): the sketches this device keeps, one per app made from one, and
// the one note an app gets while it lacks parts its sketch has. This file keeps and reads; the note is drawn with the others by
// ui/AroundThisApp.tsx, and the sketch on Start by ui/ArrivedSketch.tsx.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Part } from "../core/app/changes";
import type { WorkMade, WorkMadeResult } from "@mini/sdk";
import { keepSketch, madeArgs, markTold, readSketches, sketchFor, sketchNote, storedSketches, type SketchBook, type SketchRecord } from "../core/arrivedSketch";
import type { HomeNote } from "../core/feedback";
import { markReviewTold } from "../core/reviewFollows";

export interface SketchStore { get(): Promise<unknown>; set(value: unknown): Promise<void> }

/** The book of sketches: read once the lab is on; `keep` records the sketch a new app was made from. */
export function useSketchBook(on: boolean, store: SketchStore | undefined) {
  const [book, setBook] = useState<SketchBook>([]);
  const bookRef = useRef(book);
  bookRef.current = book;
  useEffect(() => {
    if (!on || !store) return;
    let live = true;
    store.get().then((stored) => {
      // A sketch kept while the read was on its way stays.
      if (live) setBook((now) => readSketches(stored).filter((r) => !now.some((x) => x.project === r.project)).concat(now));
    }, () => {});
    return () => { live = false; };
  }, [on, store]);
  return {
    book,
    keep: (r: SketchRecord) => {
      const next = keepSketch(bookRef.current, r);
      if (next === bookRef.current) return;
      bookRef.current = next;
      setBook(next);
      void store?.set(storedSketches(next)).catch(() => {});
    },
    /** The review follows the sketch into the app: Creative was told this app was made from its reviewed sketch. */
    reviewTold: (project: string) => {
      const next = markReviewTold(bookRef.current, project);
      if (next === bookRef.current) return;
      bookRef.current = next;
      setBook(next);
      void store?.set(storedSketches(next)).catch(() => {});
    },
    /** The sketch knows its app: Canvas was told which app this sketch's frame became, so it is not told again. */
    told: (project: string) => {
      const next = markTold(bookRef.current, project);
      if (next === bookRef.current) return;
      bookRef.current = next;
      setBook(next);
      void store?.set(storedSketches(next)).catch(() => {});
    },
  };
}

const NONE: readonly HomeNote[] = [];

/** The app's note from its sketch, as a list of none or one: only with the lab on, for the open app, once it is built. */
export function useSketchNotes(on: boolean, book: SketchBook, project: string | null | undefined, parts: readonly Part[] | null): readonly HomeNote[] {
  const r = on ? sketchFor(book, project) : null;
  return useMemo(() => { const n = sketchNote(r, parts); return n ? [n] : NONE; }, [r, parts]);
}

// ------------------------------------------------------------------ the sketch knows its app

/** What telling Canvas needs of the feedback link: the `made` call (work.feedback 1.5), and closing the link after. */
export interface MadeSource { made?(m: WorkMade): Promise<WorkMadeResult>; rest(): void }

/**
 * Once the app made from a sketch is built and named, tell Canvas which frame became it (`made`), once: with the lab on, for the
 * open app, while nothing is being built. Canvas answering (kept, or refused: no such frame there any more, another board) marks
 * the sketch told, so it is never sent again; no answer (Canvas not open, or one that does not list `made`) is quiet, and is
 * tried again the next time the app is opened. One try per app per visit; nothing on screen either way.
 */
export function useTellMade(
  on: boolean, book: SketchBook, project: string | null | undefined, name: string, ready: boolean,
  source: (() => MadeSource | null) | undefined, told: (project: string) => void,
): void {
  const tried = useRef(new Set<string>());
  const toldRef = useRef(told);
  toldRef.current = told;
  const args = on && ready ? madeArgs(sketchFor(book, project), name) : null;
  const key = args ? JSON.stringify(args) : "";
  useEffect(() => {
    if (!args || !source || tried.current.has(args.project)) return;
    tried.current.add(args.project);
    let s: MadeSource | null = null;
    try { s = source(); } catch { s = null; }
    if (!s?.made) { s?.rest(); return; }
    const link = s;
    void link.made?.(args).then((out) => { if (out !== "absent") toldRef.current(args.project); }, () => {}).finally(() => { try { link.rest(); } catch { /* the bridge is gone */ } });
  }, [key, source]);
}
