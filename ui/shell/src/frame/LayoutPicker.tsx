// Arrange and saved layouts (state/savedLayouts.ts): the top band's popover next to the 1 / 2 / 3 pane switch. Split &
// pane arrangements with a preview of each, the layouts the person saved (apply, pin to the sidebar, update, delete),
// and a form that saves what is on screen, with or without its apps.
import { useState } from "preact/hooks";
import { Icon, Popover } from "@mini/kit";
import "./layoutPicker.css";
import { columns, dockOf, swapColumns, type Mode } from "../state/layout";
import { itemTitle, layout, maxPanes, replaceLayout, dockSpan } from "../state/store";
import {
  ARRANGEMENT_PRESETS, activeArrangement, applyArrangement, isLayoutActive, applySavedLayout, deleteSavedLayout, layoutHint, saveCurrentLayout, savedLayouts, slotWeights,
  suggestName, togglePinLayout, updateSavedLayout, type SavedLayout,
} from "../state/savedLayouts";

// ---------------------------------------------------------------- the preview glyph
/** A tiny picture of an arrangement: its columns at their ratios and the dock under them. */
export function LayoutGlyph({ mode, weights, dock, span = "all", w = 30, h = 20 }: { mode: Mode; weights: readonly number[]; dock?: boolean; span?: "first" | "all"; w?: number; h?: number }) {
  const pad = 1.5, gap = 1.6, r = 1.6;
  const iw = w - pad * 2, ih = h - pad * 2;
  const ws = weights.length === mode ? weights : Array.from({ length: mode }, () => 1);
  const sum = ws.reduce((a, b) => a + b, 0) || 1;
  const free = iw - gap * (mode - 1);
  const dockH = dock ? Math.round(ih * 0.34) : 0;
  const colH = dock ? ih - dockH - gap : ih;
  let x = pad;
  const cols = ws.map((wt, k) => {
    const cw = (wt / sum) * free;
    const box = { x, w: cw, k };
    x += cw + gap;
    return box;
  });
  const first = cols[0]!;
  return (
    <svg class="lp-glyph" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" focusable="false">
      {cols.map((c) => (
        <rect key={c.k} x={c.x} y={pad} width={c.w} height={dock && (span === "all" || c.k === 0) ? colH : ih} rx={r} class="lp-col" />
      ))}
      {dock && <rect x={pad} y={pad + colH + gap} width={span === "all" ? iw : first.w} height={dockH} rx={r} class="lp-dock" />}
    </svg>
  );
}

/** The glyph of a saved layout. */
export const SavedGlyph = ({ s, w, h }: { s: SavedLayout; w?: number; h?: number }) => <LayoutGlyph mode={s.mode} weights={s.weights} dock={!!s.dock} span={s.dock?.span} w={w} h={h} />;

// ---------------------------------------------------------------- the popover
export function LayoutPicker({ x, y, onClose }: { x: number; y: number; onClose: () => void }) {
  const l = layout.value;
  const max = maxPanes.value;
  const cols = columns(l);
  const n = Math.min(l.mode, max) as Mode;
  const dock = dockOf(l);
  const active = activeArrangement.value;
  const saved = savedLayouts.value;
  const hasViews = l.items.length > 0;
  const [includeApps, setIncludeApps] = useState(hasViews);
  const [pin, setPin] = useState(false);
  const [name, setName] = useState("");
  const placeholder = suggestName(l, max, (i) => itemTitle(i).app, includeApps && hasViews, saved.map((s) => s.name));
  const run = (f: () => void) => () => { onClose(); f(); };
  const save = (recipe = false) => { saveCurrentLayout({ name, includeApps: includeApps && hasViews, recipe: recipe && hasViews, pinned: pin }); setName(""); onClose(); };

  return (
    <Popover x={x} y={y} width={328} onClose={onClose} label="Arrange and saved layouts">
      <div class="lp">
        <div class="lp-h">Split &amp; pane arrangements</div>
        <div class="lp-grid">
          {ARRANGEMENT_PRESETS.map((p) => {
            const tooWide = p.mode > max;
            return (
              <button key={p.id} type="button" role="menuitem" class={`lp-preset${active === p.id ? " on" : ""}`} disabled={tooWide} aria-current={active === p.id ? "true" : undefined}
                aria-label={tooWide ? `${p.label} (the window is too narrow)` : p.label} title={tooWide ? `${p.label}: widen the window for ${p.mode} columns` : p.label} onClick={run(() => applyArrangement(p.id))}>
                <LayoutGlyph mode={p.mode} weights={p.weights} dock={p.dock} />
                <span class="lp-cap">{p.short}</span>
              </button>
            );
          })}
        </div>
        {(n > 1 && cols.length > 1) || (dock && n > 1) ? (
          <div class="lp-quick">
            {n > 1 && cols.length > 1 && (
              <button type="button" role="menuitem" class="lp-chip" onClick={run(() => replaceLayout(swapColumns(l, 0, Math.min(n, cols.length) - 1)))}><Icon name="columns" size={12} />Swap panes</button>
            )}
            {dock && n > 1 && (
              <button type="button" role="menuitem" class="lp-chip" onClick={run(() => dockSpan(l.dockSpan === "all" ? "first" : "all"))}>
                <Icon name="dock" size={12} />{l.dockSpan === "all" ? "Dock under first column" : "Dock under all columns"}
              </button>
            )}
          </div>
        ) : null}

        <div class="lp-h">Saved layouts</div>
        {saved.length === 0 && <div class="lp-empty">Save the arrangement on screen to bring it back in one click, or pin it to the sidebar.</div>}
        {saved.length > 0 && (
          <div class="lp-saved" role="group" aria-label="Saved layouts">
            {saved.map((s) => { const on = isLayoutActive(s); return (
              <div key={s.id} class={`lp-row${on ? " on" : ""}`}>
                <button type="button" role="menuitem" class="lp-apply" aria-current={on ? "true" : undefined} aria-label={`${s.kind === "recipe" ? "Launch" : "Apply"} ${s.name}`} title={layoutHint(s)} onClick={run(() => applySavedLayout(s.id))}>
                  <SavedGlyph s={s} w={26} h={18} />
                  <span class="lp-name">{s.name}</span>
                  <span class={`lp-badge${s.kind !== "structure" ? " apps" : ""}`}>{s.kind === "recipe" ? "Recipe" : s.kind === "bundle" ? "Apps" : "Layout"}</span>
                </button>
                <button type="button" role="menuitem" class={`lp-ib${s.pinned ? " pinned" : ""}`} aria-label={s.pinned ? `Unpin ${s.name} from sidebar` : `Pin ${s.name} to sidebar`} title={s.pinned ? "Unpin from sidebar" : "Pin to sidebar"} onClick={() => togglePinLayout(s.id)}>
                  <Icon name="pin" size={13} />
                </button>
                <button type="button" role="menuitem" class="lp-ib" aria-label={`Update ${s.name} from the current layout`} title="Update from current" onClick={() => updateSavedLayout(s.id)}>
                  <Icon name="refresh" size={13} />
                </button>
                <button type="button" role="menuitem" class="lp-ib danger" aria-label={`Delete ${s.name}`} title="Delete" onClick={() => deleteSavedLayout(s.id)}>
                  <Icon name="trash" size={13} />
                </button>
              </div>
            ); })}
          </div>
        )}

        <form class="lp-save" aria-label="Save current layout" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <div class="lp-save-row">
            <span class="lp-save-glyph"><LayoutGlyph mode={n} weights={slotWeights(l, n)} dock={!!dock} span={l.dockSpan === "all" ? "all" : "first"} w={26} h={18} /></span>
            <input class="lp-input" type="text" aria-label="Layout name" placeholder={placeholder} value={name} maxLength={60} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
          </div>
          <div class="lp-save-row">
            <label class={`lp-check${hasViews ? "" : " off"}`}>
              <input type="checkbox" checked={includeApps && hasViews} disabled={!hasViews} onChange={(e) => setIncludeApps((e.currentTarget as HTMLInputElement).checked)} />Include open apps
            </label>
            <label class="lp-check">
              <input type="checkbox" checked={pin} onChange={(e) => setPin((e.currentTarget as HTMLInputElement).checked)} />Pin to sidebar
            </label>
            <span class="grow" />
            <button type="button" class="lp-savebtn ghost" disabled={!hasViews} title="Save the apps and their arrangement, without their content, to start a new workspace from" onClick={() => save(true)}>Save as recipe</button>
            <button type="submit" class="lp-savebtn">Save layout</button>
          </div>
        </form>
      </div>
    </Popover>
  );
}

// ---------------------------------------------------------------- the band's button
/** The button in the band's `.tb-layouts` group that opens the picker. */
export function LayoutPickerButton() {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const open = (e: MouseEvent) => {
    if (at) { setAt(null); return; }
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setAt({ x: Math.max(8, r.right - 328), y: r.bottom + 6 });
  };
  return (
    <>
      <button type="button" class="ib lp-btn" aria-label="Arrange and saved layouts" aria-haspopup="menu" aria-expanded={!!at} title="Arrange and saved layouts" onClick={(e) => open(e as unknown as MouseEvent)}>
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="2" y="3" width="12" height="10" rx="1.6" /><path d="M7 3v6M2 9h12" />
        </svg>
      </button>
      {at && <LayoutPicker x={at.x} y={at.y} onClose={() => setAt(null)} />}
    </>
  );
}
