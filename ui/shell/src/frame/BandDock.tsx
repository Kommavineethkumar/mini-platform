import { AppIcon, IconButton } from "@mini/kit";
import { useRef } from "preact/hooks";
import { api } from "../api/client";
import { BAND_DOCK_H, BAND_DOCK_MAX_H, BAND_DOCK_MIN_H, BAND_DOCK_STEP, bandDock, bandDockItem, bandDockResizing, clampBandDockHeight, clearBandDock, foldBandDock, sizeBandDock } from "../state/bandDock";
import { appById, openView, titles, winH } from "../state/store";
import { FrameSlot } from "./layer/FrameLayer";

/** Height of the strip's own header row, and so of the whole strip while it is folded. */
export const BAND_DOCK_BAR_H = 36;
/** What a tall strip always leaves of the window for the top bar and the workspace. */
const BAND_DOCK_KEEP = 280;

/**
 * The height an unfolded strip shows for a chosen height in a window this tall: a short window keeps room for the
 * workspace below, whatever height was chosen on a taller one.
 */
const shownHeight = (chosen: number, windowH: number) => Math.max(BAND_DOCK_MIN_H, Math.min(chosen, windowH - BAND_DOCK_KEEP));

/** The height the docked strip takes from the main area right now (0 when nothing is docked). */
export function bandDockHeight(): number {
  const v = bandDock.value;
  if (!v) return 0;
  if (v.folded) return BAND_DOCK_BAR_H;
  return shownHeight(v.height ?? BAND_DOCK_H, winH.value);
}

/** A drag of the strip's edge: where it started, the height it asks for now, and the elements it moves meanwhile. */
interface GripDrag { y: number; h: number; to: number; raf: number; grip: HTMLElement; main: HTMLElement | null }

/**
 * Show a dragged height. The strip's height is the `--bdock-h` CSS variable on `.main` (Frame.tsx), so a drag writes only
 * that and the grip's value: no signal changes, so neither the shell nor any app frame re-renders until the drag ends.
 */
function showDrag(d: GripDrag) {
  d.raf = 0;
  const visible = shownHeight(d.to, winH.peek());
  d.grip.setAttribute("aria-valuenow", String(visible));
  if (d.main) d.main.style.setProperty("--bdock-h", `${visible}px`);
  else sizeBandDock(d.to, false);
}

/** After a drag, the values the next render would write (it writes nothing when they did not change). */
function showSettled(d: GripDrag) {
  d.grip.setAttribute("aria-valuenow", String(shownHeight(bandDock.peek()?.height ?? BAND_DOCK_H, winH.peek())));
  const shown = bandDockHeight();
  if (!d.main) return;
  if (shown) d.main.style.setProperty("--bdock-h", `${shown}px`);
  else d.main.style.removeProperty("--bdock-h");
}

/** The strip's lower edge: drag it, or focus it and use the arrow keys, to make the docked view taller or shorter. */
function BandDockGrip({ height }: { height: number }) {
  const drag = useRef<GripDrag | null>(null);
  const viewport = winH.value;
  const end = (commit: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (d.raf) cancelAnimationFrame(d.raf);
    bandDockResizing.value = false;
    sizeBandDock(commit ? d.to : d.h);
    showSettled(d);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable window splitter (an <hr> cannot take pointer capture styling or a value)
    <div
      class="band-dock-grip"
      role="separator"
      tabIndex={0}
      aria-orientation="horizontal"
      aria-label="Resize docked view"
      aria-valuemin={BAND_DOCK_MIN_H}
      aria-valuemax={shownHeight(BAND_DOCK_MAX_H, viewport)}
      aria-valuenow={shownHeight(height, viewport)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const grip = e.currentTarget as HTMLElement;
        grip.setPointerCapture(e.pointerId);
        drag.current = { y: e.clientY, h: height, to: height, raf: 0, grip, main: grip.closest<HTMLElement>(".main") };
        bandDockResizing.value = true;
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        d.to = clampBandDockHeight(d.h + e.clientY - d.y);
        if (!d.raf) d.raf = requestAnimationFrame(() => showDrag(d)); // at most once a frame
      }}
      onPointerUp={() => end(true)}
      onPointerCancel={() => end(false)}
      onKeyDown={(e) => {
        const viewport = winH.peek();
        const visible = shownHeight(height, viewport);
        const to = e.key === "ArrowDown" ? visible + BAND_DOCK_STEP : e.key === "ArrowUp" ? visible - BAND_DOCK_STEP : e.key === "Home" ? BAND_DOCK_MIN_H : e.key === "End" ? BAND_DOCK_MAX_H : null;
        if (to === null) return;
        e.preventDefault();
        // A press at a visible limit should not overwrite a taller remembered dock.
        const next = shownHeight(clampBandDockHeight(to), viewport);
        if (next !== visible) sizeBandDock(next);
      }}
      onDblClick={() => sizeBandDock(BAND_DOCK_H)}
    />
  );
}

/**
 * The view docked under the top bar (state/bandDock.ts): one live app view that stays in sight above the workspace.
 * It is drawn inside `.main`, above the panes; the frame itself lives in the frame layer and is placed over the slot
 * here, so docking, folding and moving it back never reload it more than a normal move does.
 */
export function BandDock() {
  const v = bandDock.value;
  if (!v) return null;
  const item = bandDockItem(v);
  const name = appById.value.get(v.appId)?.manifest.name ?? "View";
  const live = titles.value[item.id]?.title ?? v.title;
  const toWorkspace = () => {
    clearBandDock();
    openView({ appId: v.appId, viewId: v.viewId, ...(v.params !== undefined ? { params: v.params } : {}) });
  };
  return (
    <section class={`band-dock${v.folded ? " is-folded" : ""}`} aria-label={`${name}, docked under the top bar`} data-mini-region="shell.banddock">
      <header class="band-dock-bar">
        <span class="ico" aria-hidden="true"><AppIcon src={api.iconUrl(v.appId)} size={16} fallback="box" /></span>
        <span class="app" dir="auto">{name}</span>
        {live && live !== name && <><span class="sep" aria-hidden="true">/</span><span class="ttl" dir="auto">{live}</span></>}
        <span style={{ flex: 1 }} />
        <IconButton icon="minus" label={v.folded ? "Show docked view" : "Fold docked view"} pressed={!!v.folded} onClick={() => foldBandDock(!v.folded)} />
        <IconButton icon="columns" label="Move to workspace" onClick={toWorkspace} />
        <IconButton icon="x" label="Close docked view" onClick={clearBandDock} />
      </header>
      {!v.folded && <div class="band-dock-body"><FrameSlot item={item} /></div>}
      {!v.folded && <BandDockGrip height={v.height ?? BAND_DOCK_H} />}
    </section>
  );
}
