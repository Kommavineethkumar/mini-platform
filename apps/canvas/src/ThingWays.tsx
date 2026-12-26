// The quiet row of buttons under one selected card of another app's thing (useThings.tsx): where its task stands and could go, the way to
// open it, and more or less of what is inside. It is placed by the board's draw loop as "Open where this came from" is (useDrawLoop.ts
// `placePins`). The row never runs past its card, where it would lie under the next one: what does not fit is in the right-click menu,
// which has them all, and the way to open it is the last to go.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, MenuItem, Popover } from "@mini/kit";
import { useAnchored } from "./boardMenus";
import type { ContextRow } from "./BoardContextMenu";
import type { ShapeId } from "./model";
import "./madeMark.css";
import "./thingWays.css";

/** One button. `rank`: which are kept when not all fit, the lowest first. */
export interface Way { key: string; label: string; /** What a screen reader says of it, starting with the label. */ name: string; icon?: string; rank: number; press?: () => void;
  /** It opens a menu of these in place of doing something itself. */ choices?: readonly ContextRow[]; /** What the menu is called. */ menu?: string;
}

/** The space between two buttons (--sp-1). */
const APART = 4;
/** The ways that fit side by side in this room, in their own order: always one. `width` of one that was not measured is 0. */
export function fitting(ways: readonly Way[], room: number, width: (w: Way) => number): Way[] {
  const kept = new Set<Way>();
  let used = 0;
  for (const w of [...ways].sort((a, b) => a.rank - b.rank)) {
    const wide = (kept.size ? APART : 0) + width(w);
    if (kept.size && used + wide > room) break;
    kept.add(w); used += wide;
  }
  return ways.filter((w) => kept.has(w));
}

export function ThingWays({ shape, ways, room, layer, place }: { shape: ShapeId; ways: readonly Way[]; /** How wide the card is on the screen. */ room: number; layer: RefObject<HTMLDivElement>; place: () => void }) {
  const row = useRef<HTMLDivElement>(null), wide = useRef(new Map<string, number>()), [, again] = useState(0);
  const known = ways.every((w) => wide.current.has(w.label));
  // One not seen before is put there with the others, measured before anything is painted, and then the row is what fits.
  useLayoutEffect(() => {
    if (known) return;
    for (const b of Array.from(row.current?.querySelectorAll<HTMLElement>("[data-way]") ?? [])) wide.current.set(b.dataset.way as string, b.offsetWidth);
    again((n) => n + 1);
  });
  useLayoutEffect(() => { place(); }, [shape]);
  const shown = known ? fitting(ways, room, (w) => wide.current.get(w.label) ?? 0) : ways;
  return (
    <div ref={layer} class="fb-pins made-pins source-way">
      <div key={shape} class="pin-at" data-shape={shape}>
        <div ref={row} class="thing-ways">
          {shown.map((w) => (w.choices ? <WayMenu key={w.key} way={{ ...w, choices: w.choices.filter((c) => !c.unless || !shown.some((x) => x.key === c.unless)) }} /> :
            <button key={w.key} type="button" class="made-mark" data-way={w.label} title={w.name} aria-label={w.name} onClick={w.press}>
              {w.icon && <Icon name={w.icon} size={12} />}<span>{w.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Where the task stands, and a press opens the columns it could stand in. */
function WayMenu({ way }: { way: Way }) {
  const [at, toggle, close] = useAnchored();
  return (
    <>
      <button type="button" class="made-mark" data-way={way.label} title={way.menu} aria-label={way.name} aria-haspopup="menu" aria-expanded={at !== null} onClick={toggle}><span>{way.label}</span><Icon name="down" size={12} /></button>
      {at && <Popover x={at.x} y={at.y} width={200} onClose={close} label={way.menu}>{way.choices?.map((c) => <MenuItem key={c.label} check={c.now} sub={c.sub} onClick={() => { close(); c.run(); }}>{c.before && <span class="sr-only">{c.before} </span>}{c.label}</MenuItem>)}</Popover>}
    </>
  );
}
