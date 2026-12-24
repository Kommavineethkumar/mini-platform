// Join and split PDFs (Labs): one page in the sheet.
import { memo } from "preact/compat";
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, peerShape } from "@mini/kit";
import type { Thumb } from "./draw";
import type { Page } from "./model";
import { type PageShape, seenSize } from "./pdf";
import type { Thumbs } from "./thumbs";

/** Width over height of the place a page stands in, in every tile. Kept in step with `.pp-place` in pages.css. */
const PLACE = .86;

export interface TileProps {
  page: Page; shape: PageShape; thumbKey: string; thumbs: Thumbs;
  /** Its place in the new PDF, from 1, or nothing while it is out. */
  number: number | undefined;
  /** The file it comes from, while there is more than one. */
  from: { name: string; hue: number; page: string } | undefined;
  /** "was 4", while there is one file and the page has another place than it had. */
  was: string | undefined;
  chosen: boolean; /** The one the keys act from. */ cursor: boolean; still: boolean; total: number; index: number; id: string;
}

function PageTileView({ page, shape, thumbKey, thumbs, number, from, was, chosen, cursor, still, total, index, id }: TileProps) {
  const tile = useRef<HTMLDivElement>(null), [thumb, setThumb] = useState<Thumb | "failed" | undefined>(() => thumbs.get(thumbKey));
  useEffect(() => {
    const el = tile.current, hear = () => setThumb(thumbs.get(thumbKey)), off = thumbs.listen(thumbKey, hear);
    hear();
    if (!el || typeof IntersectionObserver !== "function") { thumbs.see(thumbKey, true); return () => { off(); thumbs.see(thumbKey, false); }; }
    const watch = new IntersectionObserver((seen) => { thumbs.see(thumbKey, seen.at(-1)?.isIntersecting ?? false); }, { root: el.closest(".pp-scroll"), rootMargin: "400px 0px" });
    watch.observe(el);
    return () => { watch.disconnect(); off(); thumbs.see(thumbKey, false); };
  }, [thumbKey, thumbs]);

  // A page turned from 270 to 0 goes on the way it was going, not back round.
  const angle = useRef<number>(page.turn), by = ((page.turn - angle.current) % 360 + 540) % 360 - 180;
  angle.current += by === -180 ? 180 : by;
  const { w, h } = seenSize(shape), side = page.turn % 180 !== 0, ratio = side ? h / w : w / h, wide = ratio > PLACE;
  const width = wide ? 100 : ratio / PLACE * 100, height = wide ? PLACE / ratio * 100 : 100;
  const drawn = typeof thumb === "object" ? thumb : undefined, words = drawn?.words ? `, “${[...drawn.words].slice(0, 60).join("")}”` : "";
  const label = `${number ? `Page ${number} of ${total}` : "Taken out"}${from ? `, ${from.name}, ${from.page}` : was ? `, ${was}` : ""}${page.turn ? `, turned ${page.turn === 270 ? "left" : page.turn === 90 ? "right" : "upside down"}` : ""}${words}`;
  // biome-ignore lint/a11y/useFocusableInteractive: the list keeps the keyboard and names the page it is on (aria-activedescendant).
  return <div ref={tile} id={id} class="pp-tile" role="option" aria-selected={chosen} aria-label={label} aria-disabled={still || undefined} aria-posinset={index + 1} data-flip-key={page.id} data-page={page.id} data-cursor={cursor ? "" : undefined} data-out={page.out ? "" : undefined} title={drawn?.words ? [...drawn.words].slice(0, 160).join("") : undefined}>
    <span class="pp-place">
      <span class="pp-sheet" style={{ width: `${width}%`, height: `${height}%` }}>
        <span class="pp-turn" style={{ width: side ? `${100 / ratio}%` : "100%", height: side ? `${ratio * 100}%` : "100%", transform: `translate(-50%, -50%) rotate(${angle.current}deg)` }}>
          {drawn ? <img src={drawn.url} alt="" draggable={false} /> : thumb === "failed" ? null : <i class="mini-skel" />}
        </span>
        {(thumb === "failed" || drawn?.blank) && !page.out && <span class="pp-note">This page can’t be shown here. The new PDF has it as it is.</span>}
        {drawn?.partial && !drawn.blank && !page.out && <span class="pp-part" title="Some of this page can’t be shown here. The new PDF has all of it."><Icon name="info" size={12} /></span>}
        {page.out && <svg class="pp-cross" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0 100 100M100 0 0 100" vector-effect="non-scaling-stroke" /></svg>}
      </span>
      <span class="pp-tick" data-tick="" aria-hidden="true"><i>{chosen && <Icon name="check" size={11} />}</i></span>
    </span>
    <span class="pp-under">
      <strong class="num">{number ?? "Out"}</strong>
      {from ? <span class="pp-from" title={from.name}><i style={{ color: `var(--peer-${from.hue % 8})` }} aria-hidden="true">{peerShape(from.hue)}</i><span><bdi>{from.name}</bdi></span><em class="num">{from.page}</em></span> : was && <span class="pp-was num">{was}</span>}
    </span>
  </div>;
}
export const PageTile = memo(PageTileView, (a, b) => a.page === b.page && a.number === b.number && a.chosen === b.chosen && a.cursor === b.cursor && a.still === b.still && a.total === b.total && a.index === b.index && a.was === b.was && a.shape === b.shape
  && a.from?.name === b.from?.name && a.from?.page === b.from?.page && a.from?.hue === b.from?.hue);
