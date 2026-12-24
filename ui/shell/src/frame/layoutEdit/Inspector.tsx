// The inspector: the selected region's numbers. Floating at the right of the stage or docked to the window's edge (the person's choice,
// remembered on this device). A shell region is measured from the shell's DOM; an app's region comes from its runtime (`RegionInfo`),
// with the draft's values on top so an edit shows at once. Numbers are typed or scrubbed (drag the letter: 1 px per 2 px, ⇧ ×10).
import { Fragment } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { formatShortcut, useLeaving } from "@mini/kit";
import { LIMITS, patchOverride, type RegionInfo, type RegionOverride } from "@mini/types/layoutEdit";
import {
  TOPBAR_ACTION_PREFIX, lockedKeys, canHideShell, draft, hooks, overrideOf, pageEditing, scope, sendPatch, targetOf, inspectorDock, patchRegion, preview, resetRegion, selection, setInspectorDock, toggleHidden,
  type Selection,
} from "../../state/layoutEdit";
import { EdIcon } from "./icons";
import { chain, isContainer, labelOf, measure } from "./shellRegions";
import { moveShell, selectShell, selectedEl } from "./ShellEditor";
import { paneElement } from "./ScopeOverlay";

const INSP_W = 288;
/** Beside the edited Browser pane, on the side with room (a native page draws above the shell, so the inspector must not cover it). */
function besidePane(itemId: string): Record<string, string | number> | null {
  const el = paneElement(itemId);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const W = window.innerWidth;
  const right = W - r.right, left = r.left;
  const x = right >= INSP_W + 16 ? r.right + 8 : left >= INSP_W + 16 ? r.left - INSP_W - 8 : right >= left ? W - INSP_W - 4 : 4;
  return { left: x, right: "auto", top: Math.max(8, r.top), maxHeight: `calc(100 * var(--dvh) - ${Math.round(Math.max(8, r.top)) + 12}px)` };
}

type Key = "w" | "h" | "pt" | "pr" | "pb" | "pl" | "mt" | "mr" | "mb" | "ml" | "gap" | "border" | "radius";
const SIDE: Record<string, ["padding" | "margin", "t" | "r" | "b" | "l"]> = { pt: ["padding", "t"], pr: ["padding", "r"], pb: ["padding", "b"], pl: ["padding", "l"], mt: ["margin", "t"], mr: ["margin", "r"], mb: ["margin", "b"], ml: ["margin", "l"] };
const NAMES: Record<Key, string> = { w: "Width", h: "Height", pt: "Padding top", pr: "Padding right", pb: "Padding bottom", pl: "Padding left", mt: "Margin top", mr: "Margin right", mb: "Margin bottom", ml: "Margin left", gap: "Gap", border: "Border", radius: "Radius" };
function patchOf(k: Key, n: number): Record<string, unknown> {
  if (k === "w") return { width: n };
  if (k === "h") return { height: n };
  if (k in SIDE) { const [p, s] = SIDE[k]!; return { [p]: { [s]: n } }; }
  return { [k]: n };
}
const range = (k: Key): [number, number] => (k === "w" || k === "h" ? [LIMITS.size.min, LIMITS.size.max] : k.startsWith("m") ? [LIMITS.margin.min, LIMITS.margin.max] : k === "gap" ? [0, LIMITS.gap.max] : k === "border" ? [0, LIMITS.border.max] : k === "radius" ? [0, LIMITS.radius.max] : [0, LIMITS.space.max]);

function valueOf(info: RegionInfo, ov: RegionOverride | undefined, k: Key): number {
  const r = (n: number) => Math.round(n);
  switch (k) {
    case "w": return r(ov?.width ?? info.box.w);
    case "h": return r(ov?.height ?? info.box.h);
    case "gap": return r(ov?.gap ?? info.gap);
    case "border": return r(ov?.border ?? info.border);
    case "radius": return r(ov?.radius ?? info.radius);
    default: { const [p, s] = SIDE[k]!; return r(ov?.[p]?.[s] ?? info[p][s]); }
  }
}

/** Apply one edit to the selection (`live`: a scrub in progress, shown but not yet an undo step). */
function apply(sel: Selection, patch: Record<string, unknown>, live = false) {
  const id = sel.region.id;
  if (sel.owner === "shell") {
    if (live) { preview.value = { id, ov: patchOverride(draft.peek()?.store.shell[id], patch) }; return; }
    preview.value = null;
    patchRegion({ owner: "shell" }, id, patch);
    const el = selectedEl.peek();
    if (el) queueMicrotask(() => selectShell(el));
    return;
  }
  if (live) return;
  if (patchRegion(targetOf(sel), id, patch)) sendPatch(sel, patch);
}

function Num({ k, label, value, disabled, sel }: { k: Key; label: string; value: number; disabled?: boolean; sel: Selection }) {
  const [lo, hi] = range(k);
  const scrub = useRef<{ x: number; start: number; last: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // The measured value changes after an edit: show it, unless the person is typing in this field.
  useEffect(() => { const el = input.current; if (el && document.activeElement !== el && !scrub.current) el.value = String(value); }, [value]);
  const commitText = (e: Event) => {
    const t = e.currentTarget as HTMLInputElement;
    const n = parseFloat(t.value);
    if (!Number.isFinite(n)) { t.value = String(value); return; }
    const v = Math.max(lo, Math.min(hi, Math.round(n)));
    t.value = String(v);
    if (v !== value) apply(sel, patchOf(k, v));
  };
  const down = (e: PointerEvent) => {
    if (disabled) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    scrub.current = { x: e.clientX, start: value, last: value };
    el.classList.add("on");
    const input = el.nextElementSibling as HTMLInputElement | null;
    const mv = (ev: PointerEvent) => {
      const s = scrub.current; if (!s) return;
      const v = Math.max(lo, Math.min(hi, s.start + Math.round((ev.clientX - s.x) / 2) * (ev.shiftKey ? 10 : 1)));
      if (v === s.last) return;
      s.last = v;
      if (input) input.value = String(v);
      apply(sel, patchOf(k, v), true);
    };
    const up = () => {
      window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up);
      el.classList.remove("on");
      const s = scrub.current; scrub.current = null;
      if (s && s.last !== s.start) apply(sel, patchOf(k, s.last)); else preview.value = null;
    };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
  };
  return (
    <label class={`ed-num${disabled ? " off" : ""}`}>
      <span class="k" title={disabled ? undefined : "Drag to scrub"} aria-hidden="true" onPointerDown={down as never}>{label}</span>
      <input ref={input} key={`${sel.region.id}:${k}`} defaultValue={String(value)} inputMode="numeric" aria-label={NAMES[k]} disabled={disabled}
        onChange={commitText} onKeyDown={(e) => {
          if (e.key === "Enter") { (e.currentTarget as HTMLInputElement).blur(); e.stopPropagation(); }
          else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const t = e.currentTarget as HTMLInputElement;
            const v = Math.max(lo, Math.min(hi, (parseFloat(t.value) || 0) + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1)));
            t.value = String(v); apply(sel, patchOf(k, v));
          } else if (e.key === "Escape") { (e.currentTarget as HTMLInputElement).value = String(value); }
          else e.stopPropagation();
        }} />
    </label>
  );
}

function Empty() {
  return (
    <div class="empty">
      <b>Select a region</b>
      Click anything inside the scope: the sidebar, the top bar, a pane header, or a block inside an app. Hover shows what you would select.
      <ul>
        <li><span>Select what Tab is on</span><span class="kbd-k">Enter</span></li>
        <li><span>Select parent</span><span class="kbd-k">Esc</span></li>
        <li><span>Hide region</span><span class="kbd-k">Delete</span></li>
        <li><span>Undo</span><span class="kbd-k">{formatShortcut("Mod+Z")}</span></li>
      </ul>
    </div>
  );
}

export function Inspector() {
  const leaving = useLeaving<HTMLElement>();
  const dock = inspectorDock.value;
  const sel = selection.value;
  const d = draft.value;
  void preview.value;
  const el = sel?.owner === "shell" ? selectedEl.value : null;
  const info: RegionInfo | null = sel ? (sel.owner === "shell" && el?.isConnected ? measure(el) : sel.region) : null;
  const ov: RegionOverride | undefined = sel?.owner === "shell" && el?.isConnected ? undefined : overrideOf(d, sel);
  const topbar = sel?.owner === "shell" && sel.region.id.startsWith(TOPBAR_ACTION_PREFIX);
  const locked = sel?.owner === "shell" ? lockedKeys(sel.region.id) : [];
  const owned = locked.includes("width");
  const noMargin = locked.includes("margin");
  const hiddenNow = !!overrideOf(d, sel)?.hidden;
  const hideOk = !sel || (sel.owner !== "shell" ? info?.hideable !== false : topbar || canHideShell(sel.region.id));
  const canMove = sel?.owner === "shell" ? !!el && (topbar || measure(el).reorderable) : !!info?.reorderable;
  const hasGap = sel?.owner === "shell" ? !!el && isContainer(el) : info?.gapable !== false;
  const bold = ov?.bold ?? info?.bold ?? false;
  const edited = !!overrideOf(d, sel);
  const crumbs = sel?.owner === "shell" && el ? chain(el) : [];
  const move = (delta: -1 | 1) => {
    if (!sel) return;
    if (sel.owner === "shell") { if (el) moveShell(el, delta); return; }
    const cur = overrideOf(d ?? null, sel)?.order ?? 0;
    apply(sel, { order: cur + delta });
  };
  return (
    <aside ref={leaving} class={`ed-ui ed-mat ed-insp ${pageEditing.value ? "floating beside" : dock}`} data-mle-ui="" aria-label="Inspector"
      style={pageEditing.value && scope.value.kind === "pane" ? besidePane(scope.value.itemId) ?? undefined : undefined}>
      <div class="hd">
        <div style={{ flex: 1, minWidth: 0 }}>
          {sel && info ? (
            <>
              <div class="crumb">
                {crumbs.length > 1 ? crumbs.map((c, i) => (
                  <Fragment key={i}>{i > 0 && <span class="s" aria-hidden="true">›</span>}<button type="button" aria-current={c === el ? "true" : undefined} onClick={() => selectShell(c)}>{labelOf(c)}</button></Fragment>
                )) : sel.owner !== "shell" && info.path.length > 1 ? info.path.map((p, i) => <Fragment key={i}>{i > 0 && <span class="s" aria-hidden="true">›</span>}<span>{p}</span></Fragment>) : <span>{info.label}</span>}
              </div>
              <div class="scope">
                <span class={`own${sel.owner !== "shell" ? " app" : ""}`} title="Owner">{sel.owner === "app" ? info.owner : sel.owner === "site" ? sel.site : topbar ? "Top-bar action" : "Shell"}</span>
                {sel.owner === "app" ? "App content, edited through its layout runtime" : sel.owner === "site" ? "Web page in this browser pane, saved for the whole site" : topbar ? "Hides and moves through the app's top-bar settings" : "Shell chrome"}
              </div>
            </>
          ) : <b style={{ fontWeight: "var(--fw-semibold)" }}>Inspector</b>}
        </div>
        {sel && <button type="button" class="ed-ib" aria-label="Select parent" title="Select parent (Esc)" onClick={() => { if (!hooks.selectParent()) { if (sel.owner !== "shell") hooks.select(sel.itemId, null, sel.owner === "site"); selection.value = null; } }}><EdIcon name="parent" /></button>}
        <button type="button" class="ed-ib" aria-label={dock === "floating" ? "Dock the inspector" : "Float the inspector"} title={dock === "floating" ? "Dock to the side" : "Float over the stage"}
          onClick={() => setInspectorDock(dock === "floating" ? "docked" : "floating")}><EdIcon name={dock === "floating" ? "dock" : "float"} /></button>
      </div>
      {!sel || !info ? <Empty /> : (
        <>
          {!topbar && (
            <>
              <fieldset class="sec"><legend class="t">Size</legend>
                <div class="ed-grid">
                  <Num sel={sel} k="w" label="W" value={valueOf(info, ov, "w")} disabled={owned} />
                  <Num sel={sel} k="h" label="H" value={valueOf(info, ov, "h")} disabled={owned} />
                </div>
                {owned && <div style={{ color: "var(--muted)", fontSize: "var(--fs-meta)", marginTop: "var(--sp-1)" }}>{noMargin ? "The top bar keeps its size and place, so the layout button always stays in reach." : "Its size follows the window's layout: drag the sidebar or pane grips."}</div>}
              </fieldset>
              <fieldset class="sec"><legend class="t">Spacing</legend>
                <div class="ed-row"><span class="lab">Padding</span><div class="ed-grid g4">{(["pt", "pr", "pb", "pl"] as const).map((k) => <Num key={k} sel={sel} k={k} label={k[1]!.toUpperCase()} value={valueOf(info, ov, k)} />)}</div></div>
                <div class="ed-row"><span class="lab">Margin</span><div class="ed-grid g4">{(["mt", "mr", "mb", "ml"] as const).map((k) => <Num key={k} sel={sel} k={k} label={k[1]!.toUpperCase()} value={valueOf(info, ov, k)} disabled={noMargin} />)}</div></div>
                <div class="ed-row" title={hasGap ? undefined : "Gap applies to flex and grid containers"}><span class="lab">Gap</span><div class="ed-grid"><Num sel={sel} k="gap" label="↔" value={valueOf(info, ov, "gap")} disabled={!hasGap} /><span /></div></div>
              </fieldset>
              <fieldset class="sec"><legend class="t">Style</legend>
                <div class="ed-row"><span class="lab">Border</span><div class="ed-grid"><Num sel={sel} k="border" label="B" value={valueOf(info, ov, "border")} /><Num sel={sel} k="radius" label="R" value={valueOf(info, ov, "radius")} /></div></div>
                <div class="ed-row"><span class="lab">Weight</span>
                  <div class="ed-tog" role="group" aria-label="Weight">
                    <button type="button" aria-pressed={!bold} onClick={() => apply(sel, { bold: false })}>Regular</button>
                    <button type="button" aria-pressed={bold} onClick={() => apply(sel, { bold: true })}><EdIcon name="bold" size={13} />Bold</button>
                  </div>
                </div>
              </fieldset>
            </>
          )}
          <fieldset class="sec"><legend class="t">Arrange</legend>
            <div class="ed-acts">
              <button type="button" class="ed-btn" disabled={!canMove} onClick={() => move(-1)}><EdIcon name="up" size={13} />Up</button>
              <button type="button" class="ed-btn" disabled={!canMove} onClick={() => move(1)}><EdIcon name="down" size={13} />Down</button>
              <button type="button" class="ed-btn" disabled={!hideOk} title={hideOk ? undefined : "This part holds the way back to your layout, so it stays visible."} onClick={() => toggleHidden(sel)}>
                <EdIcon name={hiddenNow ? "eye" : "eyeoff"} size={13} />{hiddenNow ? "Show" : "Hide"}
              </button>
            </div>
          </fieldset>
          <div class="ft">
            <span class="note">{edited ? "Edited · differs from Original" : "Matches Original"}</span>
            {!topbar && <button type="button" class="ed-btn" disabled={!edited} onClick={() => { resetRegion(targetOf(sel), sel.region.id); if (sel.owner !== "shell") sendPatch(sel, Object.fromEntries(["padding", "margin", "gap", "border", "radius", "width", "height", "bold", "order", "hidden"].map((k) => [k, null]))); }}><EdIcon name="reset" size={13} />Reset region</button>}
          </div>
        </>
      )}
    </aside>
  );
}
