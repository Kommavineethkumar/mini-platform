// The line being read goes along when the pages become the reading view or the other way round: by a press, or because the pane grew
// narrow or wide. The two views set the same words differently, so the place is carried by the paragraph: where a paragraph starts
// on its drawn page is found from its words, as an excerpt's place is (study/readingExcerpt.ts). Going there and back without
// scrolling ends at the very same spot. Without words to go by, the new view opens at the page, as it always did.
import { useEffect, useRef } from "preact/hooks";
import { locatePassage } from "./labs/passage";
import { pageItemsOf, type PdfDocument } from "./pdf";
import { reflowPageAt } from "./Reflow";
import type { ReaderSession } from "./session";
import { rangeBoxes } from "./study/readingExcerpt";
import { blockAtLine } from "./useJumpBack";
import type { PageScrollerHandle } from "./view/PageScroller";

interface Words { id: string; text: string }
/** Letters of a paragraph that are looked for: enough to tell it from the others, and it may go on over a line that is written another way. */
const PROBE = 60;
/** How far down its page each of these paragraphs starts, as a part of the page's height; one that is not found is left out. */
export async function startsOf(doc: PdfDocument, page: number, blocks: readonly Words[]): Promise<{ id: string; y: number }[]> {
  const p = await doc.getPage(page), content = await p.getTextContent(), items = pageItemsOf(content), view = p.getViewport({ scale: 1 });
  return blocks.flatMap(({ id, text }) => {
    const [first] = locatePassage(items, { text: text.slice(0, PROBE) }).text, box = first && rangeBoxes(content, view, [first])[0];
    return box ? [{ id, y: box.y }] : [];
  });
}
/** The paragraph a view whose top edge is at `y` shows first: the one the edge is in, or else the next one below it. */
export function firstAt(starts: readonly { id: string; y: number }[], y: number): string | undefined {
  const order = [...starts].sort((a, b) => a.y - b.y);
  return (order.filter((s) => s.y <= y + 0.01).at(-1) ?? order[0])?.id;
}

type View = "page" | "reflow";
interface Here { generation: number; view: View; page: number; y?: number; block?: string }
/** A view at rest this long has its place noted. */
const REST_MS = 120;

export interface CarryDeps {
  session: ReaderSession;
  view: View;
  /** The jump the app was last drawn with (`session.gotoSeq`). */
  seq: number;
  /** The view on screen has something to scroll. */
  shown: boolean;
  pages: { current: PageScrollerHandle | null };
  stage: { current: HTMLElement | null };
  /** The paragraph the reading view's next jump lands on. */
  block: { current: string | null };
}

export function useCarryView(d: CarryDeps): void {
  const deps = useRef(d); deps.current = d;
  const { session, view, shown, seq } = d, { generation, status } = session.state, ready = status === "ready";
  const last = useRef<Here | null>(null), before = useRef<View>(view), pair = useRef<{ page: number; y: number; block: string } | null>(null);
  useEffect(() => { last.current = null; pair.current = null; before.current = deps.current.view; }, [generation]);

  useEffect(() => {
    const el = d.stage.current;
    if (!ready || !el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const note = () => {
      const { view: now, shown: on, pages, stage } = deps.current, pane = stage.current;
      // Between the two views what is at the edge is not what was read.
      if (!on || !pane?.clientHeight || before.current !== now || session.state.generation !== generation) return;
      if (now === "page") { const at = pages.current?.where?.(); last.current = at ? { generation, view: now, page: at.page, y: at.y } : null; }
      else { const page = reflowPageAt(pane), block = blockAtLine(pane, page); last.current = { generation, view: now, page, ...(block ? { block } : {}) }; }
    };
    const scrolled = () => { clearTimeout(timer); timer = setTimeout(note, REST_MS); };
    el.addEventListener("scroll", scrolled, { passive: true });
    return () => { clearTimeout(timer); el.removeEventListener("scroll", scrolled); };
  }, [generation, ready]);

  useEffect(() => {
    // The switch itself goes to the page (App.tsx). The line comes after that jump: one placed with it would take its paragraph, or undo it.
    if (!ready || !shown || before.current === view || seq !== session.gotoSeq) return;
    before.current = view;
    const was = last.current, { doc } = session, el = deps.current.stage.current, model = session.state.model;
    last.current = null;
    // Turned pages measure their height another way: they open at the page.
    if (!was || !doc || !el || !model || was.generation !== generation || was.view === view || session.state.rotation) return;
    let live = true;
    const stop = () => { live = false; }, inputs = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const t of inputs) el.addEventListener(t, stop, { passive: true });
    void (async () => {
      const same = pair.current?.page === was.page ? pair.current : null;
      if (was.view === "page" && was.y !== undefined) {
        // A page seen from its top, and one that was gone to since.
        const back = same && Math.abs(same.y - was.y) < 0.01 ? same.block : undefined;
        const blocks = (model.pages[was.page - 1]?.blocks ?? []).map(({ id, text }) => ({ id, text }));
        const block = back ?? (was.y > 0.005 ? firstAt(await startsOf(doc, was.page, blocks), was.y) : undefined);
        if (!live || session.gotoSeq !== seq || !block) return;
        pair.current = { page: was.page, y: was.y, block };
        deps.current.block.current = block;
        session.goto(was.page);
      } else if (was.block) {
        const text = model.pages[was.page - 1]?.blocks.find((b) => b.id === was.block)?.text ?? "";
        const y = same?.block === was.block ? same.y : (await startsOf(doc, was.page, [{ id: was.block, text }]))[0]?.y;
        if (!live || session.gotoSeq !== seq || y === undefined) return;
        const top = same?.block === was.block ? y : Math.max(0, y - 0.01);
        pair.current = { page: was.page, y: top, block: was.block };
        deps.current.pages.current?.scrollToPage(was.page, { y: top });
      }
    })().catch(() => { /* the page it opened at will do */ });
    return () => { live = false; for (const t of inputs) el.removeEventListener(t, stop); };
  }, [view, shown, generation, ready, seq]);
}
