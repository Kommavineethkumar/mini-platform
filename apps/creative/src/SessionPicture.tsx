// A session's board as a small picture (boardPicture.ts says what is drawn and what is left out). One drawing that scales with its
// tile, so its words stay in proportion; colours come from the page, so it follows light, dark and every look of Mini.
import { useMemo, useRef } from "preact/hooks";
import { useFieldId } from "@mini/kit";
import { pictureWords, wrapped, type BoardPicture, type PictureCard, type PictureLane } from "./boardPicture";
import { LANES, type Kind } from "./model";
import { usePicture } from "./readPictures";

const W = 288, H = 176, PAD = 10, GAP = 7;
const HEAD = 17, CARD_GAP = 5, INSET = 5, LINE = 8.6;
/** Narrower than this a lane has no room for words: its cards are drawn as lines. */
const WORDS_FROM = 52;

interface Spot { c: PictureCard; y: number; h: number; lines: string[]; image: boolean }

/** Where the cards of a lane go, from the top, and how many did not fit. */
function placeCards(cards: readonly PictureCard[], more: number, width: number, words: boolean): { spots: Spot[]; left: number } {
  const spots: Spot[] = [], foot = H - PAD - 5, letters = Math.max(4, Math.floor((width - 2 * INSET - 9) / 3.5));
  let y = PAD + HEAD + 3;
  for (const [i, c] of cards.entries()) {
    const image = !!c.image && words, lines = c.down ? [] : words ? wrapped(c.text ?? "", letters, image ? 1 : 3) : ["", ""].slice(0, (c.text ?? "").length > 24 ? 2 : 1);
    // A count of votes stands at the foot of its card, under words that reach that far.
    const under = words && c.votes !== undefined && (lines.at(-1) ?? "").length > letters - 6 ? 7 : 0;
    const h = c.down ? 19 : (image ? 27 : 0) + Math.max(1, lines.length) * LINE + 8 + under;
    const last = i === cards.length - 1 && more === 0;
    if (y + h > foot - (last ? 0 : 9)) return { spots, left: cards.length - i + more };
    spots.push({ c, y, h, lines, image });
    y += h + CARD_GAP;
  }
  return { spots, left: more };
}

/** The drawing alone, for a picture that has been read; `null` draws the empty lanes of its kind while it is on its way. */
export function BoardDrawing({ picture, kind }: { picture: BoardPicture | null; kind: Kind }) {
  const id = useFieldId("picture");
  const lanes = picture?.lanes ?? LANES[kind].map((l): PictureLane => ({ id: l.id, title: l.title, cards: [], more: 0 }));
  const width = (W - 2 * PAD - GAP * (lanes.length - 1)) / Math.max(1, lanes.length), words = width >= WORDS_FROM;
  const drawn = useMemo(() => lanes.map((l) => ({ ...l, ...placeCards(l.cards, l.more, width, words) })), [picture, kind]);
  const x = (i: number) => PAD + i * (width + GAP);
  return (
    <svg class="board-drawing" viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false">
      <defs>
        <pattern id={`${id}-back`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="bd-back" width="5" height="5" /><rect class="bd-weave" width="1.6" height="5" /></pattern>
        {drawn.map((l, i) => <clipPath key={l.id} id={`${id}-${i}`}><rect x={x(i)} y={PAD} width={width} height={H - 2 * PAD} rx="7" /></clipPath>)}
      </defs>
      {drawn.map((l, i) => (
        <g key={l.id} data-color={l.color} clip-path={`url(#${id}-${i})`}>
          <rect class="bd-lane" x={x(i)} y={PAD} width={width} height={H - 2 * PAD} rx="7" />
          {l.color && <rect class="bd-own" x={x(i)} y={PAD} width={width} height="2.4" />}
          {words ? <text class="bd-title" font-size="7.4" font-weight="600" x={x(i) + INSET + 2} y={PAD + 12}>{wrapped(l.title, Math.floor((width - 24) / 4.1), 1)[0]}</text> : <rect class="bd-line" x={x(i) + INSET} y={PAD + 7} width={width * 0.5} height="3" rx="1.5" />}
          {words && l.cards.length > 0 && <text class="bd-count" font-size="6.6" x={x(i) + width - INSET - 2} y={PAD + 12} text-anchor="end">{l.cards.length + l.more}</text>}
          {l.spots.map(({ c, y, h, lines, image }, n) => {
            const cx = x(i) + INSET, cw = width - 2 * INSET;
            if (c.down) return <rect key={c.id} class="bd-down" x={cx} y={y} width={cw} height={h} rx="4" fill={`url(#${id}-back)`} />;
            const top = y + (image ? 27 : 0);
            return (
              <g key={c.id} class="bd-card" data-label={c.label} style={{ "--n": n }}>
                <rect class="bd-paper" x={cx} y={y} width={cw} height={h} rx="4" />
                {image && <image href={c.image} x={cx + 2} y={y + 2} width={cw - 4} height="25" preserveAspectRatio="xMidYMid slice" />}
                {c.label && <rect class="bd-label" x={cx} y={y + 3} width="2" height={h - 6} rx="1" />}
                {words ? lines.map((t, k) => <text key={k} class="bd-words" font-size="6.8" x={cx + 6} y={top + 9.4 + k * LINE}>{t}</text>)
                  : lines.map((_, k) => <rect key={k} class="bd-line" x={cx + 4} y={top + 5 + k * LINE} width={(cw - 8) * (k ? 0.55 : 0.85)} height="3" rx="1.5" />)}
                {words && c.votes !== undefined && <g class="bd-votes"><rect x={cx + cw - 15} y={y + h - 10} width="13" height="8" rx="4" /><text font-size="6" font-weight="600" x={cx + cw - 8.5} y={y + h - 3.9} text-anchor="middle">{c.votes > 99 ? "99" : c.votes}</text></g>}
              </g>
            );
          })}
          {l.left > 0 && <text class="bd-more" font-size="6.6" x={x(i) + width / 2} y={H - PAD - 5} text-anchor="middle">+{l.left}</text>}
        </g>
      ))}
    </svg>
  );
}

export const NO_PICTURE = "Open it to see the board";

/** The picture on a session's tile: read when it comes into sight, with the lanes of its kind in its place until then. */
export function SessionPicture({ scope, session, kind, live }: { scope: string | undefined; session: string; kind: Kind; live: boolean }) {
  const el = useRef<HTMLSpanElement>(null);
  const read = usePicture(el, { scope, session, kind, live });
  const picture = read?.picture ?? null, empty = !!picture && picture.cards === 0;
  return (
    <span ref={el} class={`session-picture${read ? " read" : ""}`} aria-busy={read ? undefined : "true"}>
      <BoardDrawing picture={picture} kind={kind} />
      {read && (!picture || empty) && <span class="picture-note">{picture ? "No cards yet" : NO_PICTURE}</span>}
      {picture && !empty && <span class="sr-only">{pictureWords(picture)}</span>}
    </span>
  );
}
