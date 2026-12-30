import { blockedHostNotice } from "../../state/hostCompatibility";
// The frame layer (CONTRACT § 5, "Frame lifecycle"): every app iframe of the main window lives here, in a host
// element that is created once and never moved in the DOM (moving an iframe reloads it). Panes, the dock and the
// sidebar panel only render a <FrameSlot/> placeholder; the layer places each host over its placeholder's box
// with a transform, once per animation frame when something moved. A frame with no placeholder on screen is
// hidden (inert, `visibility {visible:false}`, `lifecycle {state:"hidden"}`) and stays alive until the
// keep-alive policy (state/frameLru.ts) discards it.
//
// Each host is its own Preact root, so no parent diff can ever reorder (and so reload) the iframes.
import { effect } from "@preact/signals";
import { h, render } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { effectiveLook } from "../../state/glass";
import type { ViewItem } from "../../state/layout";
import { isFrameVisible } from "../../state/frameVisibility";
import { discarding, markShown, type Mounted, mountedFrames, startFrameLifecycle, visibleFrames } from "../../state/frames";
import { startJobsAtStart } from "../../state/jobsAtStart";
import { occluded } from "../../state/occlusion";
import { innerIdOf, paneIdOf } from "../../state/otherWorkspaceModel";
import { lockedPanes } from "../../state/paneLocks";
import { focusDimActive, focusDimmed, focusLit, focusOnePane, paneDimmed } from "../../state/focusDimSignals";
import { registerStageFocus } from "../../state/stageMode";
import { appById, dragging, focused, isRuntimeWindow, layout, maxPanes, popFrameHandoff, sidebarMode, sidebarSheet, sidebarToggleStyle, sidebarWidth, soloPane, winW } from "../../state/store";
import { AppFrame } from "../AppFrame";
import type { Rect } from "../rect";
import { clearSeams, clipTo, fallbackSize, frameRadius, hasArea, hostTransform, onSheet, overlaps, placeIn, sameGeom, zFor, type Lift, type Stack } from "./geometry";
import { frameLeaves, landFrame, mayLeave } from "../paneLeave";
import { notifyPlaced } from "./placed";
import "./layer.css";
import { setFrameFollower, setFramePlacer, syncFrameLayerNow } from "./placeNow";
import { sidebarSliding } from "../sidebarSlide";

// ---------------------------------------------------------------- placeholders
const slots = new Map<string, HTMLElement[]>();
let observer: ResizeObserver | null = null;
let requestPlace: (followMs?: number) => void = () => {};
let requestSyncPlace: () => void = () => {};

export { syncFrameLayerNow };

/** Where a view's frame goes. Rendered by panes, the dock and the sidebar panel instead of the iframe itself. */
export function FrameSlot({ item }: { item: ViewItem }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const list = slots.get(item.id) ?? [];
    list.push(el);
    slots.set(item.id, list);
    observer?.observe(el);
    // Sync + place in a microtask before the browser paints this commit so workspace/app/tab switches never
    // leave an old frame visible over new chrome or flash blank for 1–2 animation frames.
    requestSyncPlace();
    requestPlace(450);
    return () => {
      const l = (slots.get(item.id) ?? []).filter((x) => x !== el);
      if (l.length) slots.set(item.id, l); else slots.delete(item.id);
      observer?.unobserve(el);
      requestSyncPlace();
      requestPlace(450);
    };
  }, [item.id]);
  const native = appById.value.get(item.appId)?.manifest.capabilities?.some((c) => c.id === "host.webview");
  return <div ref={ref} class="fl-slot" data-frame-slot={item.id} data-native-page={native ? "" : undefined} />;
}

/** The placeholder a frame should cover: the most recent one that is on screen. */
function pickSlot(id: string): { el: HTMLElement; box: DOMRect } | null {
  const list = slots.get(id);
  if (!list) return null;
  for (let i = list.length - 1; i >= 0; i--) {
    const el = list[i];
    if (!el.isConnected) continue;
    const box = el.getBoundingClientRect();
    if (box.width >= 2 && box.height >= 2) return { el, box };
  }
  return null;
}

// ---------------------------------------------------------------- one frame (its own root)
function LayerFrame({ id }: { id: string }) {
  const mounted = useRef<Mounted | undefined>(undefined);
  mounted.current = mountedFrames.value.get(id) ?? mounted.current; // one that goes stays drawn until the layer takes its host (`sync`)
  const m = mounted.current;
  // Keep a parked frame's own ShellApp binding even after switching to another workspace whose appById differs.
  const app = m ? (m.app ?? appById.value.get(m.item.appId)) : undefined;
  if (!m || !app) return null;
  const hidden = !visibleFrames.value.has(id) || discarding.value.has(id);
  const incompatible = blockedHostNotice(app);
  if (incompatible) return <div role="status" style={{ padding: "var(--sp-5)", display: hidden ? "none" : "block" }}>{incompatible}</div>;
  const handoff = isRuntimeWindow && m.item.appId !== "core" ? popFrameHandoff(m.item.id) : undefined;
  return <AppFrame item={m.item} app={app} contextOverride={m.context} hidden={hidden} layered handoff={handoff} />;
}

interface Host {
  div: HTMLDivElement;
  geom?: { r: { x: number; y: number; w: number; h: number }; t: string; o: string; z: number };
  visible: boolean;
  radius?: string;
  radiusKey?: string;
  radiusSlot?: HTMLElement;
  radiusGen?: number;
  cachedSlot?: HTMLElement;
  cachedPane?: HTMLElement | null;
  cachedSide?: HTMLElement | null;
  clip?: string;
  /** The opacity mirrored from a pane in flight (frame/paneSettle.ts); "" when the host has none of its own. */
  alpha?: string;
  covered: boolean;
  lifted: boolean;
  /** Its view is gone, and it waits for the word of the stage: a pane that was closed fades with its frame (paneLeave.ts). */
  held?: boolean;
}

/** How long a frame that was on screen waits for that word: two frames. */
const HELD_MS = 32;

/**
 * The frame's corners: its box's four live computed corners. Cached per host across continuous drag/resize frames
 * and invalidated whenever layout, look, soloPane, breakpoint, slot element, or clip cut state changes.
 */
function radiusOf(slotEl: HTMLElement, sheet?: { at: Rect; box: Rect; radius: string }, cut?: { top: boolean; bottom: boolean }): string {
  const box = slotEl.closest<HTMLElement>(".pane, .sb-panel, .pop");
  if (!box) return "0";
  const cs = getComputedStyle(box);
  const head = box.querySelector<HTMLElement>(":scope > .phead");
  // A slot cut at the top by the stage's edge has its header scrolled away: its top corners are the cut's, square.
  const bare = !!cut?.top || box.hasAttribute("data-bare") || !head || getComputedStyle(head).display === "none";
  const bl = cut?.bottom ? "0px" : cs.borderBottomLeftRadius || "0px";
  const own = {
    radius: bl, bare, bl,
    tl: cut?.top ? "0px" : cs.borderTopLeftRadius || "0px", tr: cut?.top ? "0px" : cs.borderTopRightRadius || "0px",
    br: cut?.bottom ? "0px" : cs.borderBottomRightRadius || "0px",
  };
  return frameRadius(sheet ? onSheet(own, sheet.at, sheet.box, sheet.radius) : own);
}

/** The stage (`.main`) in layer coordinates: the box a pane's frame is cut to when stacked panes scroll. */
function stageBox(layer: DOMRect, mainEl: HTMLElement | null): Rect | null {
  return mainEl ? placeIn(mainEl.getBoundingClientRect(), layer) : null;
}

/**
 * A theme frame's vertical seams wider than the shell's 1px line (`--frame-seam-width` on the grip), as grip boxes in layer
 * coordinates, unrounded so the trimmed slots meet the drawn bar's edges. Classic and no frame read nothing here.
 */
function frameSeams(layer: DOMRect): { boxes: Rect[]; width: number } | null {
  const f = document.documentElement.dataset.frame;
  if (!f || f === "classic") return null;
  const grips = [...document.querySelectorAll<HTMLElement>(".shell .panes > .grip.v")].filter((el) => el.getClientRects().length > 0);
  const first = grips[0];
  if (!first) return null;
  const width = Number.parseFloat(getComputedStyle(first).getPropertyValue("--frame-seam-width")) || 1;
  if (width <= 1) return null;
  const boxes = grips.map((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left - layer.left, y: r.top - layer.top, w: r.width, h: r.height };
  });
  return { boxes, width };
}

function frameSheet(layer: DOMRect, mainEl: HTMLElement | null): { box: Rect; radius: string } | null {
  const f = document.documentElement.dataset.frame;
  if (!f || f === "classic") return null;
  if (!mainEl) return null;
  const radius = getComputedStyle(mainEl).borderBottomLeftRadius;
  return radius && radius !== "0px" ? { box: placeIn(mainEl.getBoundingClientRect(), layer), radius } : null;
}

/** The untransformed boxes of a transformed pane and of the slot inside it (layer coordinates). */
function untransformed(pane: HTMLElement, slotEl: HTMLElement, layer: DOMRect) {
  const parent = (pane.offsetParent as HTMLElement | null)?.getBoundingClientRect() ?? layer;
  const px = parent.left - layer.left + pane.offsetLeft, py = parent.top - layer.top + pane.offsetTop;
  let ox = 0, oy = 0;
  for (let el: HTMLElement | null = slotEl; el && el !== pane; el = el.offsetParent as HTMLElement | null) { ox += el.offsetLeft; oy += el.offsetTop; }
  return {
    pane: { x: px, y: py, w: pane.offsetWidth, h: pane.offsetHeight },
    slot: { x: Math.round(px + ox), y: Math.round(py + oy), w: slotEl.offsetWidth, h: slotEl.offsetHeight },
  };
}

/** A menu (kit Popover) inside the same sidebar as the frame, overlapping it: the frame would hide the menu. */
function menuOver(container: HTMLElement, r: { x: number; y: number; w: number; h: number }, layer: DOMRect): boolean {
  for (const m of container.querySelectorAll<HTMLElement>(".mini-menu, [role='menu'], [role='dialog']")) {
    const b = placeIn(m.getBoundingClientRect(), layer);
    if (hasArea(b) && overlaps(b, r)) return true;
  }
  return false;
}

/** Focus dims the world (labs.focusdim): a frame of a dimmed pane wears the scrim (frame/focusDim.css), the lit one does not. */
function markFocus(id: string, div: HTMLElement): void {
  id = paneIdOf(id);
  const lit = focusLit.peek();
  const on = paneDimmed(id, focusDimmed.peek(), lit, focusOnePane.peek(), focusDimActive.peek());
  if (on) div.dataset.focusDim = ""; else delete div.dataset.focusDim;
  if (focusDimActive.peek() && lit === id) div.dataset.focusLit = ""; else delete div.dataset.focusLit;
}

// ---------------------------------------------------------------- the layer
function startLayer(layerEl: HTMLDivElement): () => void {
  startFrameLifecycle();
  startJobsAtStart();
  const hosts = new Map<string, Host>();
  let raf = 0;
  let followUntil = 0;
  let synced = false;
  let syncPlaceQueued = false;
  let disposed = false;
  let radiusGen = 1;
  let cachedShell: HTMLElement | null = null;
  let cachedMain: HTMLElement | null = null;

  const getShell = (): HTMLElement | null => {
    if (cachedShell?.isConnected) return cachedShell;
    cachedShell = (layerEl.closest(".shell") as HTMLElement | null) ?? document.querySelector<HTMLElement>(".shell");
    return cachedShell;
  };
  const getMain = (): HTMLElement | null => {
    if (cachedMain?.isConnected) return cachedMain;
    cachedMain = getShell()?.querySelector<HTMLElement>(":scope > .main") ?? document.querySelector<HTMLElement>(".main");
    return cachedMain;
  };

  const sync = (placeImmediately = false) => {
    if (disposed) return;
    synced = false;
    const m = mountedFrames.peek();
    let changed = false;
    for (const id of m.keys()) {
      if (hosts.has(id)) continue;
      const div = document.createElement("div");
      div.className = "fl-host";
      div.dataset.frame = id;
      div.dataset.hidden = "1";
      div.inert = true;
      layerEl.appendChild(div);
      hosts.set(id, { div, visible: false, covered: false, lifted: false });
      markFocus(id, div);
      render(h(LayerFrame, { id }), div);
      changed = true;
    }
    for (const [id, host] of hosts) {
      if (m.has(id)) { host.held = false; continue; }
      if (host.visible && !host.held && mayLeave()) { host.held = true; setTimeout(() => requestSyncPlace(), HELD_MS); continue; }
      if (frameLeaves(host.div, () => requestSyncPlace())) continue;
      render(null, host.div);
      host.div.remove();
      hosts.delete(id);
      changed = true;
    }
    if (changed) radiusGen++;
    if (placeImmediately) {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      place();
    } else {
      requestPlace(0);
    }
  };

  const place = (force = false) => {
    if (disposed) return;
    raf = 0;
    const shellEl = getShell();
    // While sidebarSlide.ts drives the glide via syncFrameLayerNow(true), skip background ResizeObserver
    // and followUntil rAFs so frames never get placed twice out-of-phase in the same vsync.
    if (!force && shellEl?.classList.contains("sb-sliding")) return;
    // Phase 1: Batch all DOM reads (getBoundingClientRect / offset*) before any style write
    // so multi-pane frames never trigger N× forced synchronous layouts per animation frame.
    const layer = layerEl.getBoundingClientRect();
    const mainEl = getMain();
    const drag = dragging.peek();
    const isOccluded = occluded.peek();
    const vis = new Set<string>();
    let main: { x: number; y: number; w: number; h: number } | null | undefined;
    const sheet = frameSheet(layer, mainEl);
    const seams = frameSeams(layer);
    const plan: {
      id: string;
      host: Host;
      geom: Host["geom"];
      radius: string | undefined;
      radiusKey: string | undefined;
      radiusSlot: HTMLElement | undefined;
      clip: string;
      visible: boolean;
      covered: boolean;
      lifted: boolean;
      alpha: string;
      fallback: { x: number; y: number; w: number; h: number } | null;
    }[] = [];

    const toNotify: { id: string; left: number; top: number; right: number; bottom: number; radiusCss?: string }[] = [];
    let fading = false;
    for (const [id, host] of hosts) {
      const s = pickSlot(id);
      let geom: Host["geom"];
      let radius: string | undefined;
      let radiusKey: string | undefined;
      let radiusSlot: HTMLElement | undefined;
      let clip = "", offstage = false;
      let covered = false, lifted = false;
      let alpha = "";
      if (s) {
        const at0 = seams ? clearSeams(placeIn(s.box, layer), seams.boxes, seams.width) : placeIn(s.box, layer);
        if (hasArea(at0)) {
          let pane: HTMLElement | null;
          let side: HTMLElement | null;
          if (host.cachedSlot === s.el) {
            pane = host.cachedPane ?? null;
            side = host.cachedSide ?? null;
          } else {
            pane = s.el.closest<HTMLElement>(".pane");
            side = s.el.closest<HTMLElement>(".sidebar");
            host.cachedSlot = s.el;
            host.cachedPane = pane;
            host.cachedSide = side;
          }
          const stack: Stack = side ? (side.classList.contains("sheet") ? "sheet" : "sidebar") : pane?.classList.contains("lifting") ? "lifted" : pane?.hasAttribute("data-slide-over") ? "over" : "pane";
          let at = at0;
          let lift: Lift | null = null;
          if (pane && (pane.style.transform || stack === "lifted")) {
            const pcs = getComputedStyle(pane);
            const mtx = pcs.transform;
            // A native page cannot be transformed, only moved: while its pane slides without turning or scaling (paneSettle.ts
            // flies such a pane by translation alone), the host stays a plain box at the slot's moving place, and the page
            // follows it through the placement notice, as it follows the sidebar's glide.
            const slides = stack !== "lifted" && s.el.hasAttribute("data-native-page") && /^matrix\(1, 0, 0, 1, /.test(mtx);
            if (mtx && mtx !== "none" && !slides) {
              const u = untransformed(pane, s.el, layer); at = u.slot; lift = { box: u.pane, matrix: mtx };
              // A pane that fades while it settles (frame/paneSettle.ts): its frame fades with it.
              if (stack !== "lifted" && pcs.opacity !== "1") alpha = pcs.opacity;
            }
          }
          const t = hostTransform(at, lift);
          geom = { r: at, t: t.transform, o: t.origin, z: zFor(stack) };
          lifted = stack === "lifted";
          // Inside the sidebar the frame sits above the sidebar's own stacking context, so step aside for the
          // sidebar's menus and, while something is dragged, for its drop zone.
          if (side) covered = (stack === "sidebar" && drag !== null && drag !== id) || (isOccluded && menuOver(side, at, layer));
          // A pane's frame is cut to the stage, which scrolls stacked panes on a narrow window; its corners are read
          // on the part that shows, so a cut edge on the sheet's rounded corner takes the sheet's radius.
          // The side panel's column on the right (ToolsPanel.tsx) stands beside the stage, not in it: cutting its frame to
          // the stage left nothing of it, so the column was blank and its app was told it is hidden. The view docked under
          // the top bar (BandDock.tsx) stands above the stage in the same way.
          const beside = !pane && !side && !!s.el.closest(".tools-panel, .band-dock");
          if ((stack === "pane" || stack === "over") && !lift && !beside) {
            if (main === undefined) main = stageBox(layer, mainEl);
            const c = clipTo(at, main);
            const shown = c?.box ?? at;
            // Native page surfaces do not inherit the host's CSS clip. Park fully clipped panes.
            offstage = !hasArea(shown);
            const cut = c ? { top: shown.y > at.y + 0.5, bottom: shown.y + shown.h < at.y + at.h - 0.5 } : undefined;
            const rKey = `${stack}|${cut?.top ? 1 : 0}${cut?.bottom ? 1 : 0}|${pane?.hasAttribute("data-bare") ? 1 : 0}|${pane?.dataset.pos ?? ""}|${shellEl?.classList.contains("nosb") ? 1 : 0}|${sheet ? sheet.radius : ""}`;
            if (!sheet && host.radius !== undefined && host.radiusGen === radiusGen && host.radiusSlot === s.el && host.radiusKey === rKey) {
              radius = host.radius;
              radiusKey = rKey;
              radiusSlot = s.el;
            } else {
              radius = radiusOf(s.el, sheet ? { at: shown, box: sheet.box, radius: sheet.radius } : undefined, cut);
              radiusKey = rKey;
              radiusSlot = s.el;
            }
            if (c) clip = `inset(${c.inset} round ${radius})`;
          } else {
            const rKey = `${stack}|00|0||`;
            if (host.radius !== undefined && host.radiusGen === radiusGen && host.radiusSlot === s.el && host.radiusKey === rKey) {
              radius = host.radius;
              radiusKey = rKey;
              radiusSlot = s.el;
            } else {
              radius = radiusOf(s.el);
              radiusKey = rKey;
              radiusSlot = s.el;
            }
          }
        }
      }
      const visible = !!geom && !offstage;
      if (visible) vis.add(id);
      let fallback: { x: number; y: number; w: number; h: number } | null = null;
      if (!geom && !host.geom) {
        // Never shown (a hidden one-off frame, or parked before it was placed): lay it out once at a plausible size.
        if (main === undefined) main = stageBox(layer, mainEl);
        fallback = fallbackSize(main);
      }
      plan.push({ id, host, geom, radius, radiusKey, radiusSlot, clip, visible, covered, lifted, alpha, fallback });
    }

    // Phase 2: Batch all DOM writes cleanly.
    for (const { id, host, geom, radius, radiusKey, radiusSlot, clip, visible, covered, lifted, alpha, fallback } of plan) {
      let moved = false;
      if (radius !== undefined) {
        host.radiusGen = radiusGen;
        host.radiusKey = radiusKey;
        host.radiusSlot = radiusSlot;
        if (radius !== host.radius) {
          host.radius = radius;
          host.div.style.borderRadius = radius;
          // A radius-only change (pane turning bare/solo/split, a skin) must still reach the native page, which rounds its own corners.
          moved = true;
        }
      }
      if (geom && clip !== (host.clip ?? "")) {
        host.clip = clip;
        host.div.style.clipPath = clip;
      }
      if (geom && !sameGeom(host.geom, geom)) {
        const prevGeom = host.geom;
        host.geom = geom;
        const st = host.div.style;
        if (!prevGeom || prevGeom.t !== geom.t) st.transform = geom.t;
        if (!prevGeom || prevGeom.o !== geom.o) st.transformOrigin = geom.o;
        if (!prevGeom || prevGeom.r.w !== geom.r.w) st.width = `${geom.r.w}px`;
        if (!prevGeom || prevGeom.r.h !== geom.r.h) st.height = `${geom.r.h}px`;
        if (!prevGeom || prevGeom.z !== geom.z) st.zIndex = String(geom.z);
        moved = true;
      } else if (fallback) {
        host.geom = { r: fallback, t: `translate(${fallback.x}px, ${fallback.y}px)`, o: "0px 0px", z: 0 };
        Object.assign(host.div.style, { transform: host.geom.t, width: `${fallback.w}px`, height: `${fallback.h}px`, zIndex: "0" });
      }
      if (visible !== host.visible) {
        host.visible = visible;
        if (visible) { delete host.div.dataset.hidden; landFrame(host.div); } else host.div.dataset.hidden = "1";
        host.div.inert = !visible || lockedPanes.peek().has(paneIdOf(id));
        markShown(id);
        if (visible) moved = true;
      }
      if (covered !== host.covered) { host.covered = covered; host.div.classList.toggle("fl-covered", covered); }
      if (lifted !== host.lifted) { host.lifted = lifted; host.div.classList.toggle("fl-lift", lifted); }
      if (alpha !== (host.alpha ?? "")) { host.alpha = alpha; host.div.style.opacity = alpha; fading = true; }
      else if (alpha) fading = true;
      if (moved && geom) {
        toNotify.push({
          id,
          left: layer.left + geom.r.x,
          top: layer.top + geom.r.y,
          right: layer.left + geom.r.x + geom.r.w,
          bottom: layer.top + geom.r.y + geom.r.h,
          radiusCss: host.radius,
        });
      }
    }

    // Phase 3: Notify listeners and update reactive visibility after all DOM writes settle.
    for (const n of toNotify) {
      notifyPlaced(n.id, n);
    }
    const prev = visibleFrames.peek();
    let visChanged = prev.size !== vis.size;
    if (!visChanged) {
      for (const id of vis) if (!prev.has(id)) { visChanged = true; break; }
    }
    if (visChanged) visibleFrames.value = vis;
    const busy = drag !== null || (!!shellEl && (shellEl.classList.contains("is-resizing") || shellEl.classList.contains("is-dragging")));
    if (toNotify.length > 0 || fading) steadyFrames = 0;
    else steadyFrames++;
    if (busy || (performance.now() < followUntil && steadyFrames < 6)) raf = requestAnimationFrame(() => place());
  };

  let steadyFrames = 0;
  let sbAnimTimer: ReturnType<typeof setTimeout> | null = null;
  const setSbAnim = (on: boolean) => {
    const sh = getShell();
    if (!sh) return;
    if (sbAnimTimer) { clearTimeout(sbAnimTimer); sbAnimTimer = null; }
    if (on) {
      sh.classList.add("sb-anim");
      sbAnimTimer = setTimeout(() => { sbAnimTimer = null; if (!sidebarSliding.peek()) sh.classList.remove("sb-anim"); }, 320);
    } else if (!sidebarSliding.peek()) {
      sh.classList.remove("sb-anim");
    }
  };
  setFramePlacer((force) => { if (raf) { cancelAnimationFrame(raf); raf = 0; } place(force); });
  requestPlace = (followMs = 0) => {
    if (disposed) return;
    steadyFrames = 0;
    if (followMs) followUntil = Math.max(followUntil, performance.now() + followMs);
    if (!raf) raf = requestAnimationFrame(() => place());
  };
  setFrameFollower((ms) => requestPlace(ms));
  requestSyncPlace = () => {
    if (disposed || syncPlaceQueued) return;
    syncPlaceQueued = true;
    queueMicrotask(() => {
      syncPlaceQueued = false;
      if (disposed) return;
      sync(true);
    });
  };

  observer = new ResizeObserver(() => { if (!disposed) requestPlace(0); });
  observer.observe(layerEl);
  for (const list of slots.values()) for (const el of list) observer.observe(el);

  const stops = [
    effect(() => { mountedFrames.value; if (!synced) { synced = true; queueMicrotask(() => sync(true)); } }),
    // Anything that moves slots without resizing them: layout swaps, sidebar width / mode, breakpoints.
    effect(() => { layout.value; soloPane.value; sidebarMode.value; maxPanes.value; radiusGen++; requestPlace(260); }),
    effect(() => {
      sidebarSheet.value;
      if (sidebarToggleStyle.peek() === "overlay" && sidebarMode.peek() === "hidden") {
        let hasSheetSlot = false;
        for (const list of slots.values()) {
          for (const slot of list) {
            if (slot.closest(".sidebar.sheet")) { hasSheetSlot = true; break; }
          }
          if (hasSheetSlot) break;
        }
        if (!hasSheetSlot) return;
      }
      radiusGen++;
      requestPlace(260);
    }),
    effect(() => { sidebarWidth.value; winW.value; requestPlace(260); }),
    effect(() => { if (dragging.value !== null) requestPlace(0); else requestPlace(200); }),
    effect(() => {
      occluded.value;
      let hasSidebarHost = false;
      for (const host of hosts.values()) {
        if (host.cachedSide) { hasSidebarHost = true; break; }
      }
      if (hasSidebarHost) requestPlace(160);
    }),
    // A view-only lend (Passing paper, state/paneLocks.ts): its frame takes no input while it shows.
    effect(() => { const locked = lockedPanes.value; for (const [id, host] of hosts) host.div.inert = !host.visible || locked.has(paneIdOf(id)); }),
    effect(() => { focusDimActive.value; focusDimmed.value; focusLit.value; focusOnePane.value; for (const [id, host] of hosts) markFocus(id, host.div); }),
    // The look reshapes the stage (Liquid Glass insets and rounds it) without always resizing a slot: re-read the corners.
    effect(() => { effectiveLook.value; radiusGen++; requestPlace(200); }),
  ];
  const LAYOUT_PROPS = new Set(["width", "height", "transform", "left", "right", "top", "bottom", "margin", "margin-left", "margin-right", "padding", "flex", "flex-basis", "grid-template-columns", "grid-template-rows", "border-radius", "inset", "all"]);
  // O(active slots = 1..3) containment check instead of O(subtree DOM) querySelector(".fl-slot") on every scroll/transition.
  const hasSlotInside = (t: Element): boolean => {
    for (const list of slots.values()) {
      for (const slot of list) {
        if (t.contains(slot)) return true;
      }
    }
    return false;
  };
  const movesSlots = (e: Event) => {
    const prop = "propertyName" in e && typeof (e as TransitionEvent).propertyName === "string" ? (e as TransitionEvent).propertyName : null;
    if (prop && !LAYOUT_PROPS.has(prop)) return;
    const t = e.target;
    if (!(t instanceof Element) || t.closest(".fl-host")) return;
    const isMain = t.matches(".main, .rt-main");
    if (isMain && prop === "left") {
      if (e.type === "transitionrun") setSbAnim(true);
      else if (e.type === "transitionend" || e.type === "transitioncancel") setSbAnim(false);
    }
    // Follow the sidebar through its full glide, including the last few small steps.
    if (t.closest(".fl-slot") || hasSlotInside(t)) requestPlace(isMain ? 280 : 200);
  };
  const onResize = () => { radiusGen++; if (raf) { cancelAnimationFrame(raf); raf = 0; } place(true); requestPlace(100); };
  const onScroll = (e: Event) => {
    const t = e.target;
    if (t instanceof Element && !t.classList.contains("panes") && !hasSlotInside(t)) return;
    requestPlace(0);
  };
  window.addEventListener("resize", onResize);
  window.addEventListener("scroll", onScroll, { capture: true, passive: true });
  for (const ev of ["transitionrun", "transitionend", "transitioncancel", "animationstart", "animationend"]) document.addEventListener(ev, movesSlots, true);
  document.addEventListener("fullscreenchange", onResize);
  sync(true);
  const stopFocus = registerStageFocus(() => {
    if (document.visibilityState !== "visible" || !document.hasFocus()) return;
    sync(true);
    const id = focused.peek()?.id;
    const frame = id ? (hosts.get(id) ?? hosts.get(innerIdOf(id)))?.div.querySelector("iframe") : null;
    // Focus the embedding element while the shell still owns activation, before the app handles visibility.
    // Native browser pages keep their own keyboard owner; parked or covered frames must never take it.
    if (frame && !frame.hasAttribute("data-native") && !frame.closest("[inert]") && isFrameVisible(frame)) frame.focus({ preventScroll: true });
  });

  return () => {
    if (disposed) return;
    disposed = true;
    if (sbAnimTimer) { clearTimeout(sbAnimTimer); sbAnimTimer = null; }
    getShell()?.classList.remove("sb-anim");
    stopFocus();
    stops.forEach((s) => s());
    observer?.disconnect(); observer = null;
    cancelAnimationFrame(raf);
    window.removeEventListener("resize", onResize);
    window.removeEventListener("scroll", onScroll, true);
    for (const ev of ["transitionrun", "transitionend", "transitioncancel", "animationstart", "animationend"]) document.removeEventListener(ev, movesSlots, true);
    document.removeEventListener("fullscreenchange", onResize);
    for (const host of hosts.values()) { render(null, host.div); host.div.remove(); }
    hosts.clear();
    requestPlace = () => {};
    requestSyncPlace = () => {};
    setFramePlacer(null);
    setFrameFollower(null);
  };
}

/** Mount once in the main window's shell, after the main area and before the sheets and overlays. */
export function FrameLayer() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => startLayer(ref.current!), []);
  return <div ref={ref} class="frame-layer" />;
}
