// Speaker notes while presenting (Labs, speakerNotes.ts): a strip above the presenter's bar with what to say over this
// slide, what comes next, and the pace. Only the person presenting sees it; people following along never do. Whether
// it is open is this device's own choice (`NOTES_SHOWN_KEY`), turned with N or the Notes button.
//
// The pace is the strip's own clock, restarted on each slide: how long this slide has been up against how long its
// notes take to say, as a thin line that fills and a few words. Over time it turns a calm warning tone, never red and
// never moving, so a glance tells the presenter to wrap up without pulling their eye. The time still to say, for this
// slide and the ones after it, sits at the end: the talk's length as it goes, not just as it was planned.
import { useEffect, useRef, useState } from "preact/hooks";
import { SETTLE_SM, useSettle } from "@mini/kit";
import type { ShapeId } from "./model";
import { aboutWords, paceOf, sayingSeconds } from "./speakerNotes";
import "./speakerNotes.css";

export interface PresenterNotesProps {
  /** The slide showing, and the slides after it in the order they will show. */
  slide: ShapeId;
  after: readonly ShapeId[];
  notes: (id: ShapeId) => string;
  name: (id: ShapeId) => string;
  /** The clock, in ms; `Date.now` unless a test gives one. */
  now?: () => number;
}

/** How often the pace line updates. */
export const PACE_TICK_MS = 1000;

export function PresenterNotes({ slide, after, notes, name, now = Date.now }: PresenterNotesProps) {
  const [since, setSince] = useState(now);
  const [at, setAt] = useState(now);
  // A new slide starts its own clock.
  useEffect(() => { const t = now(); setSince(t); setAt(t); }, [slide]);
  useEffect(() => {
    const tick = setInterval(() => setAt(now()), PACE_TICK_MS);
    return () => clearInterval(tick);
  }, []);
  const say = useRef<HTMLDivElement>(null);
  useSettle(say, slide, SETTLE_SM);
  const text = notes(slide);
  const planned = sayingSeconds(text);
  const pace = paceOf((at - since) / 1000, planned);
  const next = after[0];
  const left = planned + after.reduce((sum, id) => sum + sayingSeconds(notes(id)), 0);
  return (
    <aside class="canvas-notes-strip" aria-label="Speaker notes" data-over={pace.over ? "" : undefined}>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
      {/* biome-ignore lint/a11y/useSemanticElements: a named box to scroll, not a section of the page */}
      <div ref={say} class="canvas-notes-say" role="group" aria-label="What to say" tabIndex={0}>
        {text ? text.split("\n").map((line, i) => <p key={i}>{line || "\u00a0"}</p>)
          : <p class="canvas-notes-none">No notes for this slide.</p>}
      </div>
      <div class="canvas-notes-foot">
        <span class="canvas-notes-pace num">
          {planned > 0 && <span class="canvas-notes-line" aria-hidden="true"><span style={{ inlineSize: `${Math.min(1, pace.part) * 100}%` }} /></span>}
          <span>{pace.words}</span>
        </span>
        <span class="canvas-notes-next">{next ? `Next: ${name(next)}` : "Last slide"}</span>
        {left > 0 && <span class="canvas-notes-left">{`${aboutWords(left).replace(/^a/, "A")} left to say`}</span>}
      </div>
    </aside>
  );
}
