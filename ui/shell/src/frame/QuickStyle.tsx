// The Look panel (docs/design/quick-style/DESIGN.md): ⌘⇧L (Ctrl+Shift+L) anywhere in Mini opens a glass HUD under the top band's
// right side (a bottom sheet in a narrow window) with live controls for the whole of Mini: Looks (named bundles), theme,
// accent, density, text size, (with the Materials lab) a tray of material swatches, motion, a strip of switches, the sidebar, the pane arrangement and saved layouts, and a footer
// to the layout editor and Settings. Every control writes the same signal Settings › Appearance does; nothing waits for Apply.
//
// It is shell chrome: drawn in the kit's overlay root (never inside a layout-editor region, untouched by layout overrides),
// it holds occlusion so native pages step aside, registers with the kit's pop-up manager (Escape, a press outside, the
// window losing focus, a click on a native page close it, and focus goes back to what had it), and keeps Tab inside.
// Loaded on first use (frame/Overlays.tsx `QuickStyleMount`).
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Chip, Icon, IconButton, Portal, Segmented, TEXT_SIZES, formatShortcut, popups, setTextSize, textPx, useExit, useFocusScope, useKeepFocus, useOverlayReady, type MotionPref, type TextSize, Range } from "@mini/kit";
import "./quickStyle.css";
import { LayoutGlyph, SavedGlyph } from "./LayoutPicker";
import { useVScrollCue } from "./paletteFit";
import { occlude } from "../state/occlusion";
import { closeQuickStyle } from "../state/quickStyle";
import {
  ACCENTS, DENSITIES, LOOKS_MAX, LOOK_NAME_MAX, accentPref, contrastPref, deleteLook, densityPref, isBuiltinLook, setAccent, setContrast, setDensity, setReduceTransparency, transparencyPref, userLooks, type Accent, type Density,
} from "../state/appearance";
import { activeLook, allLooks, applyLookById, chooseMotion, resetAppearance, saveCurrentLook, textSizePref } from "../state/looks";
import {
  isRuntimeWindow, layout, maxPanes, motionPref, openCore, paletteOpen, replaceLayout, resolvedTheme, setSidebarTint, setSidebarTransparency, setSidebarCollapsed, sidebarCollapsed, sidebarHidden, sidebarTint,
  sidebarTransparency, themePref, type ThemePref,
} from "../state/store";
import { frameOptionNote, frameSupports, type SidebarOption } from "./frames/capabilities";
import { packById, themePackPref } from "../state/themePack";
import { setSidebarLayout, sidebarLayout } from "../state/sidebar";
import { LAB_LAYOUTS, LAYOUTS, type SidebarLayout } from "../state/sidebarModel";
import type { SidebarTint } from "../state/sidebarTint";
import { columns, swapColumns, type Mode } from "../state/layout";
import { ARRANGEMENT_PRESETS, activeArrangement, applyArrangement, applySavedLayout, isLayoutActive, layoutHint, savedLayouts } from "../state/savedLayouts";
import { openOnStage } from "../state/stageMode";
import { layoutMode } from "../state/layoutModeModel";
import { hasSavedEdits, revertToOriginal, saved as layoutEditSaved, startEdit } from "../state/layoutEdit";
import { announce } from "../state/announce";
import { switchTheme } from "../state/themeWipeShell";
import { AutoLookSection } from "./AutoLook";
import { ThisAppSection } from "./ThisAppLook";
import { MaterialSection } from "./MaterialTray";
import { labMaterials } from "../state/labSignals";

const THEMES: { value: ThemePref; label: string }[] = [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "System" }];
const TINTS: { value: SidebarTint; label: string; color: string }[] = [
  { value: "clear", label: "Clear", color: "transparent" }, { value: "orange", label: "Orange", color: "rgb(255, 149, 0)" },
  { value: "green", label: "Green", color: "rgb(52, 199, 89)" }, { value: "blue", label: "Blue", color: "rgb(10, 132, 255)" },
];
const SIDEBAR_LAYOUTS: SidebarLayout[] = ["thread", "rooms", "browser", "day", "stacks"];
/** The "A" each text size draws, smallest first (decorative: the button's name is the size's label). */
const A_PX: Record<TextSize, number> = { small: 10.5, default: 12.5, large: 14.5, larger: 16.5 };

/**
 * A row of radio buttons with one tab stop (WAI-ARIA radio group): arrows, Home and End move and choose, as a radio
 * group does. `render` draws each option's face.
 */
function RadioRow<T extends string>({ label, value, items, onChange, render, class: cls }: { label: string; value: T; items: { value: T; label: string }[]; onChange: (v: T) => void; render: (it: { value: T; label: string }, on: boolean) => ComponentChildren; class: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: KeyboardEvent) => {
    const i = Math.max(0, items.findIndex((it) => it.value === value));
    const k = e.key;
    const n = k === "Home" ? 0 : k === "End" ? items.length - 1 : k === "ArrowRight" || k === "ArrowDown" ? (i + 1) % items.length : k === "ArrowLeft" || k === "ArrowUp" ? (i - 1 + items.length) % items.length : -1;
    if (n < 0) return;
    e.preventDefault();
    onChange(items[n]!.value);
    requestAnimationFrame(() => ref.current?.querySelectorAll<HTMLElement>('[role="radio"]')[n]?.focus());
  };
  const any = items.some((it) => it.value === value);
  return (
    <div ref={ref} role="radiogroup" aria-label={label} class={cls} onKeyDown={move}>
      {items.map((it, i) => {
        const on = it.value === value;
        return (
          <button key={it.value} type="button" role="radio" aria-checked={on} aria-label={it.label} title={it.label} tabIndex={on || (!any && i === 0) ? 0 : -1} onClick={() => onChange(it.value)}>
            {render(it, on)}
          </button>
        );
      })}
    </div>
  );
}

/** A tiny picture of the shell in a theme: sidebar, top band, two panes; System is split corner to corner. */
function ThemeWire({ theme }: { theme: ThemePref }) {
  return (
    <span class={`qs-wire ${theme}`} aria-hidden="true">
      <span class="qs-w-side" /><span class="qs-w-band" /><span class="qs-w-pane a" /><span class="qs-w-pane b" /><span class="qs-w-dot" />
    </span>
  );
}

function Section({ title, children, id }: { title: string; children?: ComponentChildren; id: string }) {
  return (
    <section class="qs-sec" aria-labelledby={`qs-h-${id}`}>
      <h3 class="qs-h" id={`qs-h-${id}`}>{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children?: ComponentChildren }) {
  return <div class="qs-row"><span class="qs-l">{label}</span><div class="qs-c">{children}</div></div>;
}

/** A switch in the strip: a pressed button with its own state written out. */
function Switch({ label, on, onChange, hint }: { label: string; on: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <button type="button" class={`qs-switch${on ? " on" : ""}`} aria-pressed={on} title={hint ?? label} onClick={() => onChange(!on)}>
      <span class="qs-knob" aria-hidden="true" /><span class="qs-sw-t">{label}</span>
    </button>
  );
}

function LooksRow() {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const addLook = useRef<HTMLButtonElement>(null);
  const cancelledFrom = useRef<HTMLElement>();
  const active = activeLook.value;
  const own = userLooks.value;
  const full = own.length >= LOOKS_MAX;
  const cancel = (from: HTMLElement) => {
    const doc = from.ownerDocument;
    cancelledFrom.current = doc.hasFocus() && doc.activeElement === from ? from : undefined;
    setNaming(false);
    setErr("");
  };
  useLayoutEffect(() => {
    if (naming) return;
    const from = cancelledFrom.current;
    cancelledFrom.current = undefined;
    if (!from || from.isConnected) return;
    const doc = from.ownerDocument;
    if (doc.hasFocus() && doc.activeElement === doc.body) addLook.current?.focus({ preventScroll: true });
  }, [naming]);
  const save = () => {
    const n = name.trim();
    if (!n) { setErr("Give the Look a name."); return; }
    const replaces = own.some((l) => l.name.toLowerCase() === n.toLowerCase());
    if (!replaces && full) { setErr(`You can keep ${LOOKS_MAX} Looks. Delete one first.`); return; }
    const l = saveCurrentLook(n);
    if (!l) { setErr("That Look could not be saved."); return; }
    announce(`Saved the Look ${l.name}.`);
    setName(""); setErr(""); setNaming(false);
  };
  return (
    <Section title="Looks" id="looks">
      <div class="qs-looks" role="group" aria-label="Looks">
        {allLooks.value.map((l) => (
          <span key={l.id} class={`qs-look${active === l.id ? " on" : ""}`}>
            <button type="button" class="qs-look-b" aria-pressed={active === l.id} title={`${l.name}: ${l.theme} theme, ${l.accent} accent, ${l.density}, ${l.textSize} text`} onClick={() => { applyLookById(l.id); announce(`${l.name} Look applied.`); }}>
              <span class="qs-look-sw" aria-hidden="true" data-theme={l.theme} style={{ "--qs-sw": swatchOf(l.accent) }} />{l.name}
            </button>
            {!isBuiltinLook(l.id) && <button type="button" class="qs-look-x" aria-label={`Delete the Look ${l.name}`} title="Delete" onClick={() => { deleteLook(l.id); announce(`Deleted the Look ${l.name}.`); }}><Icon name="x" size={10} /></button>}
          </span>
        ))}
        {!naming && <button ref={addLook} type="button" class="qs-look-b add" onClick={() => setNaming(true)} disabled={full} title={full ? `You can keep ${LOOKS_MAX} Looks` : "Save what is on screen as a Look"}><Icon name="plus" size={11} />Save current as Look…</button>}
      </div>
      {naming && (
        <form class="qs-save" aria-label="Save current as Look" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <input class="qs-input" type="text" data-own-escape="" aria-label="Look name" placeholder="Name" value={name} maxLength={LOOK_NAME_MAX} autoFocus
            aria-invalid={err ? "true" : undefined} aria-describedby={err ? "qs-look-err" : undefined}
            onInput={(e) => { setName((e.currentTarget as HTMLInputElement).value); setErr(""); }}
            onKeyDown={(e) => {
              if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
              e.preventDefault(); e.stopPropagation(); cancel(e.currentTarget);
            }} />
          <button type="submit" class="qs-btn primary">Save</button>
          <button type="button" class="qs-btn" onClick={(e) => cancel(e.currentTarget)}>Cancel</button>
          {err && <div class="qs-err" id="qs-look-err" role="alert">{err}</div>}
        </form>
      )}
    </Section>
  );
}

/** An accent's colour in the current theme; System draws the system accent. */
const SYSTEM_SWATCH = "conic-gradient(#ff3b30, #ff9500, #ffcc00, #34c759, #007aff, #af52de, #ff2d55, #ff3b30)";
const swatchOf = (a: Accent) => { const x = ACCENTS.find((v) => v.id === a); return !x || a === "system" ? SYSTEM_SWATCH : resolvedTheme.value === "dark" ? x.dark : x.light; };

function LayoutSection() {
  const l = layout.value;
  const max = maxPanes.value;
  const cols = columns(l);
  const n = Math.min(l.mode, max) as Mode;
  const active = activeArrangement.value;
  const saved = savedLayouts.value;
  if (layoutMode.value !== "shell") return <Section title="Layout" id="layout"><div class="qs-note">Panes are arranged in the full workspace. Show it from the top bar, then come back here.</div></Section>;
  return (
    <Section title="Layout" id="layout">
      <div class="qs-presets" role="group" aria-label="Pane arrangements">
        {ARRANGEMENT_PRESETS.map((p) => {
          const tooWide = p.mode > max;
          return (
            <button key={p.id} type="button" class={`qs-preset${active === p.id ? " on" : ""}`} disabled={tooWide} aria-pressed={active === p.id}
              aria-label={tooWide ? `${p.label} (the window is too narrow)` : p.label} title={tooWide ? `${p.label}: widen the window for ${p.mode} columns` : p.label}
              onClick={() => openOnStage(() => { applyArrangement(p.id); })}>
              <LayoutGlyph mode={p.mode} weights={p.weights} dock={p.dock} w={28} h={19} />
              <span class="qs-cap">{p.short}</span>
            </button>
          );
        })}
      </div>
      {n > 1 && cols.length > 1 && (
        <div class="qs-chips"><Chip icon="columns" onClick={() => replaceLayout(swapColumns(l, 0, Math.min(n, cols.length) - 1))}>Swap panes</Chip></div>
      )}
      {saved.length > 0 && (
        <div class="qs-saved" role="group" aria-label="Saved layouts">
          {saved.map((s) => { const on = isLayoutActive(s); return (
            <button key={s.id} type="button" class={`qs-sl${on ? " on" : ""}`} aria-pressed={on} aria-label={`Apply ${s.name}`} title={layoutHint(s)} onClick={() => openOnStage(() => { applySavedLayout(s.id); })}>
              <SavedGlyph s={s} w={22} h={15} /><span class="qs-sl-n">{s.name}</span>
            </button>
          ); })}
        </div>
      )}
    </Section>
  );
}

export function QuickStylePanel() {
  const ref = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useVScrollCue(body);
  const [top, setTop] = useState(56);
  const ready = useOverlayReady();
  // Native pages step aside while the panel is open (CONTRACT § 5); held before the first paint.
  useLayoutEffect(() => occlude("quick-style"), []);
  // Under the band of this window (the main window's top band, or a runtime window's bar).
  useLayoutEffect(() => {
    const band = document.querySelector<HTMLElement>(".topband, .pop-bar");
    const b = band?.getBoundingClientRect().bottom;
    if (b && b > 0) setTop(Math.round(b + 6));
  }, []);
  // The kit's pop-up manager closes it on Escape, a press outside, focus leaving, the window losing focus, the page hiding
  // and a click on a native page, like a menu. Not on navigation or a resize: an arrangement or a saved layout applied from
  // here changes the route, and the panel is live. Focus goes back to what had it before (restored here, not by the manager,
  // because re-registering would make the manager remember a control inside the panel).
  useLayoutEffect(() => {
    const el = ref.current;
    const m = popups();
    const prev = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    let why: string | null = null;
    let off: ((r?: never) => void) | null = null;
    const register = () => {
      if (!m || !el) return;
      off = m.open({ el, label: "Appearance and layout", close: (r) => {
        // The palette opening is "navigation" too, but the two never share the screen (D-30): that one closes the panel.
        if ((r === "navigation" || r === "resize") && !paletteOpen.peek()) { off?.("blur" as never); register(); return; }
        why = r;
        closeQuickStyle();
      } }) as (r?: never) => void;
    };
    register();
    return () => {
      off?.("blur" as never); // "blur": the manager leaves focus alone
      if (why === "blur" || why === "hidden") return;
      const a = document.activeElement;
      if (prev && prev.isConnected && (!a || a === document.body || el?.contains(a) || !a.isConnected)) prev.focus({ preventScroll: true });
    };
  }, []);
  useFocusScope(ref, {
    onEscape: closeQuickStyle,
    // The Look name field answers its own Escape; the next Escape can close the panel.
    canEscape: () => {
      const input = ref.current?.querySelector(".qs-save input[data-own-escape]");
      return !input || input.ownerDocument.activeElement !== input;
    },
    trap: true, restore: false, first: '.qs-theme [aria-checked="true"]',
  });
  useKeepFocus(ref); // a Look deleted or just saved takes its button or field with it
  useExit(ref); // closing leaves a fading copy (kit exit.ts, motion.css)

  const pref = motionPref.value;
  const vibrantMac = document.documentElement.classList.contains("mini-vibrant") && document.documentElement.classList.contains("mini-macos");
  // A theme pack's frame draws its own side surface: the sidebar options it ignores are left out, and one line says
  // why, as in Settings › Appearance (frame/frames/capabilities.ts, audit D-08).
  const frame = packById(themePackPref.value)?.frame ?? "classic";
  const can = (o: SidebarOption) => frameSupports(frame, o);
  const sidebarNote = frameOptionNote(frame);
  const transparency = sidebarTransparency.value ?? 100;
  const collapsed = sidebarCollapsed.value || sidebarHidden.value;
  const sbItems = [...SIDEBAR_LAYOUTS, ...(SIDEBAR_LAYOUTS.includes(sidebarLayout.value) ? [] : [sidebarLayout.value])].map((id) => ({ value: id, label: id === "thread" ? "Classic" : [...LAYOUTS, ...LAB_LAYOUTS].find((x) => x.id === id)?.label ?? id }));
  const canRevert = layoutEditSaved.value.enabled && hasSavedEdits.value;
  const coarse = document.documentElement.getAttribute("data-pointer") === "coarse";
  const editLayout = () => { closeQuickStyle(); setTimeout(startEdit, 0); }; // after focus is back where it was: edit mode returns it there

  return (
    <Portal>
      <div ref={ref} class="qs" role="dialog" aria-label="Appearance and layout" tabIndex={-1} data-ready={ready ? "1" : "0"} style={{ "--qs-top": `${top}px` }}>
        <div class="qs-head">
          <span class="qs-title">Look</span>
          <span class="qs-kbd" aria-hidden="true">{formatShortcut("Mod+Shift+L")}</span>
          <span class="qs-grow" />
          <IconButton icon="x" label="Close" onClick={closeQuickStyle} />
        </div>
        <div class="qs-body" ref={body}>
          <LooksRow />

          {labMaterials.value && <MaterialSection />}

          <Section title="Theme" id="theme">
            <RadioRow<ThemePref> class="qs-theme" label="Theme" value={themePref.value} items={THEMES} onChange={switchTheme}
              render={(it) => <><ThemeWire theme={it.value} /><span class="qs-cap">{it.label}</span></>} />
          </Section>

          <AutoLookSection />

          <Section title="Accent" id="accent">
            <RadioRow<Accent> class="qs-swatches" label="Accent colour" value={accentPref.value} items={ACCENTS.map((a) => ({ value: a.id, label: a.label }))} onChange={setAccent}
              render={(it) => <span class="qs-sw" aria-hidden="true" style={{ background: swatchOf(it.value) }} />} />
          </Section>

          <Section title="Size and motion" id="size">
            <Row label="Density"><Segmented<Density> kind="choice" label="Density" value={densityPref.value} onChange={setDensity} items={DENSITIES.map((d) => ({ value: d.id, label: d.label }))} /></Row>
            {coarse && densityPref.value === "compact" && <div class="qs-note">Touch keeps finger-size targets.</div>}
            <Row label="Text">
              <Segmented<TextSize> kind="choice" label="Text size" value={textSizePref.value} onChange={setTextSize}
                items={TEXT_SIZES.map((s) => ({ value: s.id, label: <><span aria-hidden="true" style={{ fontSize: textPx(A_PX[s.id]), fontWeight: "var(--fw-semibold)" }}>A</span><span class="sr-only">{s.label}</span></> }))} />
            </Row>
            <Row label="Motion"><Segmented<MotionPref> kind="choice" label="Motion" value={pref} onChange={chooseMotion} items={[{ value: "system", label: "System" }, { value: "full", label: "Full" }, { value: "reduced", label: "Reduced" }, { value: "off", label: "Off" }]} /></Row>
            <div class="qs-switches" role="group" aria-label="Switches">
              <Switch label="Reduce motion" on={pref === "reduced" || pref === "off"} onChange={(v) => chooseMotion(v ? "reduced" : "system")} />
              <Switch label="Reduce transparency" on={transparencyPref.value === "reduced"} onChange={setReduceTransparency} hint="Menus, the palette and the sidebar turn solid" />
              <Switch label="Increase contrast" on={contrastPref.value === "more"} onChange={(v) => setContrast(v ? "more" : "system")} hint="Stronger borders and secondary text, solid surfaces" />
            </div>
          </Section>

          <ThisAppSection />

          <Section title="Sidebar" id="sidebar">
            {sidebarNote && <p class="qs-note">{sidebarNote}</p>}
            {can("layout") && <Row label="Layout"><Segmented<SidebarLayout> kind="choice" label="Sidebar layout" value={sidebarLayout.value} onChange={(v) => setSidebarLayout(v, "default")} items={sbItems} /></Row>}
            {can("collapse") && <Row label="Width"><Segmented<"full" | "rail"> kind="choice" label="Sidebar" value={collapsed ? "rail" : "full"} onChange={(v) => setSidebarCollapsed(v === "rail")} items={[{ value: "full", label: "Expanded" }, { value: "rail", label: "Collapsed" }]} /></Row>}
            {can("colour") && <Row label="Tint">
              <RadioRow<SidebarTint> class="qs-swatches tint" label="Sidebar colour" value={sidebarTint.value} items={TINTS} onChange={setSidebarTint}
                render={(it) => <span class={`qs-sw${it.value === "clear" ? " clear" : ""}`} aria-hidden="true" style={it.value === "clear" ? undefined : { background: TINTS.find((t) => t.value === it.value)!.color }} />} />
            </Row>}
            {vibrantMac && can("transparency") && (
              <Row label="Glass">
                <Range ariaLabel="Sidebar transparency" min={0} max={100} step={1} value={transparency} onInput={setSidebarTransparency} showValue={false} />
                <span class="qs-val">{transparency}%</span>
              </Row>
            )}
          </Section>

          <LayoutSection />
        </div>
        <div class="qs-foot">
          {!isRuntimeWindow && <button type="button" class="qs-btn" onClick={editLayout}><Icon name="edit" size={12} />Edit layout…<span class="qs-k">{formatShortcut("Mod+Shift+E")}</span></button>}
          {canRevert && <button type="button" class="qs-btn" onClick={() => { void revertToOriginal(); }}><Icon name="refresh" size={12} />Revert layout to original</button>}
          <button type="button" class="qs-btn" onClick={() => { resetAppearance(); announce("Appearance reset."); }}><Icon name="refresh" size={12} />Reset appearance</button>
          <button type="button" class="qs-btn" onClick={() => { closeQuickStyle(); openCore("settings", "appearance"); }}><Icon name="gear" size={12} />All settings…</button>
        </div>
      </div>
    </Portal>
  );
}
