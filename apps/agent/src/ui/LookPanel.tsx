// The look, changed where it is seen: an Appearance panel off the top bar, and a drag handle on the edge of each side
// column. Both write the app's `look*` settings (ui/look.ts), so Settings and this panel always agree.
import { useFocusScope } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { DEFAULT_LOOK, LOOK_ACCENTS, LOOK_BACKDROPS, LOOK_COLUMNS, LOOK_DENSITIES, LOOK_DICTATION, LOOK_MESSAGES, LOOK_SIDES, LOOK_STEPS, LOOK_WIDTHS, type Look, type LookColumn, clampColumn } from "../core/look";
import { type LookMini, defaultLookPatch, lookColumnWidth, openThemeSettings, previewColumn, saveLook, useLook } from "./look";

type Choice = Exclude<keyof Look, "listWidth" | "inspectorWidth">;
const CHOICES: { field: Choice; key: string; title: string; options: readonly string[] }[] = [
  { field: "backdrop", key: "lookBackdrop", title: "Backdrop", options: LOOK_BACKDROPS },
  { field: "accent", key: "lookAccent", title: "Accent", options: LOOK_ACCENTS },
  { field: "width", key: "lookWidth", title: "Conversation width", options: LOOK_WIDTHS },
  { field: "density", key: "lookDensity", title: "Density", options: LOOK_DENSITIES },
  { field: "messages", key: "lookMessages", title: "Your messages", options: LOOK_MESSAGES },
  { field: "side", key: "lookSide", title: "Chat list side", options: LOOK_SIDES },
  { field: "steps", key: "lookSteps", title: "Tool steps", options: LOOK_STEPS },
  { field: "dictation", key: "lookDictation", title: "Dictation", options: LOOK_DICTATION },
];
const name = (v: string) => v[0].toUpperCase() + v.slice(1);

export function LookPanel({ mini, onClose }: { mini: LookMini; onClose: () => void }) {
  const look = useLook();
  const ref = useRef<HTMLDivElement>(null);
  // Tab goes round in it: past its end it left the pane, with the panel still open and Escape no longer heard.
  useFocusScope(ref, { trap: true, autofocus: false, restore: false });
  const opener = useRef<HTMLElement>();
  useLayoutEffect(() => {
    const from = document.activeElement;
    if (from instanceof HTMLElement && from !== document.body) opener.current = from;
    ref.current?.focus();
  }, []);
  useEffect(() => {
    const out = (e: Event) => {
      const t = e.target as Element | null;
      if (ref.current?.contains(t) || t?.closest?.('[aria-label="Appearance"]')) return;
      onClose();
    };
    document.addEventListener("pointerdown", out, true);
    return () => document.removeEventListener("pointerdown", out, true);
  }, [onClose]);
  const isDefault = CHOICES.every((ch) => look[ch.field] === DEFAULT_LOOK[ch.field]) && look.listWidth === DEFAULT_LOOK.listWidth && look.inspectorWidth === DEFAULT_LOOK.inspectorWidth;
  return (
    <div ref={ref} class="ag-look-pop" role="dialog" aria-label="Appearance" tabIndex={-1} onKeyDown={(e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
      if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
    }}>
      {CHOICES.map((ch) => (
        <fieldset key={ch.key} class="ag-look-row">
          <legend class="ag-look-title">{ch.title}</legend>
          <span class="ag-look-seg">
            {ch.options.map((o) => (
              <button key={o} type="button" aria-pressed={look[ch.field] === o} data-look={`${ch.field}:${o}`} onClick={() => saveLook(mini, { [ch.key]: o })}>
                {ch.field === "accent" && <i class="ag-look-dot" data-accent={o} aria-hidden="true" />}{name(o)}
              </button>
            ))}
          </span>
        </fieldset>
      ))}
      <div class="ag-look-foot">
        <span>Drag the edge of the chat list or the details to resize it.</span>
        <span class="ag-look-acts">
          {typeof mini.ui?.openView === "function" && (
            <button type="button" class="ag-look-reset" title="Light or dark, text size and transparency are set in Mini's Settings, for every app" onClick={() => { if (openThemeSettings(mini)) onClose(); }}>Theme and text size</button>
          )}
          <button type="button" class="ag-look-reset" disabled={isDefault} onClick={() => saveLook(mini, defaultLookPatch())}>Reset</button>
        </span>
      </div>
    </div>
  );
}

const STEP = 16;

/** The edge between a side column and the chat: drag, arrow keys, or double-click for the default width. */
export function ColumnResizer({ mini, col }: { mini: LookMini; col: LookColumn }) {
  const look = useLook();
  const spec = LOOK_COLUMNS[col];
  const width = col === "list" ? look.listWidth : look.inspectorWidth;
  // The list grows towards the chat: rightwards when it is on the left. The inspector sits on the other side.
  const dir = (col === "list") === (look.side === "left") ? 1 : -1;
  const drag = useRef<{ pointerId: number; x: number; from: number; now: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const save = (w: number) => saveLook(mini, { [spec.key]: clampColumn(col, w) });
  const end = (e: PointerEvent, commit: boolean) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
    (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);
    if (!commit) previewColumn(col, width);
    else if (d.now !== d.from) save(d.now);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable, valued separator is the ARIA window-splitter pattern; <hr> cannot be one
    <div
      class={`ag-resizer${dragging ? " dragging" : ""}`} role="separator" tabIndex={0} aria-orientation="vertical"
      aria-label={col === "list" ? "Resize chat list" : "Resize inspector"} aria-valuemin={spec.min} aria-valuemax={spec.max} aria-valuenow={width}
      title="Drag to resize. Double-click to reset."
      onPointerDown={(e) => {
        if (e.button !== 0 || drag.current) return;
        e.preventDefault();
        (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
        drag.current = { pointerId: e.pointerId, x: e.clientX, from: width, now: width };
        setDragging(true);
      }}
      onPointerMove={(e) => { const d = drag.current; if (d?.pointerId === e.pointerId) d.now = previewColumn(col, d.from + (e.clientX - d.x) * dir); }}
      onPointerUp={(e) => end(e, true)} onPointerCancel={(e) => end(e, false)}
      onDblClick={() => save(spec.default)}
      onKeyDown={(e) => {
        const latest = lookColumnWidth(col);
        const to = e.key === "ArrowRight" ? latest + STEP * dir : e.key === "ArrowLeft" ? latest - STEP * dir : e.key === "Home" ? spec.min : e.key === "End" ? spec.max : null;
        if (to === null) return;
        e.preventDefault();
        save(to);
      }}
    />
  );
}
