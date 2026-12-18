// Idea maps (Labs): "Tidy as a map". The session's linked cards leave their lanes and settle into a map that reads from
// left to right, each card after the cards that lead to it (links.ts, mapLayout). Cards fly from where they sat on the
// board to their place on the map and back again when it closes, so it stays plainly the same board seen another way.
// While the map is open it follows the room live: a link someone draws moves the cards it touches to their new places.
import type { JSX } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, motionLevel } from "@mini/kit";
import { linkCount, linksOf, linkWords, mapLayout } from "./links";
import type { Board, CardView, Entry, Item } from "./model";

export const MAP_TITLE = "Idea map";
export const SHOW_MAP = "Tidy as a map";
export const BACK_TO_LANES = "Back to lanes";
export const LOOSE_TITLE = "Not connected yet";
export const EMPTY_MAP = "No links yet. Pull the knob on a card's edge onto another card, then tidy them here.";

/** The map's grid, in CSS pixels: a card's tile and the room between tiles. */
export const TILE = { w: 184, h: 76, gapX: 76, gapY: 22, pad: 28 } as const;

const FLY_MS = 460;
const STAGGER_MS = 45;
const BACK_MS = 320;
const SETTLE = "cubic-bezier(.34, 1.3, .64, 1)";
const LEAVE = "cubic-bezier(.4, 0, .2, 1)";

interface Spot { x: number; y: number }

export interface IdeaMapProps {
  entries: readonly Entry<Item>[];
  board: Board;
  cards: ReadonlyMap<string, CardView>;
  hues: ReadonlyMap<string, number>;
  lanesRef: { current: HTMLElement | null };
  /** The map has gone; `card` is the one that was pressed, to show on the board. */
  onClose(card: string | null): void;
}

export const mapCountText = (linked: number, loose: number, links: number): string =>
  `${linked === 1 ? "1 card" : `${linked} cards`}, ${linkCount(links)}${loose ? `, ${loose} not connected yet` : ""}`;

const spotOf = (col: number, row: number): Spot => ({ x: TILE.pad + col * (TILE.w + TILE.gapX), y: TILE.pad + row * (TILE.h + TILE.gapY) });

/** The line from one tile to the next: out of the right side into the left, or over the top when it goes back. */
export function mapCurve(a: Spot, b: Spot): { d: string; mid: Spot; end: Spot; from: Spot } {
  if (b.x > a.x) {
    const p0 = { x: a.x + TILE.w, y: a.y + TILE.h / 2 }, p3 = { x: b.x, y: b.y + TILE.h / 2 };
    const k = (p3.x - p0.x) / 2;
    return { d: `M${p0.x} ${p0.y}C${p0.x + k} ${p0.y} ${p3.x - k} ${p3.y} ${p3.x} ${p3.y}`, mid: { x: (p0.x + p3.x) / 2, y: (p0.y + p3.y) / 2 }, end: p3, from: { x: p3.x - k, y: p3.y } };
  }
  // Back, or within one column: leave and land on the tops, in an arch above them.
  const p0 = { x: a.x + TILE.w / 2, y: a.y }, p3 = { x: b.x + TILE.w / 2, y: b.y };
  const lift = Math.max(36, Math.abs(p3.x - p0.x) / 3 + Math.abs(p3.y - p0.y) / 4);
  const top = Math.min(p0.y, p3.y) - lift;
  return { d: `M${p0.x} ${p0.y}C${p0.x} ${top} ${p3.x} ${top} ${p3.x} ${p3.y}`, mid: { x: (p0.x + p3.x) / 2, y: top + lift / 4 }, end: p3, from: { x: p3.x, y: top } };
}

function headAt(from: Spot, to: Spot, size = 7): string {
  const a = Math.atan2(to.y - from.y, to.x - from.x);
  const l = { x: to.x - size * Math.cos(a - 0.45), y: to.y - size * Math.sin(a - 0.45) };
  const r = { x: to.x - size * Math.cos(a + 0.45), y: to.y - size * Math.sin(a + 0.45) };
  return `M${l.x} ${l.y}L${to.x} ${to.y}L${r.x} ${r.y}`;
}

const cardEl = (host: HTMLElement | null, id: string): HTMLElement | null =>
  host?.querySelector<HTMLElement>(`li.card[data-card="${CSS.escape(id)}"]`) ?? null;

/** Where a card sits on the board now, if it can be seen there (a lane not shown, or a closed stack, has no place). */
function boardRect(host: HTMLElement | null, id: string): DOMRect | null {
  const el = cardEl(host, id);
  if (!el || el.closest("[hidden]")) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? r : null;
}

export function IdeaMap(props: IdeaMapProps): JSX.Element {
  const { entries, board, cards, hues, lanesRef, onClose } = props;
  // On the map every card stands on its own: stacks are the board's way of tidying, the map is this one.
  const links = useMemo(() => linksOf(entries, board), [entries, board]);
  const laneOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of board.lanes) for (const c of l.cards) m.set(c.id, l.lane.title);
    return m;
  }, [board]);
  const layout = useMemo(() => {
    const order = board.lanes.flatMap((l) => l.cards.map((c) => c.id));
    return mapLayout(order, links.map((l) => ({ a: l.from, b: l.to })));
  }, [board, links]);
  const spots = useMemo(() => {
    const m = new Map<string, Spot>();
    for (const [id, s] of layout.spots) m.set(id, spotOf(s.col, s.row));
    return m;
  }, [layout]);
  const textOf = useCallback((id: string) => cards.get(id)?.card.text, [cards]);
  const width = TILE.pad * 2 + Math.max(1, layout.cols) * TILE.w + Math.max(0, layout.cols - 1) * TILE.gapX;
  const height = TILE.pad * 2 + layout.rows * TILE.h + Math.max(0, layout.rows - 1) * TILE.gapY;

  const root = useRef<HTMLElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const tiles = useRef(new Map<string, HTMLButtonElement>());
  const was = useRef<Map<string, Spot> | null>(null);
  const [near, setNear] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const closing = useRef(false);

  const tileRef = (id: string) => (el: HTMLButtonElement | null) => { if (el) tiles.current.set(id, el); else tiles.current.delete(id); };

  // Arriving: each card flies from its place on the board to its place on the map, the first column first.
  // Afterwards, when the room changes the map, the cards that moved glide from their old place to the new one.
  useLayoutEffect(() => {
    const full = motionLevel() === "full";
    const before = was.current;
    was.current = new Map(spots);
    const F = field.current?.getBoundingClientRect();
    if (!full || !F) return;
    for (const [id, to] of spots) {
      const el = tiles.current.get(id);
      if (!el || typeof el.animate !== "function") continue;
      try {
        if (!before) {
          const r = boardRect(lanesRef.current, id);
          const col = layout.spots.get(id)?.col ?? 0;
          const delay = col * STAGGER_MS;
          if (r) {
            const dx = r.left - F.left - to.x, dy = r.top - F.top - to.y;
            const sx = r.width / TILE.w, sy = r.height / TILE.h;
            el.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0.6 }, { transform: "none", opacity: 1 }],
              { duration: FLY_MS, delay, easing: SETTLE, fill: "backwards" });
          } else {
            el.animate([{ transform: "scale(.6)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: FLY_MS, delay, easing: SETTLE, fill: "backwards" });
          }
          continue;
        }
        const from = before.get(id);
        if (!from) el.animate([{ transform: "scale(.6)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: FLY_MS, easing: SETTLE });
        else if (from.x !== to.x || from.y !== to.y) {
          el.animate([{ transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)` }, { transform: "none" }], { duration: FLY_MS, easing: SETTLE });
        }
      } catch { /* an older engine: the tiles simply stand in their places */ }
    }
  }, [spots, layout, lanesRef]);

  // Leaving: the cards fly back to their places on the board, then the map goes and the board is as it was.
  const close = useCallback((card: string | null) => {
    if (closing.current) return;
    closing.current = true;
    const F = field.current?.getBoundingClientRect();
    if (motionLevel() !== "full" || !F) { onClose(card); return; }
    setLeaving(true);
    for (const [id, to] of spots) {
      const el = tiles.current.get(id);
      const r = boardRect(lanesRef.current, id);
      if (!el || !r || typeof el.animate !== "function") continue;
      try {
        el.animate([{ transform: "none", opacity: 1 },
          { transform: `translate(${r.left - F.left - to.x}px, ${r.top - F.top - to.y}px) scale(${r.width / TILE.w}, ${r.height / TILE.h})`, opacity: 0.4 }],
          { duration: BACK_MS, easing: LEAVE, fill: "forwards" });
      } catch { /* an older engine */ }
    }
    setTimeout(() => onClose(card), BACK_MS);
  }, [spots, lanesRef, onClose]);

  useEffect(() => {
    root.current?.querySelector<HTMLElement>(".map-tile, .map-back")?.focus({ preventScroll: true });
  }, []);

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    e.preventDefault();
    close(null);
  };

  const nearLinks = near ? links.filter((l) => l.from === near || l.to === near) : null;
  const tileOrder = [...spots.keys()].sort((x, y) => {
    const a = layout.spots.get(x), b = layout.spots.get(y);
    return (a?.col ?? 0) - (b?.col ?? 0) || (a?.row ?? 0) - (b?.row ?? 0);
  });

  return (
    <section ref={root} class={`idea-map${leaving ? " leaving" : ""}${near ? " focusing" : ""}`} aria-label={MAP_TITLE} onKeyDown={onKey}>
      <div class="map-head">
        <Icon name="map" />
        <h2>{MAP_TITLE}</h2>
        <span class="muted">{mapCountText(spots.size, layout.loose.length, links.length)}</span>
        <Button class="map-back" onClick={() => close(null)}>{BACK_TO_LANES}</Button>
      </div>
      {spots.size === 0 ? <p class="map-empty muted">{EMPTY_MAP}</p> : (
        <div ref={field} class="map-field" style={{ width: `${width}px`, height: `${height}px` }}>
          <svg class="map-lines" width={width} height={height} aria-hidden="true">
            {links.map((l, i) => {
              const a = spots.get(l.from), b = spots.get(l.to);
              if (!a || !b) return null;
              const c = mapCurve(a, b);
              const hot = nearLinks?.includes(l);
              const col = layout.spots.get(l.from)?.col ?? 0;
              return (
                <g key={l.id} class={`map-link${hot ? " near" : ""}`} data-peer-hue={hues.get(l.by.name)} style={{ ["--i" as string]: String(col + i * 0.02) } as JSX.CSSProperties}>
                  <path class="map-line" d={c.d} pathLength={1} />
                  <path class="map-head-mark" d={headAt(c.from, c.end)} />
                </g>
              );
            })}
          </svg>
          {links.map((l) => {
            const a = spots.get(l.from), b = spots.get(l.to);
            if (!l.label || !a || !b) return null;
            const { mid } = mapCurve(a, b);
            return <span key={l.id} class={`map-label${nearLinks?.includes(l) ? " near" : ""}`} style={{ left: `${mid.x}px`, top: `${mid.y}px` }} aria-hidden="true">{l.label}</span>;
          })}
          {tileOrder.map((id) => {
            const s = spots.get(id) as Spot;
            const view = cards.get(id);
            if (!view) return null;
            const mine = links.filter((l) => l.from === id || l.to === id);
            const words = mine.map((l) => linkWords(l, textOf)).join("; ");
            return (
              <button key={id} ref={tileRef(id)} type="button" class={`map-tile${near === id ? " near" : ""}`} data-map-card={id}
                data-peer-hue={view.card.by ? hues.get(view.card.by.name) : undefined}
                style={{ left: `${s.x}px`, top: `${s.y}px`, width: `${TILE.w}px`, height: `${TILE.h}px` }}
                aria-label={`${view.card.text}, in ${laneOf.get(id) ?? ""}. ${words}. Show on the board.`}
                onPointerEnter={() => setNear(id)} onPointerLeave={() => setNear((n) => (n === id ? null : n))}
                onFocus={() => setNear(id)} onBlur={() => setNear((n) => (n === id ? null : n))}
                onClick={() => close(id)}>
                <span class="map-text">{view.card.text}</span>
                <span class="map-lane muted">{laneOf.get(id)}{view.votes > 0 ? ` · ${view.votes === 1 ? "1 vote" : `${view.votes} votes`}` : ""}</span>
              </button>
            );
          })}
        </div>
      )}
      {layout.loose.length > 0 && spots.size > 0 && (
        <section class="map-loose" aria-label={LOOSE_TITLE}>
          <h3 class="muted">{LOOSE_TITLE}</h3>
          <ul>
            {layout.loose.map((id) => {
              const view = cards.get(id);
              return view ? <li key={id}><button type="button" class="map-chip" onClick={() => close(id)}>{view.card.text}</button></li> : null;
            })}
          </ul>
        </section>
      )}
    </section>
  );
}
