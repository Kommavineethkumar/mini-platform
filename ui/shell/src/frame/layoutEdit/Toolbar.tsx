// The floating toolbar, bottom centre, clear of the top bar (which is itself editable). While picking it is the scope bar
// (Entire Mini · Pane · Area, Cancel, Edit); while editing: the scope chip with its popover, Ghost | Skeleton, Undo/Redo, the unsaved
// count, Reset all, Cancel and Save…. It is never a region and ignores overrides.
import { useEffect, useRef, useState } from "preact/hooks";
import { formatShortcut, useLeaving, useExit } from "@mini/kit";
import type { Scope } from "@mini/types/layoutEdit";
import { rectsIntersect } from "@mini/types/layoutEdit";
import { activeLabel, layout } from "../../state/store";
import { BROWSER_APP } from "../../state/layoutEditSites";
import {
  canConfirmScope, pageCovers, pageEditing, canRedoDraft, canUndoDraft, cancelScope, confirmScope, editMode, redoDraft, requestExit, rescope, rescoping, resetAll, saveOpen, scope,
  setEditMode, setScope, undoDraft, unsaved,
} from "../../state/layoutEdit";
import { EdIcon } from "./icons";
import { SCOPE_ICON, defaultArea, labelFor, paneElement } from "./ScopeOverlay";

/** A Browser pane lies in an Entire Mini or Area scope: its web page is not edited there (it stays under occlusion, PHASE3.md). */
export function browserPaneInScope(s: Scope): boolean {
  if (s.kind === "pane") return false;
  return layout.value.items.some((i) => {
    if (i.appId !== BROWSER_APP || i.slot === "sidebar-panel") return false;
    if (s.kind === "all") return true;
    const el = paneElement(i.id);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return rectsIntersect(s.rect, { x: r.left, y: r.top, w: r.width, h: r.height });
  });
}
export const PAGE_HINT = "Web pages can't be edited in this scope. Pick the page's pane.";

const SCOPES: [Scope["kind"], string, string][] = [
  ["all", "Entire Mini", "Sidebar, top bar, every pane and the dock"],
  ["pane", "Pane", "One pane, the sidebar or the top bar"],
  ["area", "Area", "Everything a rectangle touches"],
];
const scopeOf = (k: Scope["kind"]): Scope => (k === "all" ? { kind: "all" } : k === "pane" ? { kind: "pane", itemId: "" } : defaultArea());

/** Arrow keys move within a radio group (one tab stop). */
function radioKeys(e: KeyboardEvent, i: number, n: number, pick: (j: number) => void) {
  const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
  if (!d) return;
  e.preventDefault();
  const j = (i + d + n) % n;
  pick(j);
  ((e.currentTarget as HTMLElement).parentElement?.children[j] as HTMLElement | undefined)?.focus();
}

export function ScopeBar() {
  const s = scope.value;
  const label = labelFor(s);
  const hint = browserPaneInScope(s) ? PAGE_HINT
    : s.kind === "all" ? "Sidebar, top bar, every pane and the dock" : s.kind === "pane" ? (s.itemId ? label : "Click a pane, the sidebar or the top bar") : "Drag to draw · regions it touches are editable";
  const i = SCOPES.findIndex(([k]) => k === s.kind);
  const bar = useRef<HTMLDivElement>(null);
  useExit(bar);
  // Focus comes here (out of an app's frame or off the top-band button), so Enter and Esc reach the scope bar.
  useEffect(() => { bar.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus(); }, []);
  return (
    <div ref={bar} class="ed-ui ed-mat ed-toolbar" data-mle-ui="" role="toolbar" aria-label="Choose what to edit">
      <div class="ed-scopebar" role="radiogroup" aria-label="Edit scope">
        {SCOPES.map(([k, t], j) => (
          <button key={k} type="button" role="radio" aria-checked={k === s.kind} tabIndex={j === i ? 0 : -1} title={t}
            onClick={() => { if (k !== s.kind) setScope(scopeOf(k)); }} onKeyDown={(e) => radioKeys(e as unknown as KeyboardEvent, j, SCOPES.length, (x) => setScope(scopeOf(SCOPES[x]![0])))}>
            <EdIcon name={SCOPE_ICON[k]} size={18} /><span>{t}</span>
          </button>
        ))}
      </div>
      <span class="div" />
      <span class="ed-hint" aria-live="polite">{hint}</span>
      <span class="div" />
      <button type="button" class="ed-btn" onClick={cancelScope}>Cancel <span class="kbd-k">esc</span></button>
      <button type="button" class="ed-btn primary" disabled={!canConfirmScope.value} onClick={confirmScope} title="Enter">{rescoping.value ? "Done" : "Edit"}</button>
    </div>
  );
}

export function EditToolbar() {
  const s = scope.value;
  const [pop, setPop] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  const n = unsaved.value.length;
  const mode = editMode.value;
  const choose = (k: Scope["kind"]) => {
    setPop(false);
    if (k === "all") { setScope({ kind: "all" }); chip.current?.focus(); }
    else rescope(scopeOf(k));
  };
  const i = SCOPES.findIndex(([k]) => k === s.kind);
  useEffect(() => { if (!document.activeElement || document.activeElement === document.body) chip.current?.focus(); }, []);
  // Editing a web page live: the toolbar sits in the top band, clear of the page (a native page draws above the shell's HTML), and its
  // menu, which opens over the page, takes occlusion while open.
  const inBand = pageEditing.value;
  const bar = useLeaving<HTMLDivElement>();
  useEffect(() => {
    if (!pop || !inBand) return;
    pageCovers.value += 1;
    return () => { pageCovers.value -= 1; };
  }, [pop, inBand]);
  return (
    <div ref={bar} class={`ed-ui ed-mat ed-toolbar${inBand ? " in-band" : ""}`} data-mle-ui="" role="toolbar" aria-label="Layout editor">
      <span class="ed-scopewrap">
        <button ref={chip} type="button" class="ed-scope" aria-haspopup="true" aria-expanded={pop} title="Change what you're editing" onClick={() => setPop(!pop)}>
          <EdIcon name={SCOPE_ICON[s.kind]} size={15} /><b>{labelFor(s)}</b><span class="k">· {activeLabel.value.workspace}</span><EdIcon name="chevd" size={15} />
        </button>
        {pop && (
          <div class="ed-pop ed-mat" role="radiogroup" aria-label="Edit scope" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setPop(false); chip.current?.focus(); } }}>
            {SCOPES.map(([k, t, d], j) => (
              <button key={k} type="button" role="radio" aria-checked={k === s.kind} tabIndex={j === i ? 0 : -1} ref={(el) => { if (el && j === i) queueMicrotask(() => el.focus()); }}
                onClick={() => choose(k)} onKeyDown={(e) => radioKeys(e as unknown as KeyboardEvent, j, SCOPES.length, () => {})}>
                <EdIcon name={SCOPE_ICON[k]} size={18} /><span><b>{t}</b><small>{d}</small></span>{k === s.kind && <EdIcon name="check" size={15} />}
              </button>
            ))}
            <div class="ft">Your edits are kept when the scope changes.</div>
          </div>
        )}
      </span>
      <span class="div" />
      <div class="ed-seg" role="group" aria-label="Edit view">
        <button type="button" aria-pressed={mode === "ghost"} onClick={() => setEditMode("ghost")}><span class="sw" />Ghost</button>
        <button type="button" aria-pressed={mode === "skeleton"} onClick={() => setEditMode("skeleton")}><span class="sw sk" />Skeleton</button>
      </div>
      <span class="div" />
      <button type="button" class="ed-ib" aria-label="Undo" title={`Undo (${formatShortcut("Mod+Z")})`} disabled={!canUndoDraft.value} onClick={undoDraft}><EdIcon name="undo" /></button>
      <button type="button" class="ed-ib" aria-label="Redo" title={`Redo (${formatShortcut("Mod+Shift+Z")})`} disabled={!canRedoDraft.value} onClick={redoDraft}><EdIcon name="redo" /></button>
      {browserPaneInScope(s) && <span class="ed-hint" title={PAGE_HINT}>{PAGE_HINT}</span>}
      <span class={`ed-dirty${n ? " on" : ""}`} role="status"><span class="d" aria-hidden="true" /><span>{n ? `${n} unsaved` : "No changes"}</span></span>
      <span class="div" />
      <button type="button" class="ed-btn ghost" onClick={resetAll}>Reset all</button>
      <button type="button" class="ed-btn" onClick={requestExit}>Cancel</button>
      <button type="button" class="ed-btn primary" aria-haspopup="dialog" onClick={() => { saveOpen.value = true; }}>Save…</button>
    </div>
  );
}
