// Review notes on the page (Labs: the Reader's `labsReviewMarks`): the marks of the review that is open, the one being looked
// at, and going from a mark to its comment in the panel and back. Off, or with no review, nothing is worked out.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ActiveReview } from "../ReviewPanel";
import type { ReadingModel } from "../reading/model";
import { locate, type Note } from "../review";
import type { PageScrollerHandle } from "../view/PageScroller";
import { indexMarks, type MarkIndex, type NoteMark, withDone, withResolved } from "./marks";

/** The marks of one page of the reading view: those by a block of its text, and those for the page as a whole. */
export interface ReadingMarks { top: readonly NoteMark[]; blocks: ReadonlyMap<string, readonly NoteMark[]> }

export interface ReviewMarks {
  index: MarkIndex;
  current: string | null;
  /** The comment to bring into view in the panel, once. */
  reveal: { id: string } | null;
  revealed(): void;
  /** A mark was chosen on the page. */
  pick(mark: NoteMark): void;
  /** A comment was chosen in the panel, which has gone to its page: show which mark is its own. */
  show(note: Note): void;
  reading(page: number): ReadingMarks | undefined;
}

export function useReviewMarks(p: {
  on: boolean;
  active: ActiveReview | null;
  pages: number;
  /** The reading view's model, or null while the pages are shown. */
  model: ReadingModel | null;
  scroller: { current: PageScrollerHandle | null };
  view(): "page" | "reflow";
  openPanel(): void;
  /** The resolved comments (ids, joined by a space), and whether the panel shows them. */
  resolved: string;
  showResolved: boolean;
  /** Comments whose task is done (Labs; reviewwork/): their marker has a tick. */
  settled?: ReadonlySet<string> | undefined;
}): ReviewMarks | null {
  const { on, active, pages, model, resolved, showResolved } = p;
  const latest = useRef(p);
  latest.current = p;
  const view = active?.view, revision = active?.revision, texts = active?.pages, generation = active?.generation;
  const placed = useMemo(() => {
    const hash = view?.revisions.find((r) => r.revision === revision)?.sha256;
    return on && view && revision !== undefined && texts && hash ? indexMarks(view, revision, hash, texts, pages) : null;
  }, [on, view, revision, texts, pages]);
  const { settled } = p;
  const every = useMemo(() => placed && withDone(placed, settled), [placed, settled]);
  const index = useMemo(() => every && withResolved(every, new Set(resolved.split(" ").filter(Boolean)), showResolved), [every, resolved, showResolved]);
  const [chosen, setChosen] = useState<{ key: string; generation?: number; seek: boolean } | null>(null);
  const [reveal, setReveal] = useState<{ id: string } | null>(null);
  const current = index && chosen && chosen.generation === generation && index.all.some((m) => m.key === chosen.key) ? chosen.key : null;

  const pick = useCallback((mark: NoteMark) => {
    setChosen({ key: mark.key, generation: latest.current.active?.generation, seek: false });
    setReveal(mark.notes[0] ? { id: mark.notes[0].id } : null);
    latest.current.openPanel();
  }, []);
  const show = useCallback((note: Note) => {
    const mark = index?.of(note.id);
    setChosen(mark ? { key: mark.key, generation: latest.current.active?.generation, seek: true } : null);
  }, [index]);
  const revealed = useCallback(() => setReveal(null), []);

  // After the mark is drawn as the one looked at, and after the jump to its page: the page view then brings its line to the
  // middle. The reading view has gone to the passage's block already.
  useEffect(() => {
    if (!chosen?.seek || latest.current.view() !== "page") return;
    const mark = index?.all.find((m) => m.key === chosen.key);
    if (mark?.quote) latest.current.scroller.current?.showMark?.(mark.page, "note");
  }, [chosen]);

  const byPage = useMemo(() => {
    const out = new Map<number, ReadingMarks>();
    if (!index || !model) return out;
    for (const mark of index.all) {
      const held = out.get(mark.page) ?? { top: [], blocks: new Map<string, NoteMark[]>() };
      const at = mark.quote === null ? undefined : locate(model, { reviewId: "", revision: 1, page: mark.page, quote: mark.quote }).blockId;
      if (at === undefined) out.set(mark.page, { ...held, top: [...held.top, mark] });
      else out.set(mark.page, { ...held, blocks: new Map(held.blocks).set(at, [...held.blocks.get(at) ?? [], mark]) });
    }
    return out;
  }, [index, model]);

  return useMemo(() => index && { index, current, reveal, revealed, pick, show, reading: (n: number) => byPage.get(n) }, [index, current, reveal, revealed, pick, show, byPage]);
}
