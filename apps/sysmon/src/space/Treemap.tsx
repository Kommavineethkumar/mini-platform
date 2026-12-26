// The map itself: every tile is a button, as large as its part of the space, with what is inside a folder drawn in it. One Tab stop:
// the arrow keys move between tiles, Enter opens one, Escape goes back out. What can be freed is a striped band as tall as its share,
// and said in words. Opening grows the tile into the whole map and going back shrinks the map into its tile; under Reduce motion the
// new level only fades in.
import { Icon, arrive, motionLevel } from "@mini/kit";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { bytes, share } from "../core/format";
import { type Placed, type Rect, drawn, nextTile, treemap } from "./layout";
import type { Part } from "./model";
import { iconOf } from "./words";

const GAP = 6;
/** Room for a tile's own name and size above what is inside it, at normal text size. */
const HEAD = 46, PAD = 8;

/** Wide and low beside a list, closer to square in a narrow pane, where a low map would be slivers. */
export const mapHeight = (width: number): number => Math.round(width < 520 ? Math.min(420, Math.max(300, width * 0.98)) : Math.min(430, Math.max(290, width * 0.47)));

const stripe = (p: Part) => (p.freeable > 0 ? `${Math.min(100, Math.max(6, (p.freeable / p.bytes) * 100))}%` : null);

export interface TreemapProps {
  parts: readonly Part[];
  /** What the map as a whole stands for: "All of Mini", or a folder's name. */
  name: string;
  /** Changes when another level is shown. */
  level: string | null;
  selected: string | null;
  hot: string | null;
  grew: (p: Part) => string | null;
  onHot: (id: string | null) => void;
  onPress: (p: Part) => void;
  onUp?: () => void;
  /** Which parts were too small to draw, told once for each change. */
  onHidden: (ids: string[]) => void;
}

export function Treemap({ parts, name, level, selected, hot, grew, onHot, onPress, onUp, onHidden }: TreemapProps) {
  const box = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0), [text, setText] = useState(1);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => {
      setWidth(Math.floor(stage.current?.clientWidth ?? 0) || 640);
      setText(Number(getComputedStyle(el).getPropertyValue("--text-scale")) || 1);
    };
    read();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const height = mapHeight(width);
  const tiles = useMemo(() => drawn(treemap(parts.map((p) => ({ id: p.id, value: p.bytes })), { x: -GAP / 2, y: -GAP / 2, w: width + GAP, h: height + GAP }), GAP), [parts, width, height]);
  const hidden = width ? parts.filter((p) => !tiles.some((t) => t.id === p.id)).map((p) => p.id).join(" ") : "";
  useLayoutEffect(() => { onHidden(hidden ? hidden.split(" ") : []); }, [hidden]);

  // The one tile Tab reaches: where the keyboard was last on this level, else the largest.
  const [stop, setStop] = useState<string | null>(null);
  const at = tiles.some((t) => t.id === stop) ? stop : tiles[0]?.id ?? null;
  const tileEl = (id: string | null) => (id ? [...(stage.current?.children ?? [])].find((e): e is HTMLElement => e instanceof HTMLElement && e.dataset.id === id) : undefined);

  // From one level to another: the tile that was opened becomes the map, or the map becomes the tile it was.
  const was = useRef<{ level: string | null; tiles: Placed[] }>({ level, tiles });
  useLayoutEffect(() => {
    const from = was.current;
    was.current = { level, tiles };
    if (from.level === level || !stage.current) return;
    const into = level !== null;
    grow(stage.current, (into ? from.tiles : tiles).find((t) => t.id === (into ? level : from.level)), { w: width, h: height }, into);
    if (!into) setStop(from.level);
  }, [level, tiles]);

  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form; this is a picture whose parts can be pressed
    <div ref={box} class="sp-map" role="group" aria-label={`Space map of ${name}. The list below says the same.`} style={{ height }}>
      <div ref={stage} class="sp-stage">
        {width > 0 && tiles.map((t) => {
          const p = parts.find((x) => x.id === t.id);
          if (!p) return null;
          const wordy = t.w >= 74 * text && t.h >= 40 * text, named = wordy || (t.w >= 58 * text && t.h >= 22 * text);
          const inner = p.inside.length && t.w >= 130 * text && t.h >= 120 * text
            ? drawn(treemap(p.inside.map((i) => ({ id: i.id, value: i.bytes })), { x: PAD, y: HEAD * text, w: t.w - 2 * PAD, h: t.h - HEAD * text - PAD }), 4) : [];
          const room = !inner.length && t.w >= 150 * text && t.h >= 84 * text, more = grew(p);
          return (
            <button key={t.id} type="button" class="sp-tile" data-id={p.id} data-folder={p.folder} data-hot={hot === p.id ? "" : undefined} data-nest={inner.length ? "" : undefined}
              tabIndex={at === p.id ? 0 : -1} aria-pressed={p.inside.length ? undefined : selected === p.id}
              aria-label={tileWords(p, parts, more)} title={named && !p.freeable ? undefined : `${p.label}: ${bytes(p.bytes)}${p.freeable ? `\n${bytes(p.freeable)} can be freed` : ""}`}
              style={{ left: t.x, top: t.y, width: t.w, height: t.h }}
              onMouseEnter={() => onHot(p.id)} onMouseLeave={() => onHot(null)} onFocus={() => setStop(p.id)}
              onClick={() => onPress(p)}
              onKeyDown={(e) => {
                if ((e.key === "Escape" || e.key === "Backspace") && onUp) { e.preventDefault(); e.stopPropagation(); onUp(); return; }
                const to = nextTile(tiles, p.id, e.key);
                if (to) { e.preventDefault(); tileEl(to)?.focus(); }
              }}>
              {!inner.length && t.w >= 120 * text && t.h >= 130 * text && <span class="sp-art"><Icon name={iconOf(p)} size={Math.round(Math.min(96, t.w * 0.42, t.h * 0.42))} stroke={1.1} /></span>}
              {!inner.length && stripe(p) && <span class="sp-free" style={{ height: stripe(p) ?? 0 }} />}
              {inner.map((i) => {
                const q = p.inside.find((x) => x.id === i.id);
                return q && (
                  <span key={i.id} class="sp-in" style={{ left: i.x, top: i.y, width: i.w, height: i.h }}>
                    {stripe(q) && <span class="sp-free" style={{ height: stripe(q) ?? 0 }} />}
                    {i.w >= 84 * text && i.h >= 26 * text && <span class="sp-in-l">{q.label}</span>}
                  </span>
                );
              })}
              {named && <span class="sp-tile-w"><span class="sp-name">{t.w >= 140 * text && <Icon name={iconOf(p)} size={13} />}<span>{p.label}</span></span>{wordy && <span class="sp-size num">{bytes(p.bytes)}{t.w >= 150 * text && more && <span class="sp-more">{more}</span>}</span>}</span>}
              {room && p.freeable > 0 && <span class="sp-can"><Icon name="check" size={12} />{bytes(p.freeable)} can be freed</span>}
              {p.inside.length > 0 && t.w >= 110 * text && t.h >= 40 * text && <span class="sp-go"><Icon name="right" size={14} /></span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function tileWords(p: Part, all: readonly Part[], more: string | null): string {
  return [`${p.label}, ${bytes(p.bytes)}, ${share(p.bytes, all.reduce((s, x) => s + x.bytes, 0))}.`, p.freeable > 0 ? `${bytes(p.freeable)} can be freed.` : "", more ? `${more} lately.` : "", p.inside.length ? "Open to see inside." : ""].filter(Boolean).join(" ");
}

/** `tile`: where the opened (or left) part is on the level that shows it as one tile. */
function grow(stage: HTMLElement, tile: Rect | undefined, map: { w: number; h: number }, into: boolean): void {
  if (motionLevel() !== "full" || !tile || !map.w || typeof stage.animate !== "function") { arrive(stage); return; }
  const small = `translate(${tile.x}px, ${tile.y}px) scale(${tile.w / map.w}, ${tile.h / map.h})`;
  const large = `scale(${map.w / tile.w}, ${map.h / tile.h}) translate(${-tile.x}px, ${-tile.y}px)`;
  const cs = getComputedStyle(stage);
  stage.animate([{ transform: into ? small : large, opacity: 0.25 }, { transform: "none", opacity: 1 }], {
    duration: Number.parseFloat(cs.getPropertyValue("--dur-slow")) || 240, easing: cs.getPropertyValue("--ease").trim() || "cubic-bezier(.2,.8,.2,1)",
  });
}
