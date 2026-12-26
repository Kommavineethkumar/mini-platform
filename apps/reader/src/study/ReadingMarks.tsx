// Excerpts (Labs, `labsStudy`) in the reading view: the words washed in the card's colour, and a dot before their paragraph that
// opens the card, as on the drawn page. The reading view has no boxes, so a passage is found by its words. One over several
// paragraphs is washed in each and has its dot at the first; one that isn't on its page exactly once has only a dot, at the top.
import { useMemo } from "preact/hooks";
import type { Block, ReadingModel, Span } from "../reading/model";
import { PassageSpans, passagesIn, type Passage } from "../reviewMarks/NoteSpans";
import type { ScrollerStudy, StudyMark } from "../view/PageScroller";
import type { Excerpt } from "./model";

/** An excerpt's words in one block. `starts`: its dot stands here. */
export interface ReadingSpot { id: string; quote: string; hue: StudyMark["hue"]; focused: boolean; label: string; starts: boolean }
interface PageSpots { top: readonly ReadingSpot[]; blocks: ReadonlyMap<string, readonly ReadingSpot[]> }
export interface StudyReading { page(n: number): PageSpots | undefined; onPick(id: string): void }

/** The part of `quote` in each block of a page, letters alone counting; empty when it is not on the page exactly once. */
export function partsOf(blocks: readonly Block[], quote: string): { id: string; text: string }[] {
  const q = quote.replace(/\s+/g, "").toLowerCase();
  let page = "";
  const from: { block: Block; at: number }[] = [];
  for (const block of blocks) for (let i = 0; i < block.text.length; i++) {
    const c = block.text[i] as string, low = c.toLowerCase();
    if (/\s/.test(c)) continue;
    // One place for each letter, so what is found in `page` is found in the blocks.
    page += low.length === 1 ? low : c;
    from.push({ block, at: i });
  }
  const at = q ? page.indexOf(q) : -1;
  if (at < 0 || page.indexOf(q, at + 1) >= 0) return [];
  const out = new Map<Block, [number, number]>();
  for (const { block, at: i } of from.slice(at, at + q.length)) { const r = out.get(block); if (r) r[1] = i + 1; else out.set(block, [i, i + 1]); }
  return [...out].map(([block, [a, b]]) => ({ id: block.id, text: block.text.slice(a, b) }));
}

/** Each page's excerpts, by block. A page where none changed keeps its object, so it is not drawn again. */
export function spotsByPage(marks: readonly StudyMark[], excerpts: readonly Excerpt[], model: ReadingModel, was?: ReadonlyMap<number, PageSpots>): Map<number, PageSpots> {
  const quotes = new Map(excerpts.map((e) => [e.id, e.quote]));
  const pages = new Map<number, { top: ReadingSpot[]; blocks: Map<string, ReadingSpot[]> }>();
  for (const { id, page, hue, focused, label } of marks) {
    const held = pages.get(page) ?? { top: [], blocks: new Map<string, ReadingSpot[]>() }, spot = { id, hue, focused, label };
    pages.set(page, held);
    const parts = partsOf(model.pages[page - 1]?.blocks ?? [], quotes.get(id) ?? "");
    if (!parts.length) held.top.push({ ...spot, quote: "", starts: true });
    parts.forEach((p, i) => { held.blocks.set(p.id, [...held.blocks.get(p.id) ?? [], { ...spot, quote: p.text, starts: i === 0 }]); });
  }
  const word = (p: PageSpots) => JSON.stringify([p.top, [...p.blocks]]);
  return new Map([...pages].map(([n, p]) => { const old = was?.get(n); return [n, old && word(old) === word(p) ? old : p]; }));
}

/** `model`: the reading view's, or null while the pages are shown. */
export function useStudyReading(study: ScrollerStudy | null, excerpts: readonly Excerpt[], model: ReadingModel | null): StudyReading | null {
  const held = useMemo(() => ({ pages: new Map<number, PageSpots>(), pick: (_: string) => {} }), []);
  if (study) held.pick = study.onPick;
  return useMemo(() => {
    if (!model || !study) return null;
    const pages = held.pages = spotsByPage(study.marks, excerpts, model, held.pages);
    return { page: (n) => pages.get(n), onPick: (id) => held.pick(id) };
  }, [study, model]);
}

export const StudySpots = ({ spots, onPick }: { spots: readonly ReadingSpot[]; onPick(id: string): void }) => {
  const dots = spots.filter((s) => s.starts);
  return dots.length ? (
    <div class="note-side">
      {dots.map((s) => (
        <button key={s.id} type="button" class="study-spot" data-hue={s.hue} data-focused={s.focused ? "" : undefined} aria-label={s.label} title={s.label}
          onClick={(e) => { e.stopPropagation(); onPick(s.id); }} />
      ))}
    </div>
  ) : null;
};

const studyWords = ({ of }: Passage<ReadingSpot>, words: string) => <span class="study-words" data-hue={of.hue} data-focused={of.focused ? "" : undefined}>{words}</span>;
export const StudySpans = ({ spans, ranges }: { spans: readonly Span[]; ranges: readonly Passage<ReadingSpot>[] }) => <PassageSpans spans={spans} ranges={ranges} draw={studyWords} />;
/** Where the excerpts are in this run. Words that two of them hold show the one whose card is open, or else the shorter, so one kept
 *  inside another is still told apart. */
export function studyRanges(spans: readonly Span[], spots: readonly ReadingSpot[]): Passage<ReadingSpot>[] {
  const all = spots.flatMap((s) => passagesIn(spans, [s])), size = (p: Passage<ReadingSpot>) => (p.of.focused ? 0 : p.end - p.start);
  const cuts = [...new Set(all.flatMap((p) => [p.start, p.end]))].sort((a, b) => a - b), out: Passage<ReadingSpot>[] = [];
  cuts.forEach((start, i) => {
    const end = cuts[i + 1] ?? start, of = all.filter((p) => p.start <= start && p.end >= end).sort((a, b) => size(a) - size(b))[0]?.of, last = out.at(-1);
    if (!of || end === start) return;
    if (last?.of === of && last.end === start) last.end = end; else out.push({ start, end, of });
  });
  return out;
}
