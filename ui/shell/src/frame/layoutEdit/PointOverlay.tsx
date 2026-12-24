// "Change it by pointing" (docs/design/mini-vision/settings.html#point, screen 13): a layer over the window while pointing. Hover (or Tab
// and the arrow keys) outlines a part with its name, the way the layout editor marks a region; a click (or Enter) opens a small panel by
// the part with the Settings rows that style it, "only that part's settings, in place" (⌘, over a part, or a two-finger long press, opens
// that panel at once: pointGesture.ts): a row that is a plain choice is a live control
// (the change applies at once, through the row's own setter, with Undo and ⌘Z), the others open Settings on their row. Esc closes the
// panel, then leaves. Native pages draw above the shell's DOM, so the layer holds the occlusion like other overlays (pages become
// pictures while it is up). Loaded on demand by LayoutEditHost.tsx; point.ts holds the state, partRegistry.ts the parts and
// pointControls.ts the live controls. Over an app that names its parts, the part is the app's own (pointFrame.ts), and its panel
// opens that app's settings at the part's section; Tab and the arrows step into those parts too, right after the pane's body. When
// a part's setting is a plain choice, the panel changes it in place, with Undo (pointAppControls.ts); a part may name a few settings.
// While pointing, every part that can be picked is faintly outlined (the map: "the window turns into a diagram of itself"), the
// shell's and each app's named parts, so a part is found before the pointer reaches it; the map is hidden while a panel is open.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, Portal, Segmented, Select, Toggle, formatShortcut, useFieldId, useFocusScope, useOverlayHold, useOverlayReady, useExit } from "@mini/kit";
import { announce } from "../../state/announce";
import { SECTION_LABELS, type Part, type PartSetting } from "./partRegistry";
import { controlFor, type PartControl } from "./pointControls";
import { boxOf } from "./shellRegions";
import { appPartFrom, changePartSetting, closePart, leavePointing, openAppSettings, openPart, openSetting, openedFrom, partName, partOf, pointPhase, pointTarget, pointTargets, pointUndo, stopPointing, targetAt, undoPointChange } from "./point";
import { appControlKind, appPartValues, appValueOf, changeAppPartSetting, forgetAppPartValues, heldReason, heldWords, loadAppPartValues, numberRange, rangeWords, readTypedNumber, stepNumber, typedWords, valueWords, type AppControlKind, type AppValue, type NumberRange } from "./pointAppControls";
import { labPoint, labPointLive } from "../../state/labSignals";
import { paneAround, paneOfFramePart, framePaneWord, splitOf, splitWords, type SplitOf } from "./pointSplit";
import { partOfTotal, partStyleWords, pointingWords } from "./pointCount";
import { APP_SECTION_LABELS, appNameOf, appSettingsOf, askFrameLists, clearFramePart, frameListsSeen, settingsOfPart, showFramePart, type AppSettingInfo, framePart, framePartFor, heldFramePart, pointStops, probeFrame, stepStop, type FramePart } from "./pointFrame";
import "./point.css";

export const POINT_START = "Change it by pointing. Point at a part of Mini, or use Tab and the arrow keys to move between parts. Enter shows its settings. Escape leaves.";
const HINT = "Point at a part · Tab moves · Enter shows its settings · Esc leaves";

/**
 * What is said of the split when a panel opens: " Split: Notes and Agent.", with the pane first (" Notes pane 2. Split: …") where the
 * panel's own name does not already say it (an app's own part). Nothing outside a split.
 */
const splitSaid = (s: SplitOf | null, withPane = false): string => (s ? `${withPane ? ` ${s.pane}.` : ""} Split: ${s.panes}.` : "");

/** The hub's line under a panel's name in a split: "Notes pane · Split: Notes and Agent". Nothing outside a split. */
function SplitLine({ id, split }: { id: string; split: SplitOf | null }) {
  return split ? <span id={id} class="pt-split" data-point-split="">{splitWords(split)}</span> : null;
}

const say = (el: HTMLElement) => { const p = partOf(el); announce(`${partName(el)}. ${partOfTotal(p?.settings.length ?? 0)}.`, { key: "point" }); };

/** Re-measure on anything that can move a part: resize, scroll, the shell's DOM (rAF-throttled). */
function useTick(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    let raf = 0;
    const bump = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; setN((x) => x + 1); }); };
    window.addEventListener("resize", bump);
    document.addEventListener("scroll", bump, true);
    const shell = document.querySelector(".shell");
    const mo = shell && typeof MutationObserver !== "undefined" ? new MutationObserver(bump) : null;
    if (shell) mo?.observe(shell, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden"] });
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", bump); document.removeEventListener("scroll", bump, true); mo?.disconnect(); };
  }, []);
  return n;
}

export default function PointOverlay() {
  return <Portal><PointLayer /></Portal>;
}

function PointLayer() {
  useOverlayHold("point");
  const ready = useOverlayReady();
  const tick = useTick();
  const root = useRef<HTMLDivElement>(null);
  const ph = pointPhase.value;
  const target = pointTarget.value;
  // Parts that are gone (a pane closed, the sidebar collapsed) drop out on the next tick.
  const targets = useMemo(() => pointTargets(), [tick]);
  const live = target?.isConnected ? target : null;
  // The window as a diagram of itself (settings.html#point): while pointing, every part that can be picked, the shell's and the named
  // parts of each app frame that listed them, is faintly outlined, so a part is found before the pointer reaches it. Only drawn.
  const seen = frameListsSeen.value;
  const map = useMemo(() => (ph === "pointing" ? mapOf(targets) : []), [targets, seen, ph]);
  // The hub's "Pointing: 143 settings, 5 targets": Mini's settings, counted, and the parts on the map now (pointCount.ts).
  const tally = labPoint.value ? pointingWords(map.length) : "";

  useEffect(() => {
    // A gesture opens straight into a part's panel, which says its own name and takes focus.
    // With the count (pointCount.ts): how many settings Mini holds and how many parts can be picked now, as the layer's top line says.
    if (pointPhase.peek() === "pointing") {
      const counted = pointingWords(mapOf(pointTargets()).length);
      announce(counted ? `${POINT_START} ${counted}.` : POINT_START);
      root.current?.focus({ preventScroll: true });
    }
    const onKey = (e: KeyboardEvent) => {
      const phase = pointPhase.peek();
      if (phase === "off") return;
      if (phase === "open") {
        // The panel moves focus and arrows itself; Escape goes back to pointing, and ⌘Z (Ctrl+Z) undoes the panel's last change.
        // While a number typed into its field waits for Enter, both are the field's own (Escape keeps the saved value).
        if (e.target instanceof HTMLElement && e.target.hasAttribute("data-point-draft")) return;
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePart(); return; }
        if ((e.key === "z" || e.key === "Z") && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && pointUndo.peek().length) {
          e.preventDefault(); e.stopPropagation(); undoPointChange();
        }
        return;
      }
      const cur = pointTarget.peek();
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); leavePointing(); announce("Left pointing."); return; }
      const dir = e.key === "Tab" ? (e.shiftKey ? -1 : 1) : e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
      if (dir) {
        e.preventDefault(); e.stopPropagation();
        // The shell's parts and, after a pane's body, the named parts its app listed (pointFrame.ts), in reading order.
        const targets = pointTargets();
        const here = cur?.isConnected ? cur : null;
        const next = stepStop(pointStops(targets), here, framePartFor(here)?.part.id ?? null, dir);
        clearFramePart();
        if (next) { pointTarget.value = next.el; if (next.fp) showFramePart(next.fp); else say(next.el); }
        askFrameLists(targets);
        return;
      }
      if ((e.key === "Enter" || e.key === " ") && cur) { e.preventDefault(); e.stopPropagation(); openPart(cur); }
    };
    // Switched away: do not leave the layer (or its panel) up. A list opening from one of the panel's selects is drawn by the system
    // and can blur the window on some platforms; that is not leaving.
    const onBlur = () => {
      const a = document.activeElement;
      if (a instanceof HTMLSelectElement && a.closest(".pt-panel")) return;
      stopPointing();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onBlur);
    return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("blur", onBlur); };
  }, []);

  // Back from the popover: the layer takes the keyboard again, so Tab and Escape keep working.
  // Each app frame on screen is asked for its named parts, so Tab and the arrows can step into them.
  useEffect(() => { if (ph === "pointing") { root.current?.focus({ preventScroll: true }); askFrameLists(pointTargets()); } }, [ph]);

  const move = (e: PointerEvent) => {
    if (pointPhase.peek() !== "pointing") return;
    const t = targetAt(e.clientX, e.clientY, targets);
    if (t && t !== pointTarget.peek()) { pointTarget.value = t; say(t); }
    else if (!t && pointTarget.peek()) pointTarget.value = null;
    // Over an app's frame: ask the app what is there (an app that names its parts answers; pointFrame.ts).
    probeFrame(t, e.clientX, e.clientY);
  };
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    // A press outside the open panel closes it (what was changed stays) and pointing goes on.
    if (pointPhase.peek() === "open") { closePart(); return; }
    const t = targetAt(e.clientX, e.clientY, targets);
    if (t) openPart(t);
  };

  // A part inside an app frame, when the app named one there: outlined and named instead of the pane.
  const fp = live ? framePartFor(live, ph === "open" ? heldFramePart.value : framePart.value) : null;
  const fpKey = fp ? `${fp.itemId}/${fp.part.id}` : "";
  useEffect(() => {
    if (fp && pointPhase.peek() === "pointing") announce(`${fp.part.label} in ${framePaneWord(fp, appNameOf(fp.appId))}. Its settings are in ${appNameOf(fp.appId)} settings.`, { key: "point" });
  }, [fpKey]);
  const r = fp ? fp.box : live ? boxOf(live) : null;
  const part = live ? partOf(live) : undefined;
  // Two panes of one app: an app's own part names its pane ("Notes list · Notes pane 2"), as a shell part in a pane does.
  const name = fp ? `${fp.part.label} · ${framePaneWord(fp, appNameOf(fp.appId))}` : live ? partName(live) : "";
  // A change from the panel can move or remove the part (collapsing the sidebar): the panel stays where it was.
  const lastOpen = useRef<{ el: HTMLElement; name: string; part: Part; box: { x: number; y: number; w: number; h: number } } | null>(null);
  if (ph !== "open") lastOpen.current = null;
  else if (live && r && part && r.w > 0 && r.h > 0) lastOpen.current = { el: live, name, part, box: r };
  else if (lastOpen.current && lastOpen.current.el !== target) lastOpen.current = null;
  const shown = ph === "open" ? lastOpen.current : null;
  const tagTop = r ? (r.y - 24 < 2 ? r.y + 4 : r.y - 24) : 0;
  return (
    <>
      <div ref={root} class="pt" data-mle-ui="" data-ready={ready ? "1" : "0"} role="application" aria-label="Change it by pointing: pick a part of Mini" tabIndex={-1}
        onPointerMove={move} onPointerDown={down} onContextMenu={(e) => { e.preventDefault(); stopPointing(); }}>
        {map.length > 0 && <div class="pt-map" aria-hidden="true" data-parts={map.length}>
          {map.map((b, i) => <div key={i} class="pt-ghost" style={{ left: b.x, top: b.y, width: b.w, height: b.h }} />)}
        </div>}
        {r && <div class={`pt-box${ph === "open" ? " sel" : ""}`} style={{ left: r.x, top: r.y, width: r.w, height: r.h }} />}
        {r && <div class="pt-tag" style={{ left: Math.max(4, r.x), top: tagTop }}>{name}{fp ? <span class="pt-n">{appNameOf(fp.appId)} settings</span> : part && <span class="pt-n">{partOfTotal(part.settings.length)}</span>}</div>}
        {ph === "pointing" && <div class="pt-hint" aria-hidden="true">{tally && <span class="pt-tally" data-point-tally="">{tally}</span>}{HINT}</div>}
      </div>
      {ph === "open" && fp ? <AppPartPanel key={fpKey} fp={fp} ready={ready} />
        : shown && <PartPanel key={keyOf(shown.el)} el={shown.el} name={shown.name} part={shown.part} anchor={shown.box} ready={ready} />}
    </>
  );
}

/** Every pickable part's box, in reading order: the shell's parts and, after a pane's body, the parts its app named (pointFrame.ts). */
export function mapOf(targets: readonly HTMLElement[]): { x: number; y: number; w: number; h: number }[] {
  return pointStops(targets).map((s) => (s.fp ? s.fp.box : boxOf(s.el))).filter((b) => b.w > 0 && b.h > 0);
}

/** A key per part element, so a panel for another part (or another pane's header) starts fresh. */
const elKeys = new WeakMap<HTMLElement, number>();
let elSeq = 0;
function keyOf(el: HTMLElement): number {
  let k = elKeys.get(el);
  if (k === undefined) { k = ++elSeq; elKeys.set(el, k); }
  return k;
}

/** Where the panel goes: under a short part, beside a tall one (the sidebar); measured and kept inside the window after layout. */
const PANEL_W = 300;
function anchorOf(r: { x: number; y: number; w: number; h: number }): { x: number; y: number } {
  if (r.h <= 240) return { x: r.x, y: r.y + r.h + 6 };
  if (r.x + r.w + 8 + PANEL_W <= window.innerWidth) return { x: r.x + r.w + 8, y: r.y + 12 };
  return { x: Math.max(8, r.x - PANEL_W - 8), y: r.y + 12 };
}

/**
 * The part's settings, in place: a non-modal dialog by the part. Tab moves through its controls (and stays inside), a segmented
 * control's arrows choose, Escape and a press outside go back to pointing (the layer handles both), ⌘Z undoes.
 */
function PartPanel({ el, name, part, anchor, ready }: { el: HTMLElement; name: string; part: Part; anchor: { x: number; y: number; w: number; h: number }; ready: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useExit(ref);
  const ids = useFieldId("pt");
  const at = anchorOf(anchor);
  const [pos, setPos] = useState(at);
  const first = part.settings[0];
  const live = part.settings.filter((s) => controlFor(s)).length;
  // In a split, which pane this is and what the split holds (the hub's "Notes pane · Split: Notes and Agent"). Only words.
  const split = splitOf(paneAround(el));
  const undo = pointUndo.value.at(-1);
  // Undo from its button: when the button goes (nothing left to undo), focus moves to the control that was put back.
  const undoAndRefocus = (key: string) => {
    undoPointChange();
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el || el.contains(document.activeElement)) return;
      const row = key.slice(key.indexOf("/") + 1);
      el.querySelector<HTMLElement>(`[data-point-setting="${row}"] [role="tab"][aria-selected="true"], [data-point-setting="${row}"] select, .pt-ctl select, .pt-link, button`)?.focus({ preventScroll: true });
    });
  };
  useFocusScope(ref, { trap: true, restore: false, first: '.pt-ctl [role="tab"][aria-selected="true"], .pt-ctl select, .pt-link' });
  useEffect(() => {
    announce(`${name}.${splitSaid(split)} ${partStyleWords(part.settings.length)}.${live ? ` ${live === 1 ? "One changes" : `${live} change`} here at once.` : ""}`, { key: "point" });
  }, [name]);
  // Keep it inside the window: measure after layout and nudge it back (as the kit's menus do).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth || PANEL_W, h = el.offsetHeight || 0;
    const left = Math.max(8, Math.min(at.x, window.innerWidth - w - 8));
    const top = Math.max(8, Math.min(at.y, window.innerHeight - h - 8));
    setPos((p) => (p.x === left && p.y === top ? p : { x: left, y: top }));
  }, [at.x, at.y, part.settings.length, !!undo]);
  return (
    <div ref={ref} class="pt-panel" role="dialog" aria-modal="false" aria-labelledby={`${ids}-t`} aria-describedby={split ? `${ids}-d ${ids}-s` : `${ids}-d`} data-mle-ui="" data-ready={ready ? "1" : "0"}
      style={{ left: pos.x, top: pos.y, width: PANEL_W }}>
      <div class="pt-head"><b id={`${ids}-t`}>{name} settings</b><span id={`${ids}-d`}>{partStyleWords(part.settings.length)}{live ? ". Changes apply at once" : ""}</span><SplitLine id={`${ids}-s`} split={split} /></div>
      <div class="pt-rows">
        {part.settings.map((s) => {
          const c = controlFor(s);
          return c ? <ControlRow key={`${s.section}/${s.row}`} s={s} c={c} /> : <LinkRow key={`${s.section}/${s.row}`} s={s} el={el} />;
        })}
      </div>
      <div class="pt-foot">
        {undo && <Button size="sm" label={`Undo ${undo.title}`} title={`Undo ${undo.title} (${formatShortcut("Mod+Z")})`} onClick={() => undoAndRefocus(undo.key)}>Undo</Button>}
        <span class="pt-grow" />
        {first && <Button size="sm" title={`Open in Settings (${formatShortcut("Mod+,")})`} onClick={() => openSetting(first, openedFrom(el))}>Open in Settings</Button>}
      </div>
    </div>
  );
}

/** A row that changes in place: its title and line, and the control Settings uses for it. */
function ControlRow({ s, c }: { s: PartSetting; c: PartControl }) {
  const value = c.get();
  const options = c.options();
  const pick = (v: string) => changePartSetting(s, v);
  return (
    <div class="pt-row" data-point-setting={s.row}>
      <div class="pt-row-t" aria-hidden="true"><span class="pt-title">{s.title}</span><span class="pt-sub">{s.sub}</span></div>
      <div class="pt-ctl">
        {c.kind === "segmented"
          ? <Segmented<string> label={s.title} value={value} onChange={pick} items={options.map((o) => ({ value: o.value, label: o.label }))} />
          : <Select<string> ariaLabel={s.title} value={value} onChange={pick} options={options.map((o) => ({ value: o.value, label: o.label }))} />}
      </div>
    </div>
  );
}

/** A row that is more than a choice: it opens Settings on its row. */
function LinkRow({ s, el }: { s: PartSetting; el: HTMLElement }) {
  return (
    <button type="button" class="pt-link" data-point-setting={s.row} onClick={() => openSetting(s, openedFrom(el))}>
      <span class="pt-row-t"><span class="pt-title">{s.title}</span><span class="pt-sub">{s.sub}</span></span>
      <span class="sr-only">. Opens in {SECTION_LABELS[s.section] ?? "Settings"} settings</span>
      <span class="pt-go" aria-hidden="true"><Icon name="right" size={13} /></span>
    </button>
  );
}

/**
 * A part inside an app frame: what it is and where its settings live. The app's settings are its own page (Library › the app). The
 * part names a row of that page, and may name a few more that also style it (the Terminal's screen: font size, font, cursor,
 * colours); the panel lists each, in the app's own words. A row that is a plain choice (a switch or one of a list) changes in place,
 * saved as that page saves it, with Undo (pointAppControls.ts); any other row only opens that page on its own row.
 */
function AppPartPanel({ fp, ready }: { fp: FramePart; ready: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useExit(ref);
  const ids = useFieldId("pt");
  const app = appNameOf(fp.appId);
  const [defs, setDefs] = useState<AppSettingInfo[] | null>(null);
  useEffect(() => { let on = true; void appSettingsOf(fp.appId).then((d) => { if (on) setDefs(d); }); return () => { on = false; }; }, [fp.appId]);
  const settings = useMemo(() => (defs ? settingsOfPart(defs, fp.part) : []), [defs, fp.part]);
  const kinds = settings.map((s) => appControlKind(fp.appId, s));
  const anyKind = kinds.some(Boolean);
  // A plain choice reads the app's values now; until they arrive (or if they never do) its row opens the app's settings.
  useEffect(() => {
    if (anyKind) void loadAppPartValues(fp.appId);
    return () => { forgetAppPartValues(); };
  }, [fp.appId, anyKind]);
  const vals = appPartValues.value;
  const loaded = !!vals && vals.appId === fp.appId;
  const live = loaded && anyKind;
  const undo = pointUndo.value.at(-1);
  const split = splitOf(paneOfFramePart(fp));
  const where = APP_SECTION_LABELS[fp.part.section];
  const at = anchorOf(fp.box);
  const [pos, setPos] = useState(at);
  // The page lights the part's first row if the app has it, else the section; a row's own link lights that row.
  const open = (row = fp.part.row) => openAppSettings(fp.appId, fp.part.section, row, appPartFrom(fp.part));
  // Undo from its button: when the button goes (nothing left to undo), focus moves to a control of the panel. That control is off
  // while the app saves, so focus waits on the panel itself until then. Left on the page, the shell's focus keeper would hand it to
  // the app's frame, the window would lose focus and pointing would end with the panel.
  const [refocus, setRefocus] = useState(0);
  const undoAndRefocus = () => {
    if (!undoPointChange() || pointUndo.peek().length) return;
    ref.current?.focus({ preventScroll: true });
    setRefocus((n) => n + 1);
  };
  const saving = vals?.saving ?? null;
  useEffect(() => {
    const el = ref.current;
    if (!refocus || saving || !el) return;
    const a = document.activeElement;
    if (a && a !== el && el.contains(a)) return;
    el.querySelector<HTMLElement>('.pt-ctl select:not(:disabled), .pt-row [role="switch"]:not(:disabled), .pt-link, button')?.focus({ preventScroll: true });
  }, [refocus, saving]);
  useFocusScope(ref, { trap: true, restore: false, first: '.pt-ctl select, .pt-row [role="switch"], .pt-link, button' });
  useEffect(() => {
    if (!defs) return;
    const titles = settings.map((s) => s.title).join(", ");
    const here = anyKind ? (settings.length > 1 ? " Its plain choices change here at once." : " It changes here at once.") : "";
    announce(`${fp.part.label} settings.${splitSaid(split, true)} In ${app} settings${settings.length ? `, ${titles}` : `, under ${where}`}.${here}`, { key: "point" });
  }, [fp.part.id, !!defs]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth || PANEL_W, h = el.offsetHeight || 0;
    const left = Math.max(8, Math.min(at.x, window.innerWidth - w - 8));
    const top = Math.max(8, Math.min(at.y, window.innerHeight - h - 8));
    setPos((p) => (p.x === left && p.y === top ? p : { x: left, y: top }));
  }, [at.x, at.y, settings.length, live, !!undo]);
  return (
    <div ref={ref} class="pt-panel" role="dialog" aria-modal="false" aria-labelledby={`${ids}-t`} aria-describedby={split ? `${ids}-d ${ids}-s` : `${ids}-d`} data-mle-ui="" data-ready={ready ? "1" : "0"}
      data-point-app={fp.appId} tabIndex={-1} style={{ left: pos.x, top: pos.y, width: PANEL_W }}>
      <div class="pt-head"><b id={`${ids}-t`}>{fp.part.label} settings</b><span id={`${ids}-d`}>{live ? `Changes apply at once and are saved in ${app} settings` : `${app} keeps them in its own settings`}</span><SplitLine id={`${ids}-s`} split={split} /></div>
      <div class="pt-rows">
        {settings.length
          ? settings.map((s, i) => {
            const kind = kinds[i];
            if (kind && loaded && vals) return <AppControlRow key={s.key} appId={fp.appId} app={app} s={s} kind={kind} value={appValueOf(fp.appId, s, vals.values[s.key])} busy={vals.saving !== null} />;
            // With changes in place on, a plain choice that still only opens the app's settings says why (the Agent's, a lab, a guard).
            const plain = s.type === "boolean" || (s.type === "enum" && (s.options?.length ?? 0) >= 2) || (s.type === "number" && !!numberRange(fp.appId, s.key));
            const held = plain && labPointLive.value ? heldReason(fp.appId, s) : undefined;
            return (
              <button key={s.key} type="button" class="pt-link" data-point-setting={s.key} onClick={() => open(s.key)}>
                <span class="pt-row-t"><span class="pt-title">{s.title}</span><span class="pt-sub">{s.description ?? `Opens on its row in ${app} settings.`}</span>{held && <span class="pt-sub" data-point-held={held}>{heldWords(held, app)}</span>}</span>
                <span class="sr-only">. Opens in {app} settings</span>
                <span class="pt-go" aria-hidden="true"><Icon name="right" size={13} /></span>
              </button>
            );
          })
          : <div class="pt-row"><span class="pt-row-t"><span class="pt-sub">{`Under ${where} in ${app} settings.`}</span></span></div>}
        {live && vals?.note && <div class="pt-row" data-point-note=""><span class="pt-sub">{vals.note}</span></div>}
      </div>
      <div class="pt-foot">
        {undo && <Button size="sm" label={`Undo ${undo.title}`} title={`Undo ${undo.title} (${formatShortcut("Mod+Z")})`} onClick={undoAndRefocus}>Undo</Button>}
        <span class="pt-grow" />
        <Button size="sm" title={`Open in ${app} settings (${formatShortcut("Mod+,")})`} onClick={() => open()}>{`Open in ${app} settings`}</Button>
      </div>
    </div>
  );
}

/** An app's setting that changes in place: a switch, the list its settings page shows (same words, the option as written), or a number. */
function AppControlRow({ appId, app, s, kind, value, busy }: { appId: string; app: string; s: AppSettingInfo; kind: AppControlKind; value: AppValue; busy: boolean }) {
  const pick = (v: AppValue) => changeAppPartSetting(appId, app, s, v);
  const range = kind === "number" ? numberRange(appId, s.key) : undefined;
  if (range && typeof value === "number") return <AppNumberRow s={s} app={app} range={range} value={value} busy={busy} pick={pick} />;
  if (kind === "switch") {
    return (
      <div class="pt-row pt-row-sw" data-point-setting={s.key}>
        <div class="pt-row-t" aria-hidden="true"><span class="pt-title">{s.title}</span>{s.description && <span class="pt-sub">{s.description}</span>}</div>
        <Toggle label={s.title} on={value === true} disabled={busy} onChange={pick} />
      </div>
    );
  }
  return (
    <div class="pt-row" data-point-setting={s.key}>
      <div class="pt-row-t" aria-hidden="true"><span class="pt-title">{s.title}</span>{s.description && <span class="pt-sub">{s.description}</span>}</div>
      <div class="pt-ctl">
        <Select<string> ariaLabel={s.title} value={String(value)} disabled={busy} onChange={pick} options={(s.options ?? []).map((o) => ({ value: o, label: o }))} />
      </div>
    </div>
  );
}

/**
 * An app's number with a range Mini knows (pointAppControls.ts NUMBER_RANGES): a button each way, one step a press, never past the
 * app's own bounds. A button at a bound, or while the app saves, says it is unavailable but keeps the focus, so the panel never loses
 * it to the app's frame. Arrow keys on either button step too.
 *
 * The value between them is a field (a spin button): the up and down arrows step as the buttons do, and a number typed there is saved
 * only on Enter, held to the same bounds, with a line saying when a bound held it. Something that is not a number is refused with
 * a line and saves nothing. Escape or leaving the field puts the saved value back in it and changes nothing. While something typed
 * waits, Escape and ⌘Z are the field's own (the panel's layer leaves them to it: `data-point-draft`).
 */
function AppNumberRow({ s, app, range, value, busy, pick }: { s: AppSettingInfo; app: string; range: NumberRange; value: number; busy: boolean; pick: (v: AppValue) => Promise<boolean> }) {
  const ids = useFieldId("ptn");
  const [draft, setDraft] = useState<string | null>(null);
  const [line, setLine] = useState("");
  const saved = valueWords(value);
  const typing = draft !== null && draft !== saved;
  const down = stepNumber(range, value, -1), up = stepNumber(range, value, 1);
  const go = (to: number) => { setDraft(null); setLine(""); if (!busy && to !== value) void pick(to); };
  const onKey = (e: KeyboardEvent) => {
    const dir = e.key === "ArrowUp" || e.key === "ArrowRight" ? 1 : e.key === "ArrowDown" || e.key === "ArrowLeft" ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    go(dir > 0 ? up : down);
  };
  const commit = () => {
    if (draft === null || busy) return;
    const t = readTypedNumber(range, draft);
    const words = typedWords(t, range, s.title, app);
    setLine(words);
    if (!t.ok) { announce(words, { key: "point" }); return; }
    setDraft(null);
    if (t.value === value) { announce(words || `${s.title} stays at ${saved}.`, { key: "point" }); return; }
    // A held value is said after the change itself, which says the new value first.
    void pick(t.value).then((ok) => { if (ok && words) announce(words, { key: "point" }); });
  };
  const keep = (said: boolean) => {
    if (draft === null) return;
    setDraft(null);
    setLine("");
    if (said && typing) announce(`${s.title} kept at ${saved}.`, { key: "point" });
  };
  const onFieldKey = (e: KeyboardEvent) => {
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); commit(); return; }
    if (e.key === "Escape" && draft !== null) { e.preventDefault(); e.stopPropagation(); keep(true); return; }
    // Up and down step as the buttons do; left and right move the caret in what is typed.
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      e.stopPropagation();
      go(e.key === "ArrowUp" ? up : down);
    }
  };
  const off = (to: number) => busy || to === value;
  const hint = line || (typing ? `Press Enter to set ${s.title}, or Escape to keep ${saved}.` : "");
  return (
    <div class="pt-row pt-row-sw pt-row-num" data-point-setting={s.key}>
      <div class="pt-row-t" aria-hidden="true">
        <span class="pt-title">{s.title}</span>
        {s.description && <span class="pt-sub">{s.description}</span>}
        {hint && <span class="pt-sub pt-num-say" data-point-say={line ? "said" : "pending"}>{hint}</span>}
      </div>
      <fieldset class="pt-num" aria-label={s.title}>
        <button type="button" class="btn sm" data-point-step="down" aria-label={`Decrease ${s.title}`} title={`Decrease ${s.title}`} aria-disabled={off(down) ? "true" : undefined} onClick={() => go(down)} onKeyDown={onKey}>
          <Icon name="minus" size={12} />
        </button>
        <input type="text" inputMode="decimal" class="inp pt-num-v" role="spinbutton" aria-label={s.title} autoComplete="off" spellcheck={false}
          aria-valuenow={value} aria-valuemin={range.min} aria-valuemax={range.max} aria-valuetext={saved} aria-describedby={`${ids}-h`}
          aria-invalid={line && draft !== null ? "true" : undefined} readOnly={busy} value={draft ?? saved}
          data-point-draft={typing ? "" : undefined}
          onInput={(e) => { setDraft((e.target as HTMLInputElement).value); setLine(""); }}
          onKeyDown={onFieldKey} onBlur={() => keep(true)} />
        <span id={`${ids}-h`} class="sr-only">{`Type a number, ${rangeWords(range)}, and press Enter.`}</span>
        <button type="button" class="btn sm" data-point-step="up" aria-label={`Increase ${s.title}`} title={`Increase ${s.title}`} aria-disabled={off(up) ? "true" : undefined} onClick={() => go(up)} onKeyDown={onKey}>
          <Icon name="plus" size={12} />
        </button>
      </fieldset>
    </div>
  );
}
