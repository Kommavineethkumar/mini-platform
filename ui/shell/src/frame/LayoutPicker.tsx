// Arrange and saved layouts (state/savedLayouts.ts): the top band's popover next to the 1 / 2 / 3 pane switch. Split &
// pane arrangements with a preview of each, the layouts the person saved (apply, pin to the sidebar, update, delete),
// and a form that saves what is on screen, with or without its apps. With a Portal connected (shareable layouts,
// state/sharedLayouts.ts): the team layout of the workspace or project, layouts people shared with me, proposals to managers,
// and Share… / Make team layout… / Propose on each saved layout.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Chip, Icon, MenuItem, Popover, Checkbox, useListMotion, useMakesRoom } from "@mini/kit";
import "./layoutPicker.css";
import "./shareLayout.css";
import { PART_LABEL, partsOf } from "@mini/types/layoutBundle";
import { columns, dockOf, swapColumns, type Mode } from "../state/layout";
import { itemTitle, layout, maxPanes, replaceLayout, dockSpan } from "../state/store";
import {
  ARRANGEMENT_PRESETS, MAX_NAME, activeArrangement, applyArrangement, isLayoutActive, applySavedLayout, deleteSavedLayoutUndoable, layoutHint, renameSavedLayoutChecked, layoutRoom, saveCurrentLayout,
  savedLayouts, slotWeights, suggestName, togglePinLayout, updateSavedLayout, type SavedLayout,
} from "../state/savedLayouts";
import {
  acceptProposal, applyBundle, bundleFor, captureCurrent, cloneTeam, followTeam, following, keepMine, loadReceived, loadTeam, manageable, openShare, portalTarget,
  propose, proposals, readLayoutFile, saveCopy, sharedWithMe, team, teamError, typedLines, type Received,
} from "../state/sharedLayouts";
import { toast } from "../state/store";
import { chordLabel } from "../state/shortcuts";
import { labIntentTile } from "../state/labSignals";
import { barsChoosable } from "../state/bars";
import { BARS_PICKER } from "../state/shortcutsModel";
import { openBarsPicker } from "./bars/barsCommands";
import { lazyComponent } from "./lazy";
import { BAND_ICON, PaneCountButton } from "./PaneCount";
import { isEditing, toggleEditMode } from "../state/layoutEdit";
import { MORE_LABEL, useMoreFold, useMoreRoom } from "./menuFold";
import { TipButton } from "./TipButton";

/** Saved layouts shown before More…; the rest, and what others shared or proposed, wait behind it in place. */
const SAVED_SHOWN = 5;

// Intent tiling (labs.intenttile) loads only once its lab is on and the menu opens.
const IntentTileField = lazyComponent(() => import("./IntentTile").then((m) => m.IntentTileField));

// ---------------------------------------------------------------- shared sections
const partList = (r: Received) => (r.decoded.ok ? partsOf(r.decoded.bundle).map((k) => PART_LABEL[k]).join(", ") : "");

function ReceivedRow({ r, run, manager }: { r: Received; run: (f: () => void) => () => void; manager?: boolean }) {
  const [open, setOpen] = useState(false);
  const name = r.decoded.ok ? r.decoded.bundle.name : "Layout";
  return (
    <div>
      <div class="lp-row">
        <span class="lp-apply" title={r.decoded.ok ? partList(r) : r.decoded.message}><Icon name={manager ? "users" : "user"} size={13} /><span class="lp-name">{name}</span><span class="lp-from">{r.sender}</span></span>
        <button type="button" role="menuitem" class="lp-ib" style={{ opacity: 1 }} aria-label={`Preview ${name}`} aria-expanded={open} title="Preview" onClick={() => setOpen(!open)}><Icon name="eye" size={13} /></button>
        {!manager && r.decoded.ok && <button type="button" role="menuitem" class="lp-ib" style={{ opacity: 1 }} aria-label={`Save a copy of ${name}`} title="Save a copy" onClick={() => saveCopy(r.decoded)}><Icon name="download" size={13} /></button>}
        {!manager && r.decoded.ok && <button type="button" role="menuitem" class="lp-ib" style={{ opacity: 1 }} aria-label={`Apply ${name}`} title="Apply" onClick={run(() => void applyBundle(r.decoded, r.sender))}><Icon name="check" size={13} /></button>}
        {manager && r.decoded.ok && <button type="button" role="menuitem" class="lp-ib" style={{ opacity: 1 }} aria-label={`Make ${name} the team layout`} title="Make this the team layout"
          onClick={run(() => void acceptProposal(r).then((x) => x && toast(x.message, { icon: x.ok ? "check" : "warn" })))}><Icon name="check" size={13} /></button>}
      </div>
      {open && (r.decoded.ok
        ? <div class="lp-preview">{partList(r)}{r.decoded.bundle.parts.arrangement ? ` · ${layoutHint({ ...r.decoded.bundle.parts.arrangement, id: "p", pinned: false, createdAt: 0, updatedAt: 0 })}` : ""}{r.decoded.dropped.length ? ` · ${r.decoded.dropped.join(". ")}` : ""}{typedLines(r.decoded.bundle).map((t) => <div key={t}>{t}</div>)}</div>
        : <div class="lp-preview warn">{r.decoded.message}</div>)}
    </div>
  );
}

function TeamSection({ run }: { run: (f: () => void) => () => void }) {
  const t = team.value;
  const err = teamError.value;
  const managers = manageable.value.length > 0;
  if (!t) return err && managers ? <div class="lp-note warn">The team layout here cannot be read: {err} Publish it again from a saved layout.</div> : null;
  const follow = following.value;
  return (
    <>
      <div class="lp-h">Team layout</div>
      <div class="lp-team">
        <div class="lp-team-row">
          <Icon name="users" size={13} /><span class="lp-name">{t.bundle.name}</span>
          <Chip size="sm" class="lp-badge" tone={t.mode === "fixed" ? "ok" : "neutral"}>{t.mode === "fixed" ? "Fixed" : follow ? "Following" : "Suggested"}</Chip>
        </div>
        <div class="lp-note">{t.mode === "fixed"
          ? "Set by your team: the parts it covers cannot be changed here."
          : follow ? "You are using the team layout. Your own edits take over once you save them." : "Your own layout is in use. Switch to the team's any time."}</div>
        <div class="lp-team-row">
          {t.mode === "suggested" && (follow
            ? <Chip onClick={run(keepMine)}>Use my layout</Chip>
            : <Chip onClick={run(followTeam)}>Use team layout</Chip>)}
          <Chip icon="copy" onClick={() => cloneTeam()}>Make my own copy</Chip>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- rename (SHL-15)
/**
 * A saved layout's name as an inline field: Enter saves, Escape cancels (the picker stays open: the field owns that key,
 * `data-own-escape`), an empty name or one another saved layout has is refused in plain words under the field.
 */
export function RenameField({ s, onDone }: { s: SavedLayout; onDone: (renamed: boolean) => void }) {
  const [value, setValue] = useState(s.name);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { const el = input.current; el?.focus({ preventScroll: true }); el?.select(); }, []);
  const save = () => {
    const r = renameSavedLayoutChecked(s.id, value);
    if (r.ok) onDone(r.name !== s.name);
    else { setError(r.message); input.current?.focus(); }
  };
  const errId = `lp-rename-err-${s.id}`;
  return (
    <form class="lp-rename" data-flip-key={s.id} onSubmit={e => e.preventDefault()}>
      <div class="lp-rename-row">
        <SavedGlyph s={s} w={26} h={18} />
        <input ref={input} class="lp-input" type="text" data-own-escape="" aria-label={`New name for ${s.name}`} value={value} maxLength={MAX_NAME}
          aria-invalid={error ? "true" : undefined} aria-describedby={error ? errId : undefined}
          onInput={(e) => { setValue((e.currentTarget as HTMLInputElement).value); setError(null); }}
          onKeyDown={(e) => {
            if (e.isComposing) return;
            if (e.key === "Enter") { e.preventDefault(); save(); }
            else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onDone(false); }
          }} />
        <button type="button" class="lp-savebtn" onClick={save}>Rename</button>
      </div>
      {error && <div id={errId} class="lp-rename-err" role="alert">{error}</div>}
    </form>
  );
}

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
  const first = cols[0];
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
  /** The form that saves what is on screen: asked for with "Save this layout…". */
  const [saving, setSaving] = useState(false);
  const nameBox = useRef<HTMLInputElement>(null);
  useEffect(() => { if (saving) nameBox.current?.focus({ preventScroll: true }); }, [saving]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  // Leaving a rename puts focus back on that row's Rename button, so the keyboard keeps its place in the picker.
  const endRename = (id: string) => () => {
    setRenaming(null);
    setTimeout(() => [...(list.current?.querySelectorAll<HTMLElement>("[data-rename]") ?? [])].find((b) => b.dataset.rename === id)?.focus({ preventScroll: true }), 0);
  };
  const placeholder = suggestName(l, max, (i) => itemTitle(i).app, includeApps && hasViews, saved.map((s) => s.name));
  const run = (f: () => void) => () => { onClose(); f(); };
  const portal = portalTarget.value;
  const canPublish = manageable.value.length > 0;
  const shared = sharedWithMe.value;
  const props = proposals.value;
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => { if (portalTarget.peek()) { void loadTeam(); void loadReceived(); } }, []);
  const openFile = async (f: File | undefined) => {
    if (!f) return;
    const d = readLayoutFile(await f.text());
    if (!d.ok) { toast(d.message, { icon: "warn" }); return; }
    saveCopy(d);
  };
  // Simple first: the first saved layouts, then one More… row for the rest: older layouts and templates, the arrangements,
  // the layout editor and layout files. What someone shared or proposed is news, so it stays in sight.
  const [moreOpen, reveal] = useMoreFold();
  const folded = !moreOpen;
  const shownSaved = folded ? saved.slice(0, SAVED_SHOWN) : saved;
  // What a press opens here (More…, the form that saves the layout) makes room for itself, and a layout that is deleted, brought back
  // or being renamed moves the others over.
  const moreRoom = useMoreRoom(moreOpen);
  const saveRoom = useRef<HTMLDivElement>(null);
  useMakesRoom(saveRoom, saving ? "form" : "");
  useListMotion(list, shownSaved.map((s) => s.id), { layout: renaming ?? "" });
  // After More…, the keyboard lands on the first row it showed (the More… row itself is gone).
  const afterMore = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!moreOpen) return;
    const next = list.current?.querySelectorAll<HTMLElement>(".lp-apply")[SAVED_SHOWN]
      ?? afterMore.current?.parentElement?.querySelector<HTMLElement>(".lp-preset:not(:disabled)");
    next?.focus({ preventScroll: true });
  }, [moreOpen]);
  const doPropose = (s: SavedLayout) => () => { void propose(s).then((r) => r && toast(r.message, { icon: r.ok ? "check" : "warn" })); };
  const save = (recipe = false) => { if (!layoutRoom()) return; saveCurrentLayout({ name, includeApps: includeApps && hasViews, recipe: recipe && hasViews, pinned: pin }); setName(""); onClose(); };

  return (
    <Popover x={x} y={y} width={328} onClose={onClose} label="Arrange and saved layouts">
      <div class="lp">
        {/* How many panes: the choice the top band used to show as three buttons (Mod+1, Mod+2, Mod+3). */}
        <div class="lp-h">Panes</div>
        <div class="lp-panes">
          {([1, 2, 3] as const).map((m) => <PaneCountButton key={m} m={m} on={l.mode === m} inMenu />)}
        </div>
        {n < l.mode && <div class="lp-note">Your {l.mode}-pane layout is kept. You can choose up to {n} {n === 1 ? "pane" : "panes"} at this width.</div>}
        {/* Intent tiling (labs.intenttile): say what you are doing, see the arrangement and why, then Arrange. */}
        {labIntentTile.value && <IntentTileField glyph={LayoutGlyph} onDone={onClose} />}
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
        {portal && <TeamSection run={run} />}

        <div class="lp-h">Saved layouts</div>
        {saved.length === 0 && <div class="lp-empty">None yet. Save what is on screen to bring it back later.</div>}
        {saved.length > 0 && (
          <div ref={list} class="lp-saved" role="group" aria-label="Saved layouts">
            {shownSaved.map((s) => { const on = isLayoutActive(s); if (renaming === s.id) return <RenameField key={s.id} s={s} onDone={endRename(s.id)} />; return (
              <div key={s.id} data-flip-key={s.id} class={`lp-row${on ? " on" : ""}`}>
                <button type="button" role="menuitem" class="lp-apply" aria-current={on ? "true" : undefined} aria-label={`${s.kind === "recipe" ? "Launch" : "Apply"} ${s.name}`} title={layoutHint(s)} onClick={run(() => applySavedLayout(s.id))}>
                  <SavedGlyph s={s} w={26} h={18} />
                  <span class="lp-name">{s.name}</span>
                  <Chip size="sm" class="lp-badge" tone={s.kind !== "structure" ? "ok" : "neutral"}>{s.kind === "recipe" ? "Template" : s.kind === "bundle" ? "Apps" : "Layout"}</Chip>
                </button>
                <button type="button" role="menuitem" class={`lp-ib${s.pinned ? " pinned" : ""}`} aria-label={s.pinned ? `Unpin ${s.name} from sidebar` : `Pin ${s.name} to sidebar`} title={s.pinned ? "Unpin from sidebar" : "Pin to sidebar"} onClick={() => togglePinLayout(s.id)}>
                  <Icon name="pin" size={13} />
                </button>
                <button type="button" role="menuitem" class="lp-ib" aria-label={`Update ${s.name} from the current layout`} title="Update from current" onClick={() => updateSavedLayout(s.id)}>
                  <Icon name="refresh" size={13} />
                </button>
                {portal && (
                  <button type="button" role="menuitem" class="lp-ib" aria-label={`Share ${s.name}`} title="Share…" onClick={run(() => openShare(bundleFor(s), "person", s))}>
                    <Icon name="share" size={13} />
                  </button>
                )}
                {portal && canPublish && (
                  <button type="button" role="menuitem" class="lp-ib" aria-label={`Make ${s.name} a team layout`} title="Make this the team layout…" onClick={run(() => openShare(bundleFor(s), "team", s))}>
                    <Icon name="users" size={13} />
                  </button>
                )}
                {portal && s.base && (
                  <button type="button" role="menuitem" class="lp-ib" aria-label={`Propose ${s.name} to the team`} title="Propose to team" onClick={run(doPropose(s))}>
                    <Icon name="send" size={13} />
                  </button>
                )}
                <button type="button" role="menuitem" class="lp-ib" data-rename={s.id} aria-label={`Rename ${s.name}`} title="Rename…" onClick={() => setRenaming(s.id)}>
                  <Icon name="edit" size={13} />
                </button>
                <button type="button" role="menuitem" class="lp-ib danger" aria-label={`Delete ${s.name}`} title="Delete (with Undo)" onClick={() => deleteSavedLayoutUndoable(s.id)}>
                  <Icon name="trash" size={13} />
                </button>
              </div>
            ); })}
          </div>
        )}

        <div ref={saveRoom} class="lp-in" role="none">
        {saving ? <form class="lp-save" aria-label="Save current layout" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <div class="lp-save-row">
            <span class="lp-save-glyph"><LayoutGlyph mode={n} weights={slotWeights(l, n)} dock={!!dock} span={l.dockSpan === "all" ? "all" : "first"} w={26} h={18} /></span>
            <input ref={nameBox} class="lp-input" type="text" aria-label="Layout name" placeholder={placeholder} value={name} maxLength={60} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
          </div>
          <div class="lp-save-row">
            <Checkbox checked={includeApps && hasViews} disabled={!hasViews} onChange={setIncludeApps} label="Include open apps" />
            <Checkbox checked={pin} onChange={setPin} label="Pin to sidebar" />
            <span class="grow" />
            <button type="button" class="lp-savebtn ghost" disabled={!hasViews} title="Save the apps and their arrangement, without their content, to start a new workspace from" onClick={() => save(true)}>Save as template</button>
            <button type="submit" class="lp-savebtn">Save layout</button>
          </div>
        </form> : <MenuItem icon="plus" onClick={() => setSaving(true)}>Save this layout…</MenuItem>}
        </div>
        {barsChoosable.value && <MenuItem icon="sidebar" shortcut={chordLabel(BARS_PICKER)} onClick={run(openBarsPicker)}>Sidebar and top bar…</MenuItem>}
        {portal && shared.length > 0 && (
          <>
            <div class="lp-h">Shared with me</div>
            <div class="lp-shared" role="group" aria-label="Shared with me">{shared.map((r) => <ReceivedRow key={r.id} r={r} run={run} />)}</div>
          </>
        )}
        {portal && props.length > 0 && (
          <>
            <div class="lp-h">Proposed changes</div>
            <div class="lp-shared" role="group" aria-label="Proposed changes">{props.map((r) => <ReceivedRow key={r.id} r={r} run={run} manager />)}</div>
          </>
        )}
        <div ref={moreRoom} class="lp-in" role="none">
        {folded && <MenuItem icon="more" onClick={reveal}>{MORE_LABEL}</MenuItem>}
        <span ref={afterMore} hidden />
        {/* Simple first: how many panes, what was saved and saving are in sight; the arrangements, the editor and layout files wait
            behind the same More… row. */}
        {!folded && <>
        <div class="lp-h">Ways to arrange</div>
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
        {/* The layout editor, as the band's Edit layout button does (that button rests quiet until hovered). */}
        <MenuItem icon="edit" shortcut={chordLabel("layoutEdit.toggle")} onClick={run(toggleEditMode)}>{isEditing.value ? "Stop editing the layout" : "Edit layout"}</MenuItem>
        <div class="lp-quick">
          {portal && <Chip icon="share" onClick={run(() => void captureCurrent(placeholder).then((b) => openShare(b)))}>Share what's on screen…</Chip>}
          <Chip icon="file" onClick={() => file.current?.click()}>Open a layout file…</Chip>
          <input ref={file} class="lp-file" type="file" accept=".json,application/json" aria-label="Open a layout file" onChange={(e) => { const el = e.currentTarget as HTMLInputElement; void openFile(el.files?.[0]); el.value = ""; }} />
        </div>
        </>}
        </div>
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
      <TipButton class="ib lp-btn" aria-label="Arrange and saved layouts" aria-haspopup="menu" aria-expanded={!!at} tip="Arrange and saved layouts" onClick={(e) => open(e as unknown as MouseEvent)}>
        <svg width={BAND_ICON} height={BAND_ICON} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="2" y="3" width="12" height="10" rx="1.6" /><path d="M7 3v6M2 9h12" />
        </svg>
      </TipButton>
      {at && <LayoutPicker x={at.x} y={at.y} onClose={() => setAt(null)} />}
    </>
  );
}
