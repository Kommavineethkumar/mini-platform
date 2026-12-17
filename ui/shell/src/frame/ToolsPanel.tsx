// The side panel as the window's right column (state/toolsPanel.ts): the layout's "sidebar-panel" view at full height
// beside the stage, the way a design tool keeps its tools on the right. Its left edge resizes it (drag, or the arrow
// keys with the edge focused; a double click closes it). Closed, a small tab on the window's right edge brings it back.
// It keeps the `.sb-panel` class so the frame layer finds its box exactly as it does for the panel in the sidebar.
import { useRef } from "preact/hooks";
import { IconButton, formatShortcut } from "@mini/kit";
import { sidePanelOf } from "../state/layout";
import { dragging, layout, slotsOf, winW } from "../state/store";
import {
  TOOLS_KEY_STEP, TOOLS_MAX_W, TOOLS_MIN_W, clampToolsWidth, setToolsOpen, setToolsWidth, toolsPlace, toolsResizing, toolsWidth,
} from "../state/toolsPanel";
import { announce } from "../state/announce";
import { PaneHeader, ViewBody, dropHoverSignal } from "./Panes";
import { TOOLS_PANEL_SHORTCUT as TOOLS_SHORTCUT } from "./toolsCommands";


/** How wide the sidebar is drawn now, read from the shell (it knows rail, hidden and a slide in flight). */
function sidebarRoom(): number {
  const shell = document.querySelector<HTMLElement>(".shell");
  const raw = shell ? getComputedStyle(shell).getPropertyValue("--sbw") : "";
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : 0;
}

/** The width the column is drawn at: the remembered one, held inside what this window can give. */
export function toolsWidthNow(): number {
  return clampToolsWidth(toolsWidth.value, winW.value, sidebarRoom());
}

function Grip() {
  const start = useRef<{ x: number; w: number } | null>(null);
  const resize = (w: number) => setToolsWidth(w, winW.peek(), sidebarRoom());
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, w: toolsWidthNow() };
    toolsResizing.value = true;
  };
  const onPointerMove = (e: PointerEvent) => {
    const s = start.current;
    if (!s) return;
    // The column is on the window's right in every language (the shell's sides are physical), so it grows to the left.
    resize(s.w + (s.x - e.clientX));
  };
  const end = (e: PointerEvent) => {
    if (!start.current) return;
    start.current = null;
    toolsResizing.value = false;
    const el = e.currentTarget as HTMLElement;
    if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? TOOLS_KEY_STEP * 4 : TOOLS_KEY_STEP;
    const w = toolsWidthNow();
    let next: number | null = null;
    if (e.key === "ArrowLeft") next = w + step;
    else if (e.key === "ArrowRight") next = w - step;
    else if (e.key === "Home") next = TOOLS_MIN_W;
    else if (e.key === "End") next = TOOLS_MAX_W;
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); hide(); return; }
    if (next === null) return;
    e.preventDefault();
    resize(next);
  };
  const w = toolsWidthNow();
  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable window splitter with a value (WAI-ARIA separator), as the pane grips are; <hr> cannot take focus or keys.
    <div class="tools-grip" role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Resize side panel"
      aria-valuemin={TOOLS_MIN_W} aria-valuemax={TOOLS_MAX_W} aria-valuenow={w} aria-valuetext={`${w} pixels wide`}
      title="Drag to resize. Double-click to hide."
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onDblClick={hide} onKeyDown={onKeyDown} />
  );
}

function hide() {
  toolsResizing.value = false;
  setToolsOpen(false);
  announce("Side panel hidden.");
  // The tab that brings it back takes the keyboard, so hiding by key is never a dead end.
  queueMicrotask(() => document.querySelector<HTMLElement>(".tools-tab")?.focus());
}
function show() {
  setToolsOpen(true);
  announce("Side panel shown.");
}

/** The right column, or the tab that reopens it. Renders nothing when the panel lives in the sidebar or holds no view. */
export function ToolsPanel() {
  const place = toolsPlace.value;
  const it = sidePanelOf(layout.value);
  if (place === "left") return null;
  const drag = dragging.value ? layout.value.items.find((i) => i.id === dragging.value) : undefined;
  const canDrop = !!drag && slotsOf(drag).includes("sidebar-panel") && drag.slot !== "sidebar-panel";
  if (!it) {
    // Nothing is kept here yet: the column shows only as a place to drop a view that can live in it.
    return canDrop ? <div class={`zone tools-drop${dropHoverSignal.value === "side" ? " hot" : ""}`} data-drop="side" aria-hidden="true">Side panel</div> : null;
  }
  if (place === "collapsed") {
    return (
      <button type="button" class="tools-tab" aria-label="Show side panel" aria-expanded="false" title={`Show side panel (${formatShortcut(TOOLS_SHORTCUT)})`} onClick={show}>
        <span aria-hidden="true" />
      </button>
    );
  }
  return (
    <aside class="sb-panel tools-panel" data-pane={it.id} aria-label="Side panel">
      <Grip />
      <div class="tools-head">
        <PaneHeader item={it} compact />
        <IconButton icon="sidebar" size={14} label="Hide side panel" shortcut={TOOLS_SHORTCUT} onClick={hide} />
      </div>
      <div class="pbody"><ViewBody item={it} /></div>
      {canDrop && <div class={`zone${dropHoverSignal.value === "side" ? " hot" : ""}`} data-drop="side" style={{ position: "absolute", inset: 0 }} aria-hidden="true">Side panel</div>}
    </aside>
  );
}
