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
import { SWIPE_PX, TOP_EDGE_PX } from "../state/chromeOnDemandModel";
import { recdoRecording } from "../state/recdoStore";
import { islandEntries, islandOpen } from "../state/store";
import { hasActivities } from "../state/islandActivities";
import { isEditing } from "../state/layoutEdit";
import { shellStageMode } from "../state/stageMode";
import { micActive } from "./micRuntime";
import { takeover } from "./voice/hostState";
import { broadcast, handleCentrally } from "./bridge";
import { syncFrameLayerNow } from "./layer/placeNow";
import { windowDrag } from "./windowDrag";
import "./chromeOnDemand.css";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** The band's first control: where F6 puts focus once the band is back. */
function focusBand(): void {
  document.querySelector<HTMLElement>(".topband button:not([disabled])")?.focus();
}

/** A way back pressed in an app frame or in the shell. F6 also moves focus into the band; Alt is not the Mac's (⌥ is Option there). */
export function backByKey(act: "f6" | "alt"): void {
  if (!bandSettled.peek()) return;
  if (act === "alt" && isMac) return;
  bringBandBack(act);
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
  useLayoutEffect(() => { chromeHold.value = hold; }, [hold]);
  useLayoutEffect(() => () => { chromeHold.value = null; }, []);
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
        if (bandSettled.peek()) { e.preventDefault(); backByKey("f6"); }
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
    const onFocus = (e: FocusEvent) => { if (bandSettled.peek() && e.target instanceof Element && e.target.closest(".topband")) bringBandBack("focus"); };
    const onMove = (e: PointerEvent) => {
      if (!bandSettled.peek() || e.clientY > TOP_EDGE_PX) return;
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

/**
 * Mounted once in Frame. `band`: the shell draws its top band (a theme's frame draws its own chrome, and then nothing here
 * applies). `traffic`: macOS' traffic lights are over the window's corner, so the tab stands behind them.
 */
export function ChromeSeam({ band, traffic }: { band: boolean; traffic: boolean }) {
  const on = labChromeOnDemand.value;
  useHold(band);
  useWaysBack(on);
  const settled = on && bandSettled.value;
  // The stage moved: place the app frames and native pages over their slots in this same frame.
  useLayoutEffect(() => { syncFrameLayerNow(); }, [settled]);
  const swipe = useRef<{ id: number; y: number } | null>(null);
  if (!settled || !band) return null;
  return (
    <div class="cod-seam">
      {traffic && <span class="cod-tab cod-tab-mac" aria-hidden="true" onMouseDown={windowDrag} />}
      <button type="button" class="cod-grip nodrag" aria-label="Show the top bar" aria-keyshortcuts={isMac ? "F6" : "F6 Alt"} title={`Show the top bar (F6${isMac ? "" : " or Alt"})`}
        onClick={(e) => {
          const doc = e.currentTarget.ownerDocument;
          const owned = bandSettled.peek() && e.detail === 0 && doc.hasFocus() && doc.activeElement === e.currentTarget;
          bringBandBack("grip");
          if (owned) focusBand();
        }}
        onPointerDown={(e) => { swipe.current = { id: e.pointerId, y: e.clientY }; try { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* not capturable */ } }}
        onPointerMove={(e) => { const s = swipe.current; if (s && s.id === e.pointerId && e.clientY - s.y > SWIPE_PX) { swipe.current = null; bringBandBack("swipe"); } }}
        onPointerUp={() => { swipe.current = null; }}
        onPointerCancel={() => { swipe.current = null; }}>
        <i aria-hidden="true" />
      </button>
    </div>
  );
}
