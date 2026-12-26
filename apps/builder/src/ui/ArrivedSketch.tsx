// Make an app from a sketch (Trail, Labs: Builder `labsTrail`; docs/design/trail.md "Make an app from a sketch"). When the words in
// Start's box came from a screen drawn on a board, a small read-only picture of that screen sits under the arrival note, so the
// person sees what Builder was shown before pressing Make it:
//
//   Sketched on the board · 4 parts
//   Tally                       a heading: plain text
//   ┌ Name ──────────────┐      a field: an outlined box, its label inside like a placeholder
//   └────────────────────┘
//   ( Add )                     a button: a small pill in the accent
//
// Its parts arrive a beat apart, top to bottom, the way the Trail chips walk a path; with reduced motion (Settings, else the
// system), or in a hidden frame, they simply appear. A long sketch shows its first six parts and "Show all 12". It is a list, and
// a screen reader hears each part with its kind ("Button: Add"). Nothing in it can be pressed or typed in: it is only a picture.
import { useState } from "preact/hooks";
import type { WorkScreen } from "@mini/sdk";
import { frameHidden, Icon, linkButtonClass, motionLevel, TRAIL_APP_ICON } from "@mini/kit";
import { SKETCH_PART_WORD } from "../core/arrivedSketch";
import "./ArrivedSketch.css";

/** How many parts show before "Show all N". */
export const SKETCH_SHOWN = 6;
const partsWord = (n: number) => (n === 1 ? "1 part" : `${n} parts`);
/** The card's title: "Sketched on the board · 4 parts". */
export const sketchTitle = (n: number) => `Sketched on the board · ${partsWord(n)}`;

let ids = 0;

export function ArrivedSketch({ screen }: { screen: WorkScreen }) {
  const [all, setAll] = useState(false);
  const [id] = useState(() => `bd-sketch-${++ids}`);
  // Nobody sees a hidden frame move; with reduced motion the parts are simply there.
  const [still] = useState(() => motionLevel() !== "full" || frameHidden());
  const long = screen.length > SKETCH_SHOWN;
  const shown = all || !long ? screen : screen.slice(0, SKETCH_SHOWN);
  return (
    <section class="bd-sketch" aria-labelledby={`${id}-h`} data-still={still ? "" : undefined}>
      <p id={`${id}-h`} class="bd-sketch-title"><Icon name={TRAIL_APP_ICON.canvas} size={12} /><span>{sketchTitle(screen.length)}</span></p>
      <ol id={`${id}-list`} class="bd-sketch-parts" aria-labelledby={`${id}-h`}>
        {shown.map((p, i) => (
          // The parts shown by "Show all" walk in from where the first ones stopped.
          <li key={`${i}-${p.k}-${p.t}`} class={`bd-sketch-part ${p.k}`} style={{ "--sk-i": all && long && i >= SKETCH_SHOWN ? i - SKETCH_SHOWN : i }}>
            <span class="sr-only">{SKETCH_PART_WORD[p.k]}: </span>
            <span class="bd-sketch-words" title={p.t}>{p.t}</span>
          </li>
        ))}
      </ol>
      {long && (
        <button type="button" class={linkButtonClass("muted", "inline", "hover", "bd-sketch-more")} aria-expanded={all} aria-controls={`${id}-list`}
          onClick={() => setAll((a) => !a)}>{all ? "Show fewer" : `Show all ${screen.length}`}</button>
      )}
    </section>
  );
}
