// Team highlights (Labs, `labsTeamMarks`) in the reading view: a teammate's passage washed in their colour with a dashed line
// under it, and their shape before its paragraph, which opens the same card as on the page. The reading view has no boxes, so
// a passage is found by its words, as a review's are: one that is not in a block of its page exactly once has its mark at the
// top of the page and no wash. Nothing is guessed.
import { useMemo } from "preact/hooks";
import type { ReadingModel, Span } from "../reading/model";
import { locate } from "../review";
import { PassageSpans, passagesIn, type Passage } from "../reviewMarks/NoteSpans";
import type { StudyMark } from "../view/PageScroller";

/** A teammate's highlight as both views draw it. `quote`: the words to look for. */
export interface TeamSpot extends StudyMark { quote: string; peer: NonNullable<StudyMark["peer"]> }
interface PageSpots { top: readonly TeamSpot[]; blocks: ReadonlyMap<string, readonly TeamSpot[]> }
export interface TeamReading { page(n: number): PageSpots | undefined; onPick(id: string): void }

const blockOf = new WeakMap<ReadingModel, Map<string, string | undefined>>();
/** The block that holds these words. Remembered for each text of the PDF: which card is open changes far more often. */
function blockIn(model: ReadingModel, page: number, quote: string): string | undefined {
  const known = blockOf.get(model) ?? new Map<string, string | undefined>(), key = `${page}/${quote}`;
  blockOf.set(model, known);
  if (!known.has(key)) known.set(key, locate(model, { reviewId: "", revision: 1, page, quote }).blockId);
  return known.get(key);
}

/** Each page's highlights, by the block that holds them. A page where none changed keeps its object, so it is not drawn again. */
export function spotsByPage(spots: readonly TeamSpot[], model: ReadingModel, was?: ReadonlyMap<number, PageSpots>): Map<number, PageSpots> {
  const pages = new Map<number, { top: TeamSpot[]; blocks: Map<string, TeamSpot[]> }>();
  for (const spot of spots) {
    const held = pages.get(spot.page) ?? { top: [], blocks: new Map<string, TeamSpot[]>() };
    pages.set(spot.page, held);
    const at = blockIn(model, spot.page, spot.quote);
    if (at === undefined) held.top.push(spot);
    else held.blocks.set(at, [...held.blocks.get(at) ?? [], spot]);
  }
  const word = (p: PageSpots) => JSON.stringify([p.top, [...p.blocks]]);
  return new Map([...pages].map(([n, p]) => { const old = was?.get(n); return [n, old && word(old) === word(p) ? old : p]; }));
}

/** `model`: the reading view's, or null while the pages are shown. */
export function useTeamReading(spots: readonly TeamSpot[], model: ReadingModel | null, onPick: (id: string) => void): TeamReading | null {
  const held = useMemo(() => ({ pages: new Map<number, PageSpots>(), pick: onPick }), []);
  held.pick = onPick;
  return useMemo(() => {
    if (!model || !spots.length) return null;
    const pages = spotsByPage(spots, model, held.pages);
    held.pages = pages;
    return { page: (n) => pages.get(n), onPick: (id) => held.pick(id) };
  }, [spots, model]);
}

export const TeamSpots = ({ spots, onPick }: { spots: readonly TeamSpot[]; onPick(id: string): void }) => (
  <div class="note-side">
    {spots.map((m) => (
      <button key={m.id} type="button" class="team-spot" data-peer-hue={m.peer.hue} data-focused={m.focused ? "" : undefined} aria-label={m.label} title={m.label}
        onClick={(e) => { e.stopPropagation(); onPick(m.id); }}><span class="peer-glyph" aria-hidden="true">{m.peer.glyph}</span></button>
    ))}
  </div>
);

const teamWords = ({ of }: Passage<TeamSpot>, words: string) => (
  <span class="team-words" data-peer-hue={of.peer.hue} data-focused={of.focused ? "" : undefined}>{words}</span>
);
export function TeamSpans({ spans, ranges }: { spans: readonly Span[]; ranges: readonly Passage<TeamSpot>[] }) {
  return <PassageSpans spans={spans} ranges={ranges} draw={teamWords} />;
}
export const teamRanges = (spans: readonly Span[], spots: readonly TeamSpot[]) => passagesIn(spans, spots);
