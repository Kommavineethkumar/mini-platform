// The sketch beside the app (Trail, Labs: Builder `labsTrail`, no switch of its own; docs/design/trail.md "The sketch beside the
// app"). An app made from a sketch drawn on a board gets one quiet "Sketch" toggle in the preview's own bar. It opens a narrow
// panel beside the live app that lists the sketch part for part, in page order, against what the app has now
// (core/sketchDiff.ts):
//
//   4 of 6 sketched parts are in the app; 1 has other words.
//   Tally                              Heading · In the app
//   Sketch: Log in · App: Sign in      Button · Other words in the app
//   Export                             Button · Not in the app yet      Add it
//   Delete                             Button · Added in the app
//
// A row the app has outlines that part in the preview while it is under the pointer or has the focus (Point at the part, the
// same `pointAt` the notes list uses), and the outline goes when it leaves. A part not in the app yet has one action, Add it,
// which puts the same request the "From the sketch" note's Add them makes, for that one part, in the chat box (it never sends).
// Escape or Close shuts the panel and gives the focus back to the toggle. The panel fades and slides in over 140 ms, opacity and
// transform only; with reduced motion (Settings, else the system), or in a hidden frame, it simply appears.
//
// No sketch, an empty one, or the lab off: no toggle and no panel. Nothing here reads or keeps anything: the sketch is the one
// Builder already keeps, the parts the ones the preview already has.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { WorkScreenKind, WorkScreenPart } from "@mini/sdk";
import { frameHidden, Icon, IconButton, linkButtonClass, motionLevel, TRAIL_APP_ICON } from "@mini/kit";
import { SKETCH_PART_WORD } from "../core/arrivedSketch";
import { ADD_IT_WORDS, addItRequest, rowAppWords, rowMeta, rowWords, sketchDiff, sketchSummary, type SketchRow } from "../core/sketchDiff";
import { usePanelLeaves } from "./motion";
import "./SketchBeside.css";

export const SKETCH_TOGGLE_WORDS = "Sketch";
export const SKETCH_PANEL_TITLE = "The sketch";
/** What the panel says when there is nothing to list: no part with words in the sketch or in the app. */
export const SKETCH_EMPTY_WORDS = "There are no parts with words to compare in the sketch or the app.";
const PANEL_ID = "bd-sb-panel";
const TITLE_ID = "bd-sb-title";

export interface UseSketchBeside {
  /** The lab is on and the working screen shows a built app. Off: nothing is worked out and nothing shows. */
  on: boolean;
  /** The sketch the open app was made from (core/arrivedSketch.ts `sketchFor(...).screen`), else null. */
  sketch: readonly WorkScreenPart[] | null | undefined;
  /** The app's parts in page order as the preview has them now (`partsOf`), else null. */
  parts: readonly { kind: WorkScreenKind; text: string }[] | null;
  /** The open app; the panel closes when another opens. */
  project?: string | null;
  /** Outline a part of the app in the preview by its words, or take the outline away (null). */
  onPoint: (words: string | null) => void;
  /** Put a request in the chat box. */
  onAdd: (ask: string) => void;
}

/** The toggle for the preview's bar and, while open, the panel to show beside the app; null when there is no sketch to show. */
export function useSketchBeside(o: UseSketchBeside): { toggle: ComponentChildren; panel: ComponentChildren | null } | null {
  const diff = useMemo(
    () => (o.on && o.sketch?.length && o.parts ? sketchDiff(o.sketch, o.parts.map((p) => ({ k: p.kind, t: p.text }))) : null),
    [o.on, o.sketch, o.parts],
  );
  const [open, setOpen] = useState<{ still: boolean } | null>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null), leaves = usePanelLeaves(panelRef);
  const onPoint = useRef(o.onPoint);
  onPoint.current = o.onPoint;

  // The words this panel asked the preview to outline, so it only ever takes away its own outline.
  const pointed = useRef<string | null>(null);
  const point = (words: string | null) => {
    if (words === pointed.current) return;
    pointed.current = words;
    onPoint.current(words);
  };
  const unpoint = (words: string) => { if (pointed.current === words) point(null); };

  const shown = Boolean(open && diff);
  // Another app, or no sketch any more: the panel closes.
  useEffect(() => { setOpen(null); }, [o.project]);
  // An outline whose part has left the app, or a closed panel, goes.
  useEffect(() => {
    const w = pointed.current;
    if (w !== null && (!shown || !diff?.rows.some((r) => rowAppWords(r) === w))) point(null);
  }, [shown, diff]);
  useEffect(() => () => { if (pointed.current !== null) onPoint.current(null); }, []);
  // Opened, the focus moves into the panel, so the keyboard and a screen reader start where the sketch is.
  useEffect(() => { if (shown) panelRef.current?.focus({ preventScroll: true }); }, [shown]);

  if (!diff) return null;
  const close = () => { setOpen(null); point(null); toggleRef.current?.focus({ preventScroll: true }); };
  const toggle = (
    <button type="button" ref={toggleRef} class="btn sm bd-sb-toggle" aria-expanded={shown} aria-controls={shown ? PANEL_ID : undefined}
      title={shown ? "Hide the sketch (Esc)" : "See the sketch this app was made from beside it"}
      onClick={() => { if (shown) close(); else setOpen({ still: motionLevel() !== "full" || frameHidden() }); }}>
      <Icon name={TRAIL_APP_ICON.canvas} size={14} />{SKETCH_TOGGLE_WORDS}
    </button>
  );
  if (!shown || !open) return { toggle, panel: null };

  const row = (r: SketchRow) => {
    const words = rowAppWords(r);
    const ask = addItRequest(diff, r);
    const inner = <>
      <span class="bd-sb-words" title={rowWords(r)}>{rowWords(r)}</span>
      <span class="bd-sb-meta">{rowMeta(r)}</span>
    </>;
    return (
      <li key={`${r.state}-${"at" in r ? r.at : `a${r.appAt}`}`} class={`bd-sb-row ${r.state}`}
        {...(words ? {
          onPointerEnter: () => point(words), onPointerLeave: () => unpoint(words), onFocusIn: () => point(words),
          onFocusOut: (e: FocusEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) unpoint(words); },
        } : {})}>
        {words
          ? <button type="button" class="bd-sb-part" title="Outline it in the app" onClick={() => point(words)}>{inner}</button>
          : <span class="bd-sb-part">{inner}</span>}
        {ask && (
          <button type="button" class={linkButtonClass("accent", "inline", "hover", "bd-sb-add")}
            aria-label={`${ADD_IT_WORDS}: ${SKETCH_PART_WORD[r.k]} “${"sketch" in r ? r.sketch : ""}”`} onClick={() => o.onAdd(ask)}>{ADD_IT_WORDS}</button>
        )}
      </li>
    );
  };
  const sketched = diff.rows.filter((r) => r.state !== "added");
  const added = diff.rows.filter((r) => r.state === "added");
  const panel = (
    <aside id={PANEL_ID} ref={leaves} class="bd-sb" aria-labelledby={TITLE_ID} tabIndex={-1} data-still={open.still ? "" : undefined}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } }}>
      <div class="bd-sb-head">
        <h3 id={TITLE_ID} class="bd-sb-title"><Icon name={TRAIL_APP_ICON.canvas} size={12} /><span>{SKETCH_PANEL_TITLE}</span></h3>
        <IconButton icon="x" size={12} label="Close the sketch" onClick={close} />
      </div>
      {sketched.length + added.length === 0
        ? <p class="bd-sb-empty">{SKETCH_EMPTY_WORDS}</p>
        : <p class="bd-sb-sum">{sketchSummary(diff)}</p>}
      {sketched.length > 0 && <ol class="bd-sb-list" aria-label="Sketched parts">{sketched.map(row)}</ol>}
      {added.length > 0 && <ol class="bd-sb-list" aria-label="Added in the app">{added.map(row)}</ol>}
    </aside>
  );
  return { toggle, panel };
}
