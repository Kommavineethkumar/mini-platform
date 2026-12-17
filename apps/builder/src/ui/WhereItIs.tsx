// Where this app is (Trail, Labs; core/whereItIs.ts, docs/design/trail.md "Where this app is"). The app's own chip at the end of
// the Trail path ("… › Builder · Tally") becomes a button once Builder knows a place the app has gone to. Pressing it opens one
// small panel under the chip, the kit's Popover as a dialog (Escape and a press outside close it; the focus moves in and goes
// back to the chip), with one row per place, in order: the board, the review session, the sketch it was made from. Each row is
// the place's app mark and name, its state in a short phrase, and exactly one action: Update where that place shows an older
// version (that place only), else Open through Builder's re-checked way back. Nothing is added to the strip itself.
//
// Motion: the panel fades and scales in as every kit popover does; its rows arrive a beat apart, like the Trail chips. With
// reduced motion (Settings, else the system), or in a hidden frame, nothing moves. Kit tokens only (WhereItIs.css).
import { useEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { frameHidden, Icon, linkButtonClass, motionLevel, Popover, TRAIL_APP_ICON, type TrailHereOpen } from "@mini/kit";
import { actionWords, inStepPlace, WHERE_TITLE, whereLabel, type WherePlace } from "../core/whereItIs";
import type { Back } from "../core/handoff";
import type { InStepTo } from "../core/inStep";
import "./WhereItIs.css";

/** The panel's width: a few short rows. */
export const WHERE_WIDTH = 300;

export interface WhereItIsProps {
  /** The app's name, as its chip shows it. */
  name: string;
  places: readonly WherePlace[];
  /** Where the panel sits: under the chip. */
  x: number;
  y: number;
  /** An Update is on its way: the button says so and is not pressed twice. */
  busy?: boolean;
  /** Update that one place only. */
  onUpdate: (to: InStepTo) => void;
  /** Open the place there, through its re-checked way back. */
  onOpen: (back: Back) => void;
  onClose: () => void;
}

/** The panel itself. */
export function WhereItIs(p: WhereItIsProps) {
  // Nobody sees a hidden frame move; with reduced motion the rows simply appear.
  const still = motionLevel() !== "full" || frameHidden();
  const label = whereLabel(p.name);
  // The focus moves in: the kit's dialog gives it to the first row's action; a panel with no action at all takes it itself.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = box.current; if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true }); }, []);
  return (
    <Popover x={p.x} y={p.y} width={WHERE_WIDTH} label={label} role="dialog" onClose={p.onClose}>
      <div ref={box} class="bd-where" tabIndex={-1} data-still={still ? "" : undefined}>
        <p class="bd-where-head" aria-hidden="true">{WHERE_TITLE}</p>
        <ul class="bd-where-list" aria-label={label}>
          {p.places.map((place, i) => {
            const act = actionWords(place);
            const to = inStepPlace(place.kind);
            const press = () => {
              if (place.action === "update") { if (to && !p.busy) p.onUpdate(to); return; }
              if (place.back) { p.onOpen(place.back); p.onClose(); }
            };
            return (
              <li key={place.kind} class="bd-where-row" data-place={place.kind} style={{ "--where-i": String(i) }}>
                <span class="bd-where-mark" aria-hidden="true"><Icon name={TRAIL_APP_ICON[place.app]} size={14} /></span>
                <span class="bd-where-words">
                  <span class="bd-where-name ell" title={place.name}>{place.name}</span>
                  <span class="bd-where-state">{place.state}</span>
                </span>
                {/* One button whatever it does, so the focus stays on it when Update turns into Open. */}
                {act && <button type="button" class={linkButtonClass("accent", "inline", "hover", `bd-where-act${place.action === "update" ? " bd-where-update" : ""}`)} aria-label={act.label}
                  aria-disabled={place.action === "update" && p.busy ? "true" : undefined} onClick={press}>{act.text}</button>}
              </li>
            );
          })}
        </ul>
      </div>
    </Popover>
  );
}

export interface UseWhereItIs {
  /** The lab is on and this is the app's working screen. */
  on: boolean;
  name: string;
  places: readonly WherePlace[];
  busy?: boolean;
  onUpdate: (to: InStepTo) => void;
  onOpen: (back: Back) => void;
}

/**
 * The chip's button (the kit Trail's `here.open`) and the panel it opens. No chip button while the lab is off or Builder knows
 * no place: the last chip then stays plain words.
 */
export function useWhereItIs(o: UseWhereItIs): { chip: TrailHereOpen | undefined; sheet: JSX.Element | null } {
  const [at, setAt] = useState<{ x: number; y: number; chip: HTMLButtonElement } | null>(null);
  const has = o.on && o.places.length > 0;
  useEffect(() => { if (!has) setAt(null); }, [has]);
  const close = () => {
    const chip = at?.chip;
    setAt(null);
    // The kit's popover hands the focus back to what opened it; if that did not happen (the focus went nowhere), the chip takes it.
    requestAnimationFrame(() => { if (chip?.isConnected && (!document.activeElement || document.activeElement === document.body)) chip.focus({ preventScroll: true }); });
  };
  const chip: TrailHereOpen | undefined = has ? {
    label: whereLabel(o.name),
    expanded: !!at,
    onPress: (el) => {
      if (at) { close(); return; }
      const r = el.getBoundingClientRect();
      setAt({ x: r.left, y: r.bottom + 4, chip: el });
    },
  } : undefined;
  const sheet = has && at
    ? <WhereItIs name={o.name} places={o.places} x={at.x} y={at.y} busy={!!o.busy} onUpdate={o.onUpdate} onOpen={o.onOpen} onClose={close} />
    : null;
  return { chip, sheet };
}
