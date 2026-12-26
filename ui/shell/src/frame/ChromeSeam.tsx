// Chrome on demand (labs.chromeond; shell.html#chrome-on-demand): the seam the top band settles into, and the four ways back.
// The band itself stays where it is, whole, in the accessibility tree; only its paint compresses (chromeOnDemand.css, keyed on
// the shell's `data-chrome="seam"`). The window's own buttons never hide: macOS draws its traffic lights over the corner and a
// tab sits behind them; on Windows the shell's caption buttons move into a corner tab at full size; Linux keeps its window
// manager's title bar outside the window. Ways back, none needing hover: the grip (press or swipe down), F6, a tap of Alt on
// Windows and Linux, the pointer at the top edge. Focus reaching the band also brings it back.
// Activity: the shell's own pages are heard here; app frames say `shell.busy` (kinds only) while the lab is on.
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { ALT_TAP_MS, chromeActOfKey } from "@mini/types/shellKeys";
import { labChromeOnDemand } from "../state/labSignals";
import { bandSettled, bringBandBack, chromeHold, noteBusy } from "../state/chromeOnDemand";
import { barAway, barHold, barPeek, peekBar, peekBarFocused, topBar, topHidden, unpeekBar } from "../state/bars";
import { occlude } from "../state/occlusion";
import { SWIPE_PX, TOP_EDGE_PX, type BackHow } from "../state/chromeOnDemandModel";
import { recdoRecording } from "../state/recdoStore";
import { islandEntries, islandOpen } from "../state/store";
import { hasActivities } from "../state/islandActivities";
import { isEditing } from "../state/layoutEdit";
import { shellStageMode } from "../state/stageMode";
import { focusFrontView } from "./focusReturn";
import { micActive } from "./micRuntime";
import { takeover } from "./voice/hostState";
import { broadcast, handleCentrally } from "./bridge";
import { syncFrameLayerNow } from "./layer/placeNow";
import { windowDrag } from "./windowDrag";
import "./chromeOnDemand.css";
import "./bars/barStates.css";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** The band's first control: where F6 puts focus once the band is back. */
function focusBand(): void {
  document.querySelector<HTMLElement>(".topband button:not([disabled])")?.focus();
}

/** The way back of whichever took the bar away: a bar the person hid comes over the page and goes again, one that stepped aside stays. */
function wayBack(how: BackHow): void {
  if (topHidden.peek()) { if (how === "focus") peekBarFocused(); else peekBar(how === "f6" ? "keys" : "pointer"); }
  else bringBandBack(how);
}

/** A way back pressed in an app frame or in the shell. F6 also moves focus into the band; Alt is not the Mac's (⌥ is Option there). */
export function backByKey(act: "f6" | "alt"): void {
  if (!barAway.peek()) return;
  if (act === "alt" && (isMac || topHidden.peek())) return;
  wayBack(act);
  if (act === "f6") focusBand();
}

let heard = false;
/** App frames' `shell.busy`: one second of typing or reading in that frame's view, or a way back pressed there. */
function hearFrames(): void {
  if (heard) return;
  heard = true;
  handleCentrally("shell.busy", (ctx, msg) => {
    if (msg.act === "type" || msg.act === "read") noteBusy(ctx.itemId, msg.act);
    else backByKey(msg.act);
  });
}

/** The pane a shell-drawn element is in (a core page), or null. */
const paneOf = (t: EventTarget | null): string | null => (t instanceof Element ? t.closest<HTMLElement>(".pane[data-pane]")?.dataset.pane ?? null : null);
const inField = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || t.matches("textarea, input:not([type=button], [type=checkbox], [type=radio], [type=range], [type=submit], [type=reset], [type=color], [type=file])"));

/** The band stays when the island or recorder needs it, while editing the layout, or when there is no band to settle. */
function useHold(band: boolean): void {
  const islandIdle = !islandOpen.value && !micActive.value && !hasActivities.value && islandEntries.value.every((e) => e.kind === "rest");
  const needsBand = !islandIdle || takeover.value !== "rest" || recdoRecording.value !== null;
  const hold = !band ? "frame" : shellStageMode.value !== "full-shell" ? "stage" : isEditing.value ? "edit" : needsBand ? "needs" : null;
  // Apply before paint: the recipe pill carries the only on-band Stop and Cancel, even when Record opens from the seam.
  // A bar that was hidden on purpose is held only by what waits for an answer or listens: work that goes on by itself does not bring it back.
  const asks = islandOpen.value || micActive.value || takeover.value !== "rest" || recdoRecording.value !== null || islandEntries.value.some((e) => e.kind === "needs" || e.kind === "listening");
  const held = hold === "needs" ? (asks ? hold : null) : hold;
  useLayoutEffect(() => { chromeHold.value = hold; barHold.value = held; }, [hold, held]);
  useLayoutEffect(() => () => { chromeHold.value = null; barHold.value = null; }, []);
}

/** Listen, while the lab is on, for activity in the shell's own pages and for the ways back that are keys or the pointer. */
function useWaysBack(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    hearFrames();
    // App frames: start telling the shell about typing and reading; a frame that loads later hears it with its `init` (AppFrame).
    broadcast({ type: "shell.chrome", watch: true });
    let altAt: number | null = null;
    const onDown = (e: KeyboardEvent) => {
      if (e.key === "Alt") { altAt = e.ctrlKey || e.metaKey || e.shiftKey || e.repeat ? null : Date.now(); return; }
      altAt = null;
      if (e.key === "F6" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        if (barAway.peek()) { e.preventDefault(); backByKey("f6"); }
        return;
      }
      const pane = paneOf(e.target);
      const act = pane ? chromeActOfKey(e, inField(e.target)) : null;
      if (pane && act) noteBusy(pane, act);
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key !== "Alt") return;
      const at = altAt;
      altAt = null;
      if (at !== null && Date.now() - at <= ALT_TAP_MS) backByKey("alt");
    };
    const onScroll = (e: Event) => { const pane = paneOf(e.target); if (pane) noteBusy(pane, "read"); };
    const onFocus = (e: FocusEvent) => { if (barAway.peek() && e.target instanceof Element && e.target.closest(".topband")) wayBack("focus"); };
    const onMove = (e: PointerEvent) => {
      if (!barAway.peek() || topHidden.peek() || e.clientY > TOP_EDGE_PX) return;
      // The window's own buttons sit in the corner tab: reaching for them is not asking for the band.
      if (e.target instanceof Element && e.target.closest(".cod-tab, .win-caption")) return;
      bringBandBack("top");
    };
    const blur = () => { altAt = null; };
    const cap = { capture: true, passive: true };
    window.addEventListener("keydown", onDown, true);
    window.addEventListener("keyup", onUp, true);
    // The person's own scrolling only (the wheel, a finger), never a page that scrolls itself.
    window.addEventListener("wheel", onScroll, cap);
    window.addEventListener("touchmove", onScroll, cap);
    document.addEventListener("focusin", onFocus);
    window.addEventListener("pointermove", onMove, cap);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("wheel", onScroll, cap);
      window.removeEventListener("touchmove", onScroll, cap);
      document.removeEventListener("focusin", onFocus);
      window.removeEventListener("pointermove", onMove, cap);
      window.removeEventListener("blur", blur);
      broadcast({ type: "shell.chrome", watch: false });
    };
  }, [on]);
}

let reach: ReturnType<typeof setTimeout> | undefined;
/** The pointer rested at the top edge: long enough not to be on its way out of the window. */
const REACH_MS = 90, LEAVE_MS = 320;
function reachSoon(): void { clearTimeout(reach); reach = setTimeout(() => peekBar("pointer"), REACH_MS); }

/** A menu, a card or a field of the bar is in use: it stays while it is. */
const barInUse = (bar: Element): boolean => islandOpen.peek() || !!bar.querySelector('[aria-expanded="true"]') || !!document.querySelector(".mini-menu-backdrop") || (barPeek.peek() === "keys" && bar.contains(document.activeElement));

/** A hidden bar that was asked for: it stands over the page, and goes when the pointer or the keyboard leaves it, or with Escape. */
function useHiddenBar(hidden: boolean, peek: "pointer" | "keys" | null): void {
  useEffect(() => { if (!hidden) clearTimeout(reach); }, [hidden]);
  useEffect(() => {
    const bar = document.querySelector<HTMLElement>(".shell > .topband");
    if (!hidden || !peek || !bar) return;
    const release = occlude("bar-peek");
    let away: ReturnType<typeof setTimeout> | undefined, over = peek === "pointer";
    const soon = () => { clearTimeout(away); away = setTimeout(() => { if (over) return; if (barInUse(bar)) { soon(); return; } const had = bar.contains(document.activeElement); unpeekBar(); if (had) focusFrontView(); }, LEAVE_MS); };
    const enter = () => { over = true; clearTimeout(away); };
    const leave = () => { over = false; soon(); };
    const key = (e: KeyboardEvent) => { if (e.key !== "Escape" || document.querySelector(".mini-menu-backdrop")) return; const back = bar.contains(document.activeElement); unpeekBar(); if (back) focusFrontView(); };
    bar.addEventListener("mouseenter", enter); bar.addEventListener("mouseleave", leave); bar.addEventListener("focusout", soon);
    window.addEventListener("keydown", key);
    // Opened from the grip or the edge the pointer is on the bar already, unless it went on before the bar was there.
    const start = setTimeout(() => { if (peek === "pointer" && !bar.matches(":hover")) leave(); }, REACH_MS * 4);
    return () => { release(); clearTimeout(away); clearTimeout(start); bar.removeEventListener("mouseenter", enter); bar.removeEventListener("mouseleave", leave); bar.removeEventListener("focusout", soon); window.removeEventListener("keydown", key); };
  }, [hidden, peek]);
}

/**
 * Mounted once in Frame. `band`: the shell draws its top band (a theme's frame draws its own chrome, and then nothing here
 * applies). `traffic`: macOS' traffic lights are over the window's corner, so the tab stands behind them.
 */
export function ChromeSeam({ band, traffic }: { band: boolean; traffic: boolean }) {
  const on = labChromeOnDemand.value, hidden = topHidden.value, peek = barPeek.value;
  useHold(band);
  useWaysBack(on || topBar.value === "hidden");
  useHiddenBar(hidden, peek);
  const settled = hidden || (on && bandSettled.value);
  // The stage moved: place the app frames and native pages over their slots in this same frame.
  useLayoutEffect(() => { syncFrameLayerNow(); }, [settled]);
  const swipe = useRef<{ id: number; y: number } | null>(null);
  if (!settled || !band) return null;
  return (
    <div class="cod-seam">
      {hidden && <div class="bar-edge nodrag" aria-hidden="true" onMouseEnter={() => reachSoon()} onMouseLeave={() => clearTimeout(reach)} onMouseDown={windowDrag} />}
      {traffic && <span class="cod-tab cod-tab-mac" aria-hidden="true" onMouseDown={windowDrag} />}
      <button type="button" class="cod-grip nodrag" aria-label="Show the top bar" aria-keyshortcuts={isMac ? "F6" : "F6 Alt"} title={`Show the top bar (F6${isMac ? "" : " or Alt"})`}
        onClick={(e) => {
          const doc = e.currentTarget.ownerDocument;
          const owned = barAway.peek() && e.detail === 0 && doc.hasFocus() && doc.activeElement === e.currentTarget;
          if (owned && topHidden.peek()) peekBar("keys"); else wayBack("grip");
          if (owned) focusBand();
        }}
        onMouseEnter={() => { if (hidden) reachSoon(); }} onMouseLeave={() => clearTimeout(reach)}
        onPointerDown={(e) => { swipe.current = { id: e.pointerId, y: e.clientY }; try { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* not capturable */ } }}
        onPointerMove={(e) => { const s = swipe.current; if (s && s.id === e.pointerId && e.clientY - s.y > SWIPE_PX) { swipe.current = null; wayBack("swipe"); } }}
        onPointerUp={() => { swipe.current = null; }}
        onPointerCancel={() => { swipe.current = null; }}>
        <i aria-hidden="true" />
      </button>
    </div>
  );
}
