// Make an app from a sketch (Trail, Labs; core/arrivedSketch.ts): the sketches this device keeps, one per app made from one, and
// the one note an app gets while it lacks parts its sketch has. This file keeps and reads; the note is drawn with the others by
// ui/AroundThisApp.tsx, and the sketch on Start by ui/ArrivedSketch.tsx.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Part } from "../core/app/changes";
import { keepSketch, readSketches, sketchFor, sketchNote, storedSketches, type SketchBook, type SketchRecord } from "../core/arrivedSketch";
import type { HomeNote } from "../core/feedback";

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
  };
}

const NONE: readonly HomeNote[] = [];

/** The app's note from its sketch, as a list of none or one: only with the lab on, for the open app, once it is built. */
export function useSketchNotes(on: boolean, book: SketchBook, project: string | null | undefined, parts: readonly Part[] | null): readonly HomeNote[] {
  const r = on ? sketchFor(book, project) : null;
  return useMemo(() => { const n = sketchNote(r, parts); return n ? [n] : NONE; }, [r, parts]);
}
