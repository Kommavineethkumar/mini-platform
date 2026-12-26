// The layout engine: 1/2/3 columns + optional bottom dock on a CSS grid, resizable grips, drag-to-move with
// lift / tilt / settle motion (M6). Panes hold no iframes: an app view's body is a <FrameSlot/> placeholder and its
// iframe lives in the frame layer (frame/layer/), placed over the slot, so no pane change can reload an app.
//
// Magnetic layout (docs/design/magnetic-layout-and-runtimes.md § 3): grips rest on detents (25 / 33 / 50 / 67 / 75 %)
// with catch/release hysteresis (Alt bypasses), a dragged pane can be inserted between columns, swapped, docked or
// torn off into its own window, and every one of those has a keyboard/menu path through `state/arrange.ts`.
import { fastUse } from "../state/firstHints";
import { PaneRim, PaneRimMark, rimLabel } from "./Rim";
import { focusDimActive, focusDimmed, focusLit, focusOnePane, paneDimmed } from "../state/focusDimSignals";
import "./focusDim.css";
import "./sayland.css";
import { sayGlow } from "../state/saylandStore";
import { signal } from "@preact/signals";
import type { ComponentChildren, JSX } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type PlaneDragPhase, planeEligible, trackPlane } from "./agentPlane";
import { SIDE_HIDE, armSideGlide, glideSideIn, glideSideOut } from "./sideGlide";
import { AppIcon, Button, Icon, IconButton, MenuItem, Popover, formatShortcut, isApplePlatform, longTip, reducedMotion as kitReducedMotion, useExit, useListMotion } from "@mini/kit";
import { api } from "../api/client";
import { announce } from "../state/announce";
import { fullScreen } from "../state/fullScreen";
import { createArrangeOps, type ArrangeAction } from "../state/arrange";
import { pushLayout } from "../state/layoutHistory";
import {
  CORE, DEFAULT_DOCK, MIN_DOCK, MIN_PANE, PANE_GAP, SIDE_COLUMN_W, applyWidths, clampDock, columnDetents, dockFor, columnSlots, columns, columnsFit, pixelTracks, shownColumn, detentPositions, dockOf, magnetizePoints, parseDrop, resetWidths, resizePair,
  setDockHeight, weights, type DetentPoint, type DetentState, type ItemSlot, type Mode, type ShellLayout, type ViewItem,
} from "../state/layout";
import {
  activeWorkspaceId, appById, apps as appList, closeEmptyPane, detentCaught, dragging, firstRunShown, focusView, focused, insertItem, isRuntimeWindow, itemTitle, lastAbsorbed, layout, layoutHistory, maxPanes,
  moveItem, openBeside, openView, peerWindows, phoneMode, sendViews, setLayout, sidebarShown, slotsOf, soloPane, tabletMode, tearOff, titles, winH, winW, islands,
} from "../state/store";
import { setCloseGlide, setOpenGlide } from "../state/store";
import { tabletSplit } from "../state/tabletRooms";
import { phoneStepsFor, shownStep } from "../state/phoneShell";
import { needsComputerItem } from "../state/phoneShellStore";
import { PhoneStrip } from "./PhoneShell";
import { slideOpen } from "../state/tabletRoomsStore";
import { SlideControls } from "./TabletRooms";
import { focusFrontView } from "./focusReturn";
import { layoutMode, modeInfo, setLayoutMode } from "../state/layoutMode";
import { surfaceAppFor, type LayoutMode } from "../state/layoutModeModel";
import { tabDrag, setTabDrag } from "../state/tabDrag";
import { FileDropAreas } from "./FileDrop";
import { tabDropRequest, type TabDropTarget } from "../state/tabDrop";
import { carriedBy, handPages, pageTakers, pagesOfDrag, pointInView, takesCarried, TAKE_ICON, TAKE_WORDS } from "../state/pageTakers";
import type { PagesInto } from "@mini/types/pageDrop";
import { skinTarget } from "../state/stageModeModel";
import { appSlotsOf } from "../state/launcherArrange";
import { occlude } from "../state/occlusion";
import { labCommons, labSeams } from "../state/labs";
import { commonsOpen } from "../state/commonsStore";
import { classicSinglePane } from "../state/toolbar";
import { Commons } from "./Commons";
import { recordSeam, seamPairsNow, tabDropSeam } from "../state/seamsSession";
import { dividerSeams, dockNames, dockSeam, paneNames, seamReach } from "../state/seamDivider";
import { publishSeamLayout } from "../state/seamQuote";
import { seamDragFrom } from "../state/seamsCrossed";
// Living seams (labs): what the Agent changes in or reads from the app of another pane is a crossing too (listens only with the lab on).
import "../state/seamsAgent";
// Living seams, the pop-out tether: a pane that moves to its own window and back keeps its crossings.
import "../state/seamTether";
import { SeamMark, seamKey } from "./SeamMark";
import { SeamReach } from "./SeamReach";
import { CablePorts } from "./CablePorts";
import { paneNameGestures } from "./useShellGestures";
import { CableLayer } from "./CableLayer";
import { externalPaneDrag, externalPaneHover, lastAttached, paneDropHint, sbDrag, sbDragAll } from "./sidebar/dnd";
import { CorePage } from "./CorePage";
import { isOtherItem } from "../state/otherWorkspaceModel";
import { OtherWorkspacePane } from "./OtherWorkspacePane";
import { FrameSlot, syncFrameLayerNow } from "./layer/FrameLayer";
import { DiscussionButton } from "./DiscussionButton";
import { LinkedButton } from "./LinkedButton";
import { ItemPeople } from "./ItemPeople";
import { MENU_W as PANE_MENU_W, PaneMenu, ViewActions } from "./ViewActions";
import { PaneLeash } from "./PaneLeash";
import { ForkPaneNote, ForkSlotNote } from "./ForkBranch";
import { EmptyPaneApps, Home } from "./Home";
import { LentBand } from "./PassingPaper";
import { paperDropRoom, paperHot, passByDrop } from "./paperDrop";
import { LentScroll } from "./LentScroll";
import { lockedPanes } from "../state/paneLocks";
import { frameDef } from "./frames/registry";
import { packFrame } from "../state/themePack";
import { entries as sidebarRows } from "../state/sidebar";
import { paneAsking } from "../state/askPulse";
import { paneEnvironment } from "../state/environments";
import "./magnet.css";
import { STAGE_MARKS, leaveMarks, leavePanes, readStage, type PaneGoing } from "./paneLeave";
import { arrivePane, attachPane, landPane, measurePanes, reseatPanes, settlePane, shiftPanes, swipeInPane, takesPlace, type PaneBox, type StageShape } from "./paneSettle";
import { useTabGlide } from "./tabGlide";
import { stepDir } from "../state/stepMotion";
import { takeGlowPane } from "../state/glowOpen";
import { playGlow } from "./glowOpen";
import "./tabDrop.css";

export { PaneBandActions, ViewActions } from "./ViewActions";

const dropHover = signal<string | null>(null);
/** A grip is being dragged: the shell drops its layout transitions so the panes track the pointer 1:1. */
export const resizing = signal(false);
/** Where the "New window" chip sits while the pointer is on the tear rim. */
const tearChip = signal<{ x: number; y: number } | null>(null);
/** Where the pointer is while a pane is being moved, for the words beside it (`MoveWords`). */
const moveAt = signal<{ x: number; y: number } | null>(null);
/** The detent ticks shown while a grip is dragged: positions in px inside `.panes`. */
interface Ticks { axis: "x" | "y"; at: { f: number; pos: number }[]; on: number | null }
const ticks = signal<Ticks | null>(null);
export const isInteracting = () => dragging.value !== null || tabDrag.value !== null || resizing.value;

// ---------------------------------------------------------------- the pane the command bar belongs to (Labs: "bar")
/** The pane an anchored command bar (⌘K, lab "The bar knows the pane") is open over, or null. Its pane marks itself. */
export const barAnchorPane = signal<string | null>(null);

/** Where a pane is on screen, for the command bar to open over it: its box and the top of its body (under its header). */
export interface PaneAnchorRect { left: number; top: number; width: number; height: number; bodyTop: number }

/** The on-screen box of the pane holding view `id`, or null when that view has no pane on screen (sidebar, closed). */
export function paneAnchorRect(id: string): PaneAnchorRect | null {
  const esc = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(id) : id;
  const el = document.querySelector<HTMLElement>(`section.pane[data-pane="${esc}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  const body = el.querySelector<HTMLElement>(":scope > .pbody")?.getBoundingClientRect();
  const bodyTop = body && body.top >= r.top && body.top < r.bottom ? body.top : r.top;
  return { left: r.left, top: r.top, width: r.width, height: r.height, bodyTop };
}
const reducedMotion = () => kitReducedMotion();

// ---------------------------------------------------------------- arrange (keyboard + menu paths)
// The Agent side column glides out before it closes and in when it is asked for (sideGlide.ts); the store asks through these.
setCloseGlide(glideSideOut);
setOpenGlide(armSideGlide);
const paneEl = (id: string) => document.querySelector(`[data-pane="${id}"]`) as HTMLElement | null;
const slotEl = (i: number) => document.querySelector(`.slot-empty[data-slot="${i}"]`) as HTMLElement | null;
const visibleSlots = () => { const l = layout.value; return columnSlots(l, l.mode); };
const measureCols = () => visibleSlots().map((c, i) => (c ? paneEl(c.id) : slotEl(i))?.getBoundingClientRect().width || MIN_PANE);
const areaHeight = () => (document.querySelector(".panes") as HTMLElement | null)?.getBoundingClientRect().height || Math.max(0, winH.value - 58);

/** Every arrangement a pointer can make, for keys and menus (collaborative-sdk-and-accessibility.md § 6.1). */
export const arrangeOps = createArrangeOps({
  layout: () => layout.value,
  commit: (next, focus) => { setLayout(next); if (focus) focusView(focus); },
  maxCols: () => maxPanes.value,
  widths: measureCols,
  areaHeight,
  title: (i) => itemTitle(i).app,
  slots: (i) => slotsOf(i),
  openBeside: (item, side) => {
    const before = new Set(layout.value.items.map((i) => i.id));
    openBeside(item.id);
    const made = layout.value.items.find((i) => !before.has(i.id));
    if (!made) return null;
    if (side === "left") insertItem(made.id, columns(layout.value).findIndex((c) => c.id === item.id));
    return made.id;
  },
  detach: (item) => tearOff([item.id]),
  merge: (item, into) => { void sendViews([item.id], into); return true; },
  windowTitle: (id) => peerWindows.value.find((p) => p.windowId === id)?.title,
});

/** Run an arrangement and say what happened. Plain resizes are silent (the separator announces its value); snaps speak. */
export function arrange(a: ArrangeAction, itemId: string) {
  // Moves, docks and splits are one undo step each; grip resizes are too fine-grained to be.
  // Ops that go through insertItem record on their own; resetting to the history from before keeps it to one step.
  const before = layout.value, past = layoutHistory.peek();
  const r = arrangeOps.run(a, itemId);
  if (r.ok && layout.value !== before && a.kind !== "resize" && a.kind !== "resizeTo" && a.kind !== "restore") layoutHistory.value = pushLayout(past, before);
  const quiet = r.ok && (a.kind === "resize" || a.kind === "resizeTo" || a.kind === "restore") && !r.announce.startsWith("Snapped") && a.kind !== "restore";
  if (!quiet) announce(r.announce, r.ok ? { key: "arrange", coalesceMs: 200 } : { priority: "assertive" });
  return r;
}

const SNAP_NAMES: [number, string][] = [[0.25, "one quarter"], [1 / 3, "one third"], [0.5, "half"], [2 / 3, "two thirds"], [0.75, "three quarters"]];
const snapName = (f: number) => SNAP_NAMES.find(([v]) => Math.abs(v - f) < 1e-6)?.[1] ?? `${Math.round(f * 100)} percent`;
const pct = (n: number) => Math.max(0, Math.min(100, Math.round(n * 100)));

// ---------------------------------------------------------------- body
/** A view's body: a core page inline, an app view as the placeholder its frame-layer iframe is placed over. */
export function ViewBody({ item }: { item: ViewItem }) {
  if (isOtherItem(item)) return <OtherWorkspacePane item={item} />;
  if (item.appId === CORE) return <CorePage pageId={item.viewId} params={item.params} />;
  const app = appById.value.get(item.appId);
  if (!app) return <div class="frame-note"><Icon name="warn" size={20} /><div>This app is no longer installed.</div></div>;
  return <FrameSlot item={item} />;
}

// ---------------------------------------------------------------- pane header
const STATE_WORD: Record<string, string> = { working: "Working", needs: "Needs you", listening: "Listening" };

/** What an app's subtitle adds to the names already beside it: "Editor · README.md" after "Editor / README.md" adds nothing. A
 *  title's "not saved" dot does not make it another name. */
export function besideTitle(subtitle: string | undefined, t: { app: string; title?: string }): string {
  const title = t.title?.replace(/ •$/, "");
  return subtitle?.split(" · ").filter((part) => part && part !== t.app && part !== title).join(" · ") ?? "";
}

/**
 * A view's name: icon, app, its live title, and the app's live subtitle. In a pane it also carries the view's state word
 * and controls; as the top band's breadcrumb (`band`, a lone view) it is the name alone, since the band shows the
 * controls on its right (`PaneBandActions`) and the island the state.
 */
export function PaneHeader({ item, onPointerDown, compact, band }: { item: ViewItem; onPointerDown?: (e: PointerEvent) => void; compact?: boolean; band?: boolean }) {
  const t = itemTitle(item);
  const state = islands.value[item.appId];
  const sub = compact ? "" : besideTitle(titles.value[item.id]?.subtitle, t);
  const word = !band && !compact && state ? STATE_WORD[state.kind] : undefined;
  // Labs, Ask from where it asked: this pane is not focused and the tab it shows has a permission card waiting (state/askPulse.ts).
  const ask = band ? null : paneAsking(sidebarRows.value, item.id, focused.value?.id);
  return (
    // The band's breadcrumb is a move handle, not window chrome: `nodrag` keeps a press on it from dragging the window.
    <div class={band ? "phead tb-crumb nodrag" : "phead"} {...paneNameGestures(item.id)} onPointerDown={onPointerDown as any} {...(band ? {} : { "data-mini-region": "shell.pane-header", "data-mini-region-label": "Pane header" })}
      title={band && onPointerDown ? "Drag to move this view" : undefined} style={band && onPointerDown ? { cursor: "grab" } : undefined}>
      <span class="ico" aria-hidden="true">
        {item.appId === CORE ? <Icon name={t.icon} size={14} /> : <AppIcon src={api.iconUrl(item.appId)} size={16} fallback={t.icon} />}
      </span>
      <span class="app" dir="auto" title={longTip(t.app)}>{t.app}</span>
      {t.title && t.title !== t.app && <><span class="sep" aria-hidden="true">/</span><span class="ttl" dir="auto" title={longTip(t.title)}>{t.title}</span></>}
      {sub && <span class="sub" title={longTip(sub)}>{sub}</span>}
      <PaneEnvTag compact={compact} />
      {word && <span class="ph-state" data-kind={state?.kind}>{word}</span>}
      {!band && !compact && <PaneRimMark id={item.id} />}
      {ask && <span class="ph-ask" role="img" aria-label={ask} title={ask}><span class="ph-ask-dot"><Icon name="shield" size={12} /></span>{!compact && <span class="ph-ask-t">{ask}</span>}</span>}
      {!band && <><PaneLeash item={item} /><ForkPaneNote item={item} /><span style={{ flex: 1 }} /><ItemPeople key={item.id} itemId={item.id} compact={compact} /><CablePorts app={item.appId} item={item.id} appName={t.app} /><LinkedButton itemId={item.id} /><DiscussionButton itemId={item.id} /><ViewActions item={item} /></>}
    </div>
  );
}

/** SYN-09: "· on studio-mac" and a link glyph, on every pane of a window bound to a remote environment; nothing otherwise. */
export function PaneEnvTag({ compact }: { compact?: boolean }) {
  const tag = paneEnvironment.value;
  if (!tag) return null;
  return (
    <span class="ph-env" data-state={tag.state} data-testid="pane-environment" title={tag.title}>
      <span class="sep" aria-hidden="true">·</span>
      {!compact && <span class="ph-env-t">{tag.text}</span>}
      {compact && <span class="sr-only">{tag.text}</span>}
      <Icon name="link" size={12} />
    </span>
  );
}

// ---------------------------------------------------------------- settle (FLIP) after a drop
let settleInfo: { id: string; x: number; y: number } | null = null;
function runSettle(el: HTMLElement, id: string) {
  const s = settleInfo;
  if (!s || s.id !== id) return;
  settleInfo = null;
  // From where the pointer let go of it, still tilted, to its place: the long soft landing every pane shares (paneSettle.ts).
  const r = el.getBoundingClientRect();
  const dx = s.x - r.left, dy = s.y - r.top;
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
  settlePane(el, { dx, dy, rotate: -2, scale: 1.02, raise: true });
}

/** A view being moved by the pointer: `move` with each point (window coordinates), `finish` once on release or cancel. */
interface PaneMove { move(x: number, y: number): void; finish(at: { x: number; y: number } | null, cancel: boolean): void }

/**
 * The move itself, with no pointer source: the pane (`el`) lifts once the point has travelled 5px from (`sx`, `sy`) and follows
 * it; a drop zone moves it, leaving the window tears it off, a cancel puts it back. `startPaneMove` feeds it from a shell handle;
 * the Agent side column feeds it from its own header row, relayed by its frame (`relayPaneMove`).
 */
function beginPaneMove(item: ViewItem, el: HTMLElement, sx: number, sy: number): PaneMove {
  focusView(item.id);
  let active = false, done = false;
  const tilt = reducedMotion() ? "" : " rotate(-2deg) scale(1.02)";
  const isOutside = (x: number, y: number) => x <= 0 || y <= 0 || x >= window.innerWidth - 1 || y >= window.innerHeight - 1;
  return {
    move(x, y) {
      if (done) return;
      const dx = x - sx, dy = y - sy;
      if (!active) {
        if (Math.hypot(dx, dy) < 5) return;
        active = true;
        dragging.value = item.id;
        el.classList.add("lifting");
      }
      el.style.transform = `translate(${dx}px,${dy}px)${tilt}`;
      const hit = document.elementsFromPoint?.(x, y).find((n) => (n as HTMLElement).dataset?.drop) as HTMLElement | undefined;
      const key = hit?.dataset.drop ?? (isOutside(x, y) ? "tear" : null);
      dropHover.value = key;
      paperHot.value = paperDropRoom(key);
      moveAt.value = { x, y };
      tearChip.value = key === "tear" ? { x: Math.max(64, Math.min(window.innerWidth - 64, x)), y: Math.max(18, Math.min(window.innerHeight - 18, y)) } : null;
    },
    finish(at, cancel) {
      if (done) return;
      done = true;
      if (!active) return;
      // Passing paper (labs.paper): let go on another Room's row opens "Pass this pane…" with that Room picked; the pane stays put.
      const passTo = cancel ? null : paperDropRoom(dropHover.value);
      const drop = cancel || passTo ? null : parseDrop(dropHover.value) ?? (at && isOutside(at.x, at.y) ? { kind: "tear" as const } : null);
      const vis = el.getBoundingClientRect();
      settleInfo = { id: item.id, x: vis.left, y: vis.top };
      el.classList.remove("lifting");
      el.style.transform = "";
      leaveMarks(el.closest(".panes"), STAGE_MARKS);
      dragging.value = null;
      dropHover.value = null;
      paperHot.value = null;
      tearChip.value = null;
      moveAt.value = null;
      if (drop) {
        if (drop.kind === "insert") insertItem(item.id, drop.index);
        else if (drop.kind === "swap") moveItem(item.id, { slot: "pane", index: drop.index });
        else if (drop.kind === "dock") moveItem(item.id, { slot: "dock" });
        else if (drop.kind === "side") moveItem(item.id, { slot: "sidebar-panel" });
        else tearOff([item.id]);
      }
      if (passTo) passByDrop(item, passTo);
      requestAnimationFrame(() => requestAnimationFrame(() => runSettle(el, item.id)));
    },
  };
}

/** Drag a view by its handle (`head`): its pane header, or the band's breadcrumb while it is the only view on screen.
 *  The pane (`el`) lifts and follows the pointer; a drop zone moves it, leaving the window tears it off, Escape cancels. */
function startPaneMove(e: PointerEvent, item: ViewItem, el: HTMLElement | null | undefined) {
  if (e.button !== 0 || (e.target as HTMLElement).closest("button,a,input,select")) return;
  focusView(item.id);
  const head = e.currentTarget as HTMLElement;
  if (!el) return;
  const pm = beginPaneMove(item, el, e.clientX, e.clientY);
  try { head.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
  const move = (ev: PointerEvent) => pm.move(ev.clientX, ev.clientY);
  const finish = (ev: PointerEvent | null, cancel: boolean) => {
    head.removeEventListener("pointermove", move);
    head.removeEventListener("pointerup", up);
    head.removeEventListener("pointercancel", cancelled);
    window.removeEventListener("keydown", key, true);
    try { head.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    pm.finish(ev ? { x: ev.clientX, y: ev.clientY } : null, cancel);
  };
  const up = (ev: PointerEvent) => finish(ev, false);
  const cancelled = () => finish(null, true);
  const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.stopPropagation(); finish(null, true); } };
  head.addEventListener("pointermove", move);
  head.addEventListener("pointerup", up);
  head.addEventListener("pointercancel", cancelled);
  window.addEventListener("keydown", key, true);
}

/**
 * The Agent side column's move, driven by its frame: the app's header row is the handle, and the frame relays its pointer
 * (agentPlane.ts `PLANE_DRAG`, already in this window's coordinates). Escape here cancels too, for when focus is in the shell.
 * Returns the sink for the relayed phases.
 */
function relayPaneMove(item: ViewItem, pane: () => HTMLElement | null): (phase: PlaneDragPhase, x: number, y: number) => void {
  let pm: PaneMove | null = null;
  const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.stopPropagation(); end(null, true); } };
  const end = (at: { x: number; y: number } | null, cancel: boolean) => {
    window.removeEventListener("keydown", key, true);
    pm?.finish(at, cancel);
    pm = null;
  };
  return (phase, x, y) => {
    if (phase === "start") {
      const el = pane();
      if (pm) end(null, true);
      if (!el) return;
      pm = beginPaneMove(item, el, x, y);
      window.addEventListener("keydown", key, true);
    } else if (phase === "move") pm?.move(x, y);
    else end(phase === "end" ? { x, y } : null, phase === "cancel");
  };
}

/** The band breadcrumb's handle for the single view on screen: its pane has no header, so the move starts here. */
export function startSoloMove(e: PointerEvent, item: ViewItem) {
  const esc = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(item.id) : item.id;
  startPaneMove(e, item, document.querySelector<HTMLElement>(`.panes [data-pane="${esc}"]`));
}

export function Pane({ item, style, focusedPane, multi, pos, bare, slideOver, edge, took }: { item: ViewItem; style: Record<string, string | number>; focusedPane: boolean; multi: boolean; pos?: "first" | "mid" | "last"; /** Alone on the stage: the band names it, so it draws no header; under a frame there is no band, so the frame's head is still drawn. */ bare?: boolean; /** Rooms on a tablet (labs.tabletrooms): this pane waits as the slide-over, out or in. */ slideOver?: "open" | "shut"; /** The pane just before the Agent panel on the plane: it keeps the page card's rounded right corners (styles.css). */ edge?: boolean; /** It takes a place that was already on the stage (paneSettle.ts `takesPlace`). Read as it mounts. */ took?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const onDown = (e: PointerEvent) => startPaneMove(e, item, ref.current);
  // A pane that opens settles into its place (paneSettle.ts). Not the tablet slide-over, a pane a sidebar drop snaps in or one
  // another window handed over (their own motion, magnet.css), nor the pane just dropped from a drag (`runSettle`).
  useLayoutEffect(() => {
    const el = ref.current;
    // Read first, whatever moves the pane: the note is for this drawing of it only.
    const glow = takeGlowPane(item.id);
    if (!el || slideOver || settleInfo?.id === item.id || lastAttached.peek() === item.id || lastAbsorbed.peek()?.ids.includes(item.id)) return undefined;
    // Brought on screen by a swipe or an arrow step (state/stepMotion.ts): it comes in from the side the step came from.
    const dir = stepDir();
    if (dir && swipeInPane(el, dir)) return undefined;
    arrivePane(el, glow, took);
    // An app asked that its pane arrives with the light (glowOpen.ts): it plays over the pane, and ends with it.
    return glow ? playGlow(el) : undefined;
  }, []);
  // A pane a sidebar drop just placed comes in from its neighbour's side (magnet.css flashes the seam they now share).
  const attached = lastAttached.value === item.id && !lastAbsorbed.value?.ids.includes(item.id);
  useLayoutEffect(() => {
    if (attached && ref.current && !slideOver) attachPane(ref.current, pos === "first" ? -1 : 1);
  }, [attached]);
  // The Agent panel as the rightmost column sits on the plane, not on a card (agentPlane.ts, design brief D5).
  const onPlane = planeEligible(item, pos, !!slideOver);
  const def = frameDef(packFrame.value);
  // There it is a side column with one header row, like the sidebar: the app's row carries the controls (its More button opens
  // this pane's View options), so the shell draws none. A theme frame keeps its own pane head.
  const merged = onPlane && !def;
  const [planeMenu, setPlaneMenu] = useState<{ x: number; y: number } | null>(null);
  const openPlaneMenu = (x: number, y: number) => setPlaneMenu({ x: Math.max(8, x - PANE_MENU_W), y: y + 4 });
  // Merged, the empty part of the app's row is the pane's drag handle, as the shell header was: the frame relays the pointer.
  useLayoutEffect(() => {
    if (!onPlane || !ref.current) return undefined;
    const head = merged ? { onMenu: openPlaneMenu, onDrag: relayPaneMove(item, () => ref.current) } : undefined;
    return trackPlane(ref.current, PANE_GAP, item.id, head);
  }, [onPlane, merged]);
  useEffect(() => { if (!merged) setPlaneMenu(null); }, [merged]);
  // The side column glides in when the person has just asked for it (sideGlide.ts).
  useLayoutEffect(() => { if (onPlane && ref.current) glideSideIn(ref.current); }, [onPlane]);

  const lifting = dragging.value === item.id;
  const came = lastAbsorbed.value;
  const absorbing = !!came && came.ids.includes(item.id);
  const skin = skinTarget.value;
  // A pane a sidebar drop just placed: the seam it now shares flashes once (magnet.css); the pane itself settles in (above).
  const attaching = !absorbing && lastAttached.value === item.id;
  const dimmed = paneDimmed(item.id, focusDimmed.value, focusLit.value, focusOnePane.value, focusDimActive.value);
  const lit = focusDimActive.value && focusLit.value === item.id;
  return (
    <section ref={ref} id={`pane-${item.id}`} class={`pane${lifting ? " lifting" : ""}${absorbing ? " absorbing" : ""}${attaching ? " attaching" : ""}`} data-pane={item.id} data-pos={pos} data-working={islands.value[item.appId]?.kind === "working" ? "" : undefined} data-dock={item.slot === "dock" ? "" : undefined} data-mini-region={item.slot === "dock" ? "shell.dock" : "shell.pane"} data-mini-region-label={item.slot === "dock" ? "Dock" : "Pane"} data-bare={bare ? "" : undefined} data-plane-edge={edge ? "" : undefined} data-side-col={onPlane ? "" : undefined} data-skin-target={skin?.kind === "view" && skin.id === item.id ? "true" : undefined} data-from={absorbing ? came.from : undefined} data-focus={focusedPane && multi ? "1" : undefined} data-bar-anchor={barAnchorPane.value === item.id ? "" : undefined} data-focus-dim={dimmed ? "" : undefined} data-focus-lit={lit ? "" : undefined} data-slide-over={slideOver} data-sayland={sayGlow.value === item.id ? "" : undefined} style={style}
      aria-label={`${itemTitle(item).app}${titles.value[item.id]?.title ? ` · ${titles.value[item.id].title}` : ""}${rimLabel(item.id)}`}
      onAnimationEnd={absorbing || attaching ? (e) => { if (e.target !== e.currentTarget) return; if (absorbing) lastAbsorbed.value = null; else if ((e as AnimationEvent).animationName === "seam-magnet-flash") lastAttached.value = null; } : undefined}
      onPointerDownCapture={() => focusView(item.id)}>
      {def ? def.PaneHead && <def.PaneHead item={item} focusedPane={focusedPane} multi={multi} pos={pos} onPointerDown={onDown} /> : !bare && (merged
        // Merged, the shell still draws the strip, so the column's top bar is the colour of every other pane's; the app's row sits on it.
        ? <div class="phead phead-under" aria-hidden="true" />
        : <PaneHeader item={item} onPointerDown={onDown} />)}
      {/* Ambient rim (labs.rim): the line under the pane's own head, over nothing of the page. A pane with no head here has none. */}
      {(def ? !!def.PaneHead : !bare && !merged) && <PaneRim id={item.id} here={focusedPane && multi} mark={!!def} />}
      {/* Merged: View options without a header, for the ⌘A-style shortcut (Frame.tsx clicks it) and the app's More button. */}
      {merged && <button type="button" hidden aria-label="View options" onClick={() => { const r = ref.current?.getBoundingClientRect(); if (r) openPlaneMenu(r.right - 8, r.top + 36); }} />}
      {merged && planeMenu && <PaneMenu item={item} x={planeMenu.x} y={planeMenu.y} onClose={() => setPlaneMenu(null)} />}
      {/* Fork the moment (labs.fork): the classic header wears its "As it is now" note; any other head gets it as a band. */}
      {(def || bare || merged) && <ForkPaneNote item={item} band />}
      <LentBand item={item} />
      <div class="pbody" data-mini-region="shell.pane-body" data-mini-region-label="Pane body" inert={lockedPanes.value.has(item.id) || undefined}><ViewBody item={item} /></div>
      {/* Passing paper: a pane lent view only still scrolls, and only scrolls (frame/LentScroll.tsx). */}
      <LentScroll item={item} />
      {/* Focus dims the world (labs.focusdim): the scrim over the pane's own chrome; its frame wears its own (frame/focusDim.css). */}
      {dimmed && <div class="fd-scrim" aria-hidden="true" />}
    </section>
  );
}

// ---------------------------------------------------------------- empty slot
/** An empty column. The first one is the home page (frame/Home.tsx); the others offer the apps. */
function EmptySlot({ index, style, joinLeft = false, joinRight = false, home, alone, took }: { index: number; style: Record<string, string | number>; joinLeft?: boolean; joinRight?: boolean; home?: boolean; /** The only column: there is nothing to close it for. */ alone?: boolean; took?: boolean }) {
  const note = <ForkSlotNote index={index} />;
  const ref = useRef<HTMLDivElement>(null);
  // A column that opens empty, or is left empty by the pane that closed, sits down as a pane does.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    arrivePane(el, false, took);
    return () => landPane(el);
  }, []);
  return (
    <div ref={ref} class="slot-empty home-slot" data-slot={index} data-join-left={joinLeft ? "" : undefined} data-join-right={joinRight ? "" : undefined} style={style} role="region" aria-label={`Empty pane ${index + 1}`}>
      {!alone && <span class="slot-x"><IconButton icon="x" size={14} label="Close this pane" onClick={() => { closeEmptyPane(index); focusFrontView(); }} /></span>}
      {home ? <Home column={index} note={note} /> : <EmptyPaneApps column={index} note={note} />}
    </div>
  );
}

// ---------------------------------------------------------------- single surface (X8)
/**
 * The one pane a focused layout mode shows: the focused column (the mode's app right after a switch, or whatever the
 * person opened since with the palette), else the mode's app, else the first column. The layout itself is not touched,
 * so going back to "shell" shows every column and the dock exactly as they were.
 */
export function singleSurface(mode: LayoutMode, cols: readonly ViewItem[], focusedItem: ViewItem | null, surfaceAppId: string | null): ViewItem | null {
  if (mode === "shell") return null;
  if (focusedItem && cols.some((c) => c.id === focusedItem.id)) return focusedItem;
  return cols.find((c) => c.appId === surfaceAppId) ?? cols[0] ?? null;
}

const editable = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** A focused mode with nothing to show (its app is not installed, or every pane was closed). */
function NoSurface({ mode }: { mode: LayoutMode }) {
  const m = modeInfo(mode);
  return (
    <div class="slot-empty" style={{ gridColumn: 1, gridRow: 1 }} role="region" aria-label={`${m.label} mode`}>
      <Icon name={m.icon} size={20} />
      <div>Nothing is open in {m.label} mode. Press {formatShortcut("Mod+K")} to open something.</div>
      <div class="apps"><Button size="sm" onClick={() => setLayoutMode("shell")}><Icon name="grid" size={13} />Show workspace</Button></div>
    </div>
  );
}

/** These zones sit above the iframe layer while native pages are occluded. */
/** The areas over one pane while a tab is dragged: they fade in and out over it, the pane stays as it is. */
function TabDropPanel({ style, children }: { style: JSX.CSSProperties; children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  useExit(ref);
  return <div ref={ref} class="tab-drop-panel" style={style}>{children}</div>;
}

function TabDropZone({ target, label }: { target: TabDropTarget; label: string }) {
  const [hot, setHot] = useState(false);
  return <div class={`tab-drop-zone${hot ? " hot" : ""}`} data-tab-drop={label}
    onDragOver={(e) => { if (!tabDrag.value) return; e.preventDefault(); e.stopPropagation(); setHot(true); if (e.dataTransfer) e.dataTransfer.dropEffect = "move"; }}
    onDragLeave={() => setHot(false)}
    onDrop={(e) => {
      e.preventDefault(); e.stopPropagation();
      const tab = tabDrag.value;
      setTabDrag(null); setHot(false);
      if (!tab) return;
      const request = tabDropRequest(layout.value, tab, target);
      if (!request) return;
      openView(request);
      // A tab dragged to the edge is the gesture first-run hints teach for a split (state/firstHints.ts).
      if ("index" in target) fastUse("split");
      // Living seams (labs): a tab moved onto another pane is a crossing; a no-op with the lab off.
      const seam = tabDropSeam(tab, "instance" in target ? target.instance : undefined);
      if (seam) recordSeam(seam);
    }}>{label}</div>;
}

const TakeWords = ({ into }: { into: PagesInto | undefined }) => (into ? <span class="take-words"><Icon name={TAKE_ICON[into]} size={16} />{TAKE_WORDS[into]}</span> : null);

/** Over a pane whose app takes pages (state/pageTakers.ts): the tab stays open where it is, and its page goes into what the pane shows. */
function PageDropZone({ item }: { item: ViewItem }) {
  const [hot, setHot] = useState(false);
  const into = pageTakers.value.get(item.id);
  if (!into) return null;
  return <div role="presentation" class={`tab-drop-zone take${hot ? " hot" : ""}`} data-tab-drop={TAKE_WORDS[into]}
    onDragOver={(e) => { if (!tabDrag.value) return; e.preventDefault(); e.stopPropagation(); setHot(true); if (e.dataTransfer) e.dataTransfer.dropEffect = "move"; }}
    onDragLeave={() => setHot(false)}
    onDrop={(e) => {
      e.preventDefault(); e.stopPropagation();
      const tab = tabDrag.value, pages = pagesOfDrag(tab, sbDragAll.value);
      setTabDrag(null); setHot(false);
      if (tab && pages.length) void handPages(item, pages, { source: tab.sourceInstance, at: pointInView(item.id, e.clientX, e.clientY) });
    }}><TakeWords into={into} /></div>;
}

// ---------------------------------------------------------------- the grid
/**
 * The grid's tracks for `l` showing `n` columns: one `fr` track per column slot (empty slots take the average weight)
 * with a PANE_GAP hairline track between them, and the dock's row under them. Panes() renders these, and a grip drag
 * writes them straight onto `.panes` in the frame it measured, so the frame layer can follow in that same frame.
 */
export function gridTracks(l: ShellLayout, n: Mode, shown: number = n): { cols: string; rows: string; colW: number[]; dockH: number } {
  const allCols = columns(l);
  const slots = columnSlots(l, n);
  const ws = weights(allCols);
  const avg = ws.length ? ws.reduce((a, b) => a + b, 0) / ws.length : 1;
  const weightById = new Map(allCols.map((c, k) => [c.id, ws[k] ?? avg]));
  const colW = slots.map((c) => (c ? weightById.get(c.id) ?? avg : avg));
  const dock = dockOf(l);
  const dockH = dock ? Math.max(MIN_DOCK, dock.size ?? DEFAULT_DOCK) : 0;
  return {
    // `shown` < n: the tablet slide-over (labs.tabletrooms) takes no track; it lies over the trailing edge instead.
    cols: colW.slice(0, shown).map((w) => `minmax(${MIN_PANE}px, ${w}fr)`).join(` ${PANE_GAP}px `),
    rows: dock ? `minmax(0, 1fr) ${PANE_GAP}px ${dockH}px` : "minmax(0, 1fr)",
    colW, dockH,
  };
}

/**
 * Pointer moves coalesced to one grid write per animation frame: `push` keeps the latest event, the frame applies it,
 * and `flush` (pointer up) applies a pending one at once. Each write lays the grid out and places the frames in the same
 * frame (`syncFrameLayerNow`), so iframes move in lockstep with their panes.
 */
function frameCoalescer(apply: (ev: PointerEvent) => void) {
  let latest: PointerEvent | null = null;
  let frame = 0;
  const run = () => { frame = 0; const ev = latest; latest = null; if (ev) apply(ev); };
  return {
    push(ev: PointerEvent) {
      latest = ev;
      if (frame) return;
      frame = -1;
      const id = requestAnimationFrame(run);
      if (frame === -1) frame = id; // a synchronous frame (tests) already ran
    },
    flush() { if (frame > 0) cancelAnimationFrame(frame); run(); },
    cancel() { if (frame > 0) cancelAnimationFrame(frame); frame = 0; latest = null; },
  };
}

/**
 * A grip drag's arrangement while the pointer is down. Each frame draws it on the grid and nothing else: the store's
 * layout is written once, when the drag ends, so a drag re-renders no component, restarts no save timer and sends
 * nothing to the other windows until then. `next` is applied to the layout of that moment, so a change that arrived
 * during the drag (a view opened, a pane closed) is kept.
 */
interface GripDraft { next: ((l: ShellLayout) => ShellLayout) | null }
/** Write the grid's tracks for `l` now (Preact writes the same values once `l` is the layout) and place the frames over them. */
function layOutNow(host: HTMLElement, n: Mode, l: ShellLayout, shown: number = n) {
  const t = gridTracks(l, n, shown);
  host.style.gridTemplateColumns = t.cols;
  host.style.gridTemplateRows = t.rows;
  syncFrameLayerNow();
}

/** Where a 6 px insertion bar sits so it is centred on the seam between two columns (magnet.css `.zone.ins`). */
const SEAM_BAR = -(PANE_GAP / 2) - 3;
const NAMES: Record<number, string[]> = { 1: ["Main"], 2: ["Left pane", "Right pane"], 3: ["Left pane", "Middle pane", "Right pane"] };
type Grip = number | "dock";

export function Panes() {
  const l = layout.value;
  const allCols = columns(l);
  const lm = layoutMode.value;
  const resize = useRef<{ grip: HTMLElement; cancel: () => void } | null>(null);
  // Track stage width in a ref so pixel-by-pixel window resize, sidebar drag, and sidebar collapse/expand
  // never re-render <Panes> or its children. Only flip React state when the columnsFit narrow threshold crosses,
  // and update whole-pixel gridTemplateColumns directly on the DOM node in lockstep with FrameLayer.
  const stageWRef = useRef(0);
  const stageElRef = useRef<HTMLDivElement | null>(null);
  const trackMetaRef = useRef<{ mode: Mode; tablet: boolean; phone: boolean; colW: number[]; vis: number; sideW: number | null }>({
    mode: l.mode,
    tablet: false,
    phone: false,
    colW: [],
    vis: l.mode,
    sideW: null,
  });
  const [narrowFit, setNarrowFit] = useState(false);
  const stageObs = useRef<ResizeObserver | null>(null);
  const applyStageWidth = useCallback((el: HTMLDivElement, w: number) => {
    stageWRef.current = w;
    const m = trackMetaRef.current;
    const nextNarrow = !columnsFit(w, m.mode) && !(m.tablet && columnsFit(w, tabletSplit(m.mode, m.tablet).shown));
    setNarrowFit((prev) => (prev === nextNarrow ? prev : nextNarrow));
    if (!nextNarrow && !m.phone && !resize.current && m.vis >= 2 && m.colW.length >= 2) {
      const cols = pixelTracks(m.colW.slice(0, m.vis), w, MIN_PANE, PANE_GAP, m.sideW);
      if (cols && el.style.gridTemplateColumns !== cols) {
        el.style.gridTemplateColumns = cols;
        syncFrameLayerNow();
      }
    }
  }, []);
  const stageRef = useCallback((el: HTMLDivElement | null) => {
    stageObs.current?.disconnect();
    stageObs.current = null;
    stageElRef.current = el;
    if (!el) return;
    // The grid's content box, untransformed (an entrance animation may scale the stage; getBoundingClientRect would
    // report the scaled width and no resize follows to correct it): what its tracks share out.
    const cs = getComputedStyle(el);
    const w0 = el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    applyStageWidth(el, w0);
    if (typeof ResizeObserver !== "undefined") {
      stageObs.current = new ResizeObserver((entries) => {
        const w = entries[entries.length - 1]?.contentRect.width;
        if (w !== undefined && w !== stageWRef.current) applyStageWidth(el, w);
      });
      stageObs.current.observe(el);
    }
  }, [applyStageWidth]);
  useLayoutEffect(() => {
    if (resize.current && !resize.current.grip.isConnected) resize.current.cancel();
  });
  // Panes settle when the arrangement changes or one of them takes the whole window (paneSettle.ts). Where they were is read
  // here, while the old arrangement is still drawn, and only on the render that changes it.
  const arrangement = `${lm}|${l.mode}|${columnSlots(l, l.mode).map((c) => c?.id ?? "").join(",")}|${dockOf(l)?.id ?? ""}|${l.dockSpan ?? ""}`;
  const filled = skinTarget.value?.kind === "view" ? skinTarget.value.id : null;
  const shape: StageShape = { mode: l.mode, dock: !!dockOf(l), ids: [...columnSlots(l, l.mode), dockOf(l)].flatMap((c) => (c ? [c.id] : [])) };
  const full = fullScreen.value, workspace = activeWorkspaceId.value;
  const seated = useRef<{ arrangement: string; filled: string | null; full: boolean; workspace: string; before: Map<string, PaneBox> | null; going: PaneGoing[]; shape: StageShape }>({ arrangement, filled, full, workspace, before: null, going: [], shape });
  const took = takesPlace(seated.current.shape, shape);
  if (seated.current.arrangement !== arrangement && !seated.current.before) {
    seated.current.before = measurePanes(stageElRef.current);
    // Fewer views on the stage of the same workspace: something was closed, moved to its own window or put away.
    if (seated.current.workspace === workspace && shape.ids.length + shape.mode < seated.current.shape.ids.length + seated.current.shape.mode) seated.current.going = readStage(stageElRef.current);
  }
  useLayoutEffect(() => {
    const was = seated.current;
    seated.current = { arrangement, filled, full, workspace, before: null, going: [], shape };
    const stage = stageElRef.current;
    if (!stage) return;
    if (was.going.length) leavePanes(stage, was.going);
    // A pane just let go flies from the pointer in the frame that draws its new place, so it is never seen there first.
    const dropped = settleInfo && paneEl(settleInfo.id);
    const id = settleInfo?.id;
    if (dropped && id && dragging.peek() === null) runSettle(dropped, id);
    // Full screen on Windows and Linux is there at once; a Mac's own animation says it already.
    if (was.filled !== filled || (was.full !== full && !isApplePlatform())) reseatPanes(stage);
    else if (was.before) shiftPanes(stage, was.before, id);
  });
  useLayoutEffect(() => () => resize.current?.cancel(), []);
  // Escape leaves a focused mode, unless something else owns the key (a dialog, a menu, a field, a drag).
  useEffect(() => {
    if (lm === "shell") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing) return;
      if (dragging.value !== null || editable(e.target) || document.querySelector("[role='dialog']:not([inert]), [role='menu']:not([inert]), .mini-menu:not([inert])")) return;
      e.preventDefault();
      setLayoutMode("shell");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lm]);
  const focusId = focused.value?.id ?? null;
  // Too narrow for the stored columns: one pane at a time (the focused one) with a switcher above it, no empty slots.
  // Nothing is written back, so the stored layout returns as soon as the stage is wide enough.
  const storedSlots = columnSlots(l, l.mode);
  // Rooms on a tablet (labs.tabletrooms): a third column waits as the slide-over, so only the two side by side need room.
  const tablet = tabletMode.value;
  // The shell at phone widths (labs.phoneshell): always one pane at a time, the room's columns and then its dock in turn,
  // full width and height; the strip (PhoneShell.tsx) says which and steps through them. Nothing is written back.
  const phone = phoneMode.value;
  const roomDock = dockOf(l);
  // A pane whose app needs a computer (its manifest's `needsComputer`) is left out of the steps; the strip says so.
  const { steps: phoneList, away: phoneAway } = phone ? phoneStepsFor(storedSlots, roomDock, needsComputerItem) : { steps: [], away: [] };
  const phoneShown = phone ? shownStep(phoneList, focusId) : null;
  const inCommons = lm === "shell" && labCommons.value && commonsOpen.value;
  const stageW = stageWRef.current;
  const ordinaryStage = lm === "shell" && !inCommons && !phone && !tablet;
  const narrow = phone || narrowFit || (!columnsFit(stageW, l.mode) && !(tablet && columnsFit(stageW, tabletSplit(l.mode, tablet).shown)));
  const n: Mode = narrow ? 1 : l.mode;
  const slots = phone ? [phoneShown] : narrow ? [shownColumn(storedSlots, focusId)] : storedSlots;
  const cols = slots.filter((c): c is ViewItem => c !== null);
  // Don't borrow a wide-stage toolbar before measurement when even the whole window cannot fit the columns.
  const waitingForNarrowStage = stageW <= 0 && !columnsFit(winW.peek(), l.mode);
  const ownsSinglePane = ordinaryStage && l.mode > 1 && (narrow || waitingForNarrowStage);
  const shownPane = ownsSinglePane && !waitingForNarrowStage ? cols[0]?.id ?? null : null;
  useLayoutEffect(() => {
    classicSinglePane.value = ownsSinglePane ? { layout: l, itemId: shownPane } : null;
  }, [ownsSinglePane, l, shownPane]);
  useLayoutEffect(() => () => { classicSinglePane.value = null; }, []);

  // Standing in the Commons (labs.commons, frame/Commons.tsx): the panes stand around you and the one you face is in front, live.
  // The layout is only read, so the columns come back exactly as they were.
  if (inCommons) return <Commons />;
  if (lm !== "shell") {
    const one = singleSurface(lm, allCols, focused.value, surfaceAppFor(lm, appList.value)?.id ?? null);
    const cell = { gridColumn: 1, gridRow: 1 };
    return (
      <div class="panes single" role="group" aria-label={`${modeInfo(lm).label} mode`} data-surface={lm} style={{ gridTemplateColumns: "minmax(0, 1fr)", gridTemplateRows: "minmax(0, 1fr)" }}>
        {one ? <Pane key={one.id} item={one} focusedPane={false} multi={false} style={cell} took={took} /> : <NoSurface mode={lm} />}
      </div>
    );
  }
  const switchable = phone ? [] : narrow ? storedSlots.filter((c): c is ViewItem => c !== null) : [];
  // In the phone mode the dock is one of the steps: drawn only when it is the one on screen, as a column (above).
  const dock = phone ? null : roomDock;
  const spanAll = !!dock && l.dockSpan === "all";
  const soloId = soloPane.value?.id ?? null;
  const ws = weights(allCols);
  // Rooms on a tablet (labs.tabletrooms): two columns side by side (`vis`); a third waits as the slide-over. Off, vis is n.
  const split = tabletSplit(n, tablet);
  const vis = split.shown;
  const slideItem = split.slide !== null ? slots[split.slide] ?? null : null;
  const slideOut = !!slideItem && slideOpen.value;
  // The slide-over takes no track (gridTracks' `shown`), so only the columns side by side share the stage's pixels.
  const tracks = gridTracks(l, l.mode, narrow ? l.mode : vis);
  const { rows: templateRows, colW, dockH } = tracks;
  // The Agent panel as the last column on the plane is a side column with its own narrow width (layout.ts sideColumnWidth).
  const lastCol = vis >= 2 ? slots[vis - 1] ?? null : null;
  const lastSize = lastCol?.size ?? 0;
  const sideW = lastCol && planeEligible(lastCol, "last", lastCol.id === slideItem?.id)
    ? lastSize >= MIN_PANE ? lastSize : SIDE_COLUMN_W // a size under MIN_PANE is a preset weight, not pixels
    : null;
  trackMetaRef.current = { mode: l.mode, tablet, phone, colW, vis, sideW };
  const pxCols = narrow ? null : pixelTracks(colW.slice(0, vis), stageW, MIN_PANE, PANE_GAP, sideW);
  // The side column's track gives up what its glide still hides (sideGlide.ts); at rest that is nothing.
  const templateCols = narrow ? "minmax(0, 1fr)" : pxCols ? (sideW === null ? pxCols : pxCols.replace(/(\d+)px$/, `calc($1px - var(${SIDE_HIDE}, 0px))`)) : tracks.cols;
  const rowsTemplate = phone ? "minmax(0, 1fr)" : templateRows;
  /** Sizes each grip had when it got focus (Escape puts them back). */
  const atFocus = useRef<Record<string, number[]>>({});
  const [snapMenu, setSnapMenu] = useState<{ grip: Grip; x: number; y: number } | null>(null);

  const place = (i: number) => ({ gridColumn: 2 * i + 1, gridRow: dock && (spanAll || i === 0) ? "1" : "1 / -1" });
  const dockStyle = { gridColumn: spanAll ? "1 / -1" : 1, gridRow: 3 };

  const dragId = dragging.value;
  const dragItem = dragId ? l.items.find((i) => i.id === dragId) : undefined;
  const allowed = new Set<ItemSlot | "full-page">((dragItem ? slotsOf(dragItem) : []).filter((s): s is ItemSlot => s === "pane" || s === "dock" || s === "sidebar-panel"));

  /** One place a grip's detent state changes: the grip's own mark, the ticks, the lab's counter and the announcer. */
  const snapper = (grip: HTMLElement) => {
    let at: number | null = null;
    return {
      set(next: number | null) {
        if (next === at) return;
        at = next;
        if (next === null) delete grip.dataset.snapped; else grip.dataset.snapped = "1";
        if (ticks.value) ticks.value = { ...ticks.value, on: next };
        if (next !== null) announce(`Snapped to ${snapName(next)}.`, { key: "snap", coalesceMs: 250 });
      },
      end() {
        if (at !== null) detentCaught.value++;
        delete grip.dataset.snapped;
        leaveMarks(grip.parentElement, ":scope > .snap-ticks");
        ticks.value = null;
      },
    };
  };

  const trackResize = (e: PointerEvent, grip: HTMLElement, frames: ReturnType<typeof frameCoalescer>, snap: ReturnType<typeof snapper>, draft: GripDraft) => {
    let ended = false;
    const finish = (commit: boolean) => {
      if (ended) return;
      ended = true;
      resize.current = null;
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", cancel, true);
      grip.removeEventListener("lostpointercapture", cancel);
      window.removeEventListener("blur", blur);
      if (commit) frames.flush(); else frames.cancel();
      // The drag's one layout write. A drag that lost its pointer keeps what it had drawn (only the queued move is dropped).
      const next = draft.next?.(layout.peek());
      draft.next = null;
      if (next) setLayout(next);
      grip.classList.remove("on"); resizing.value = false; snap.end();
      try { grip.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    };
    const move = (ev: PointerEvent) => { if (ev.pointerId === e.pointerId) frames.push(ev); };
    const up = (ev: PointerEvent) => { if (ev.pointerId === e.pointerId) finish(true); };
    const cancel = (ev?: PointerEvent) => { if (!ev || ev.pointerId === e.pointerId) finish(false); };
    const blur = () => finish(false);
    resize.current = { grip, cancel };
    // Capture can fail or the pointer can leave the divider before WebKit grants it.
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", cancel, true);
    grip.addEventListener("lostpointercapture", cancel);
    window.addEventListener("blur", blur);
  };

  // ---- column grip
  const startColResize = (e: PointerEvent, i: number) => {
    e.preventDefault();
    resize.current?.cancel();
    const grip = e.currentTarget as HTMLElement;
    const widths = measureCols();
    const sx = e.clientX;
    const base = widths[i] ?? 0, pair = base + (widths[i + 1] ?? 0);
    const points: DetentPoint[] = columnDetents(widths, i);
    const before = widths.slice(0, i).reduce((a, b) => a + b, 0) + PANE_GAP * i;
    let st: DetentState = { held: null };
    const snap = snapper(grip);
    resizing.value = true;
    grip.classList.add("on");
    ticks.value = points.length ? { axis: "x", at: points.map((p) => ({ f: p.f, pos: before + p.px + PANE_GAP / 2 })), on: null } : null;
    try { grip.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const draft: GripDraft = { next: null };
    const apply = (w: number[]) => {
      const slotW = new Map<string, number>();
      slots.forEach((c, k) => { if (c && k < w.length) slotW.set(c.id, w[k]); });
      draft.next = (l) => applyWidths(l, allCols.map((c, k) => slotW.get(c.id) ?? ws[k]));
    };
    const host = grip.parentElement as HTMLElement;
    const frames = frameCoalescer((ev) => {
      const raw = base + (ev.clientX - sx);
      let pos = raw;
      // Alt: free resize, no detents.
      if (ev.altKey || !points.length) { st = { held: null }; snap.set(null); }
      else { const r = magnetizePoints(raw, points, MIN_PANE, pair - MIN_PANE, st); st = r.state; pos = r.pos; snap.set(r.at); }
      apply(resizePair(widths, i, pos - base));
      layOutNow(host, n, draft.next!(layout.peek()), vis);
    });
    trackResize(e, grip, frames, snap, draft);
  };

  // ---- dock grip
  const startDockResize = (e: PointerEvent) => {
    e.preventDefault();
    resize.current?.cancel();
    const grip = e.currentTarget as HTMLElement;
    const host = grip.parentElement!;
    const total = host.getBoundingClientRect().height || areaHeight();
    const sy = e.clientY, h0 = dockH;
    const lo = MIN_DOCK, hi = clampDock(total, total);
    const points = detentPositions(total, MIN_DOCK).filter((p) => p.px >= lo && p.px <= hi);
    let st: DetentState = { held: null };
    const snap = snapper(grip);
    resizing.value = true; grip.classList.add("on");
    ticks.value = points.length ? { axis: "y", at: points.map((p) => ({ f: p.f, pos: total - p.px - PANE_GAP / 2 })), on: null } : null;
    try { grip.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const draft: GripDraft = { next: null };
    const frames = frameCoalescer((ev) => {
      const raw = h0 - (ev.clientY - sy);
      let pos = raw;
      if (ev.altKey || !points.length) { st = { held: null }; snap.set(null); }
      else { const r = magnetizePoints(raw, points, lo, hi, st); st = r.state; pos = r.pos; snap.set(r.at); }
      const height = clampDock(pos, total);
      draft.next = (l) => setDockHeight(l, height);
      layOutNow(host, n, draft.next(layout.peek()), vis);
    });
    trackResize(e, grip, frames, snap, draft);
  };

  // ---- grips from the keyboard: Arrow 24 px, Shift+Arrow next snap, Home/End, Enter lists the snaps, Escape restores
  const keyGrip = (e: KeyboardEvent, g: Grip) => {
    const fwd = g === "dock" ? "ArrowUp" : "ArrowRight", back = g === "dock" ? "ArrowDown" : "ArrowLeft";
    let a: ArrangeAction | null = null;
    if (e.key === fwd || e.key === back) a = { kind: "resize", grip: g, step: e.shiftKey ? "snap" : "fine", dir: e.key === fwd ? 1 : -1 };
    else if (e.key === "Home" || e.key === "End") {
      const pts = arrangeOps.snapPoints(g);
      const p = e.key === "Home" ? pts[0] : pts[pts.length - 1];
      if (p) a = { kind: "resizeTo", grip: g, snap: p.px };
    } else if (e.key === "Escape") {
      const s = atFocus.current[String(g)];
      if (s) a = { kind: "restore", grip: g, sizes: s };
    } else if (e.key === "Enter") {
      e.preventDefault();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setSnapMenu({ grip: g, x: Math.max(8, r.left - 100), y: g === "dock" ? Math.max(8, r.top - 8) : r.top + 24 });
      return;
    }
    if (!a) return;
    e.preventDefault();
    if (a.kind === "restore") e.stopPropagation();
    arrange(a, focusId ?? "");
  };
  const gripFocus = (g: Grip) => { atFocus.current[String(g)] = arrangeOps.sizes(g); };

  // Stable DOM order: sorted by id; placement is purely style.
  const rendered = [...cols, ...(dock ? [dock] : [])].sort((a, b) => (a.id < b.id ? -1 : 1));
  const slotIndex = new Map<string, number>();
  slots.forEach((c, i) => { if (c) slotIndex.set(c.id, i); });
  const names = NAMES[n];
  const nameOf = (i: number) => (slots[i] ? itemTitle(slots[i]).app : names[i]);

  /** `aria-value*` of a column grip: the leading pane's share of the pair (computed from layout ratios without subscribing Panes to every window-resize pixel). */
  const estStageW = Math.max(MIN_PANE * Math.max(1, vis), stageW > 0 ? stageW : winW.peek() - (sidebarShown.value ? 260 : 0));
  const colSum = colW.reduce((acc, w) => acc + (w || 1), 0) || 1;
  const colValue = (i: number) => {
    const a = colW[i] ?? 1, b = colW[i + 1] ?? 1, now = pct(a / (a + b || 1));
    const total = ((a + b) / colSum) * estStageW;
    const min = total > 2 * MIN_PANE ? pct(MIN_PANE / total) : 0;
    return { now, min, max: 100 - min, text: `${nameOf(i)} ${now} percent, ${nameOf(i + 1)} ${100 - now} percent` };
  };
  const dockValue = () => {
    const total = Math.max(1, winH.peek() - 58);
    return { now: pct(dockH / total), min: pct(MIN_DOCK / total), max: pct(clampDock(total, total) / total), text: `${dock ? itemTitle(dock).app : "Dock"} ${pct(dockH / total)} percent of the height` };
  };

  // ---- drop zones (§ 3.2): per column, left 26% inserts before, right 26% inserts after, the rest swaps
  const hot = (key: string) => (dropHover.value === key ? " hot" : "");
  // One pane of several on screen: its column indexes are not the stored ones, so moving between columns waits for room.
  const canPane = allowed.has("pane") && !narrow;
  const self = dragItem?.slot === "pane" ? slotIndex.get(dragItem.id) ?? -1 : -1;
  const sparse = slots.some((s) => s === null);
  // Inserting right next to where the pane already is (or inside a split that still has empty slots) would change nothing.
  const insertOk = (index: number) => canPane && cols.length > 0 && !(self >= 0 && sparse) && (self < 0 || (index !== self && index !== self + 1));
  const canTear = !!dragItem && !(isRuntimeWindow && l.items.length <= 1);
  const rims = ["top", "bottom", "right", ...(isRuntimeWindow || !sidebarShown.value ? ["left"] : [])];
  const dv = dock ? dockValue() : null;

  // ---- an app or a row dragged out of the sidebar (frame/sidebar/dnd.ts): every slot is drawn and named
  const ext = externalPaneDrag.value;
  const extApp = ext ? appById.value.get(ext.appId) : undefined;
  const extOn = !!ext && !!extApp;
  // Native pages step aside while the slots are up (for both internal pane drags and sidebar drags).
  const slotsUp = extOn || dragId !== null;
  useEffect(() => (slotsUp ? occlude("pane-drag") : undefined), [slotsUp]);
  const xh = (key: string) => (externalPaneHover.value === key ? " hot" : "");
  const extInsert = extOn && !sparse && cols.length > 0 && cols.length < Math.min(3, maxPanes.value);
  const extDock = !!extApp && appSlotsOf(extApp).includes("dock");
  // A tab, or another row of the sidebar, may go into what a pane shows (state/pageTakers.ts) instead of beside it or in its place.
  // None for a private one, or one the pane's app does not take.
  const carried = (tabDrag.value || sbDrag.value) && pageTakers.value.size > 0 ? carriedBy(tabDrag.value, sbDragAll.value) : null;
  const takes = (it: ViewItem | null | undefined): it is ViewItem => !!carried && !!it && it.id !== tabDrag.value?.sourceInstance && takesCarried(it.id, carried);
  const colPos = (i: number) => (vis < 2 ? undefined : i === 0 ? "first" as const : i >= vis - 1 ? "last" as const : "mid" as const);
  // The slot of the Agent panel when it sits clear on the plane (agentPlane.ts); the pane and grip before it are marked here, and
  // styles.css only acts on them while that pane really is clear.
  const planeAt = (() => {
    for (const r of rendered) {
      const at = r.slot === "pane" ? slotIndex.get(r.id) : undefined;
      if (at !== undefined && planeEligible(r, colPos(at), r.id === slideItem?.id)) return at;
    }
    return -1;
  })();
  const ringOn = ((): { id: string; edges: string; plane?: string; style: Record<string, string | number> } | null => {
    if (!focusId || cols.length + (dock ? 1 : 0) < 2 || focusId === slideItem?.id) return null;
    if (dock && focusId === dock.id) return { id: focusId, edges: spanAll || vis === 1 ? "left right bottom" : "left bottom", style: dockStyle };
    const at = slotIndex.get(focusId);
    if (at === undefined || at >= vis) return null;
    // The sides of the page card it stands on: there the line is the card's own edge, and two of them meeting are its round corner.
    const edges = [at === 0 && "left", at === vis - 1 && "right", !(dock && (spanAll || at === 0)) && "bottom"].filter(Boolean).join(" ");
    return { id: focusId, edges, plane: at === planeAt ? "panel" : at === planeAt - 1 ? "edge" : undefined, style: place(at) };
  })();
  // Living seams (labs): the dividers something crossed this session. Not while a pane, tab or sidebar row is being dragged.
  const seamsOn = labSeams.value && dragId === null && !tabDrag.value && !extOn;
  // A crossing between panes further apart is on every divider it went over; a dock under the first column counts as that column.
  const seams = seamsOn ? dividerSeams(seamPairsNow.value, slots.slice(0, vis), rendered, dock && !spanAll ? dock : null).filter((sm) => sm.index < vis - 1) : [];
  const seamNames = seams.some((sm) => sm.far || sm.gap)
    ? paneNames(slots.slice(0, vis).map((p) => (p ? { id: p.id, name: itemTitle(p).app } : null)), dock && !spanAll ? { id: dock.id, name: itemTitle(dock).app } : null)
    : {};
  // The dock's top edge counts as a seam: it borders every column side by side, or the first one only.
  const dockAbove = dock ? (spanAll ? slots.slice(0, vis) : slots.slice(0, 1)) : [];
  const dockEdge = seamsOn && dock ? dockSeam(seamPairsNow.value, dock, dockAbove, rendered) : null;
  const dockEdgeNames = dock && dockEdge
    ? dockNames({ id: dock.id, name: itemTitle(dock).app }, dockAbove.flatMap((p, column) => (p ? [{ id: p.id, name: itemTitle(p).app, column }] : [])), spanAll ? vis : 1)
    : {};
  // The drag glow: while a pane's frame drags something, the seams a drop from it could cross are lit.
  // It reaches every divider a drop could be drawn on, nearer or further away; a dock under the first column counts as it.
  const reach = seamsOn ? seamReach(seamDragFrom.value, slots.slice(0, vis), dock ?? null, dockAbove, dock && !spanAll ? dock : null) : null;
  // Quote the selection (state/seamQuote.ts): the Lasso card learns which panes sit across a seam from the selection's.
  useEffect(() => { publishSeamLayout(seamsOn ? { slots: slots.slice(0, vis), dock: dock ?? null, above: dockAbove } : null); });
  useEffect(() => () => publishSeamLayout(null), []);

  return (
    <>
    {switchable.length > 1 && <PaneSwitch items={switchable} shown={cols[0]?.id ?? null} />}
    {phone && <PhoneStrip steps={phoneList} shown={phoneShown} away={phoneAway} />}
    <div ref={stageRef} class={`panes${extOn ? " ext-drag" : ""}`} role="group" aria-label="Workspace" data-cols={tablet && n > 1 ? undefined : n} data-tablet={tablet ? n : undefined} data-narrow={narrow ? "" : undefined} data-phone={phone ? "" : undefined} data-away={phone && phoneAway.length ? "" : undefined} data-switch={switchable.length > 1 || phone ? "" : undefined} data-dock={dock ? (spanAll ? "all" : "first") : undefined} style={{ gridTemplateColumns: templateCols, gridTemplateRows: rowsTemplate }}>
      {rendered.map((it) => (
        <Pane key={it.id} took={took} edge={planeAt > 0 && it.slot === "pane" && slotIndex.get(it.id) === planeAt - 1} item={it} focusedPane={it.id === focusId} multi={cols.length + (dock ? 1 : 0) > 1} pos={it.slot === "pane" ? colPos(slotIndex.get(it.id) ?? 0) : undefined} bare={it.id === soloId}
          style={it.slot === "dock" && dock ? dockStyle : it.id === slideItem?.id ? {} : place(slotIndex.get(it.id) ?? 0)} slideOver={it.id === slideItem?.id ? (slideOut ? "open" : "shut") : undefined} />
      ))}
      {/* The first-run choice stands in for the empty pane: never both, one on top of the other. */}
      {!firstRunShown.value && Array.from({ length: vis }, (_, i) => i).filter((i) => !slots[i]).map((i, k) => <EmptySlot key={`e${i}`} index={i} style={place(i)} joinLeft={i > 0 && !slots[i - 1]} joinRight={i < vis - 1 && !slots[i + 1]} home={k === 0} alone={vis === 1} took={took} />)}

      {Array.from({ length: vis - 1 }, (_, i) => {
        const v = colValue(i);
        return (
          <div key={`g${i}`} class="grip v" data-plane-grip={i === planeAt - 1 ? "" : undefined} role="separator" aria-orientation="vertical" aria-label={`Resize ${names[i]} and ${names[i + 1]}`} tabIndex={0}
            aria-valuemin={v.min} aria-valuemax={v.max} aria-valuenow={v.now} aria-valuetext={v.text} aria-controls={slots[i] ? `pane-${slots[i].id}` : undefined}
            style={{ gridColumn: 2 * i + 2, gridRow: spanAll ? "1" : "1 / -1" }}
            onPointerDown={(e) => startColResize(e as PointerEvent, i)} onKeyDown={(e) => keyGrip(e as KeyboardEvent, i)} onFocus={() => gripFocus(i)}
            onDblClick={() => setLayout(resetWidths(layout.value))}><span class="grip-hit" aria-hidden="true" /></div>
        );
      })}
      {seams.map((sm) => (
        // Beside an empty slot the divider's sides are the nearest panes past it, named as the ledger names them.
        <SeamMark key={`seam:${seamKey(sm)}`} seam={sm} leftName={sm.gap ? seamNames[sm.left] ?? "" : nameOf(sm.index)} rightName={sm.gap ? seamNames[sm.right] ?? "" : nameOf(sm.index + 1)} names={seamNames} shown={rendered}
          style={{ gridColumn: 2 * sm.index + 2, gridRow: spanAll ? "1" : "1 / -1" }} />
      ))}
      {reach?.dividers.map((i) => <SeamReach key={`reach:${i}`} far={reach.far?.includes(i)} style={{ gridColumn: 2 * i + 2, gridRow: spanAll ? "1" : "1 / -1" }} />)}
      {dock && dv && reach?.dock && <SeamReach key="reach:dock" edge="dock" style={{ gridColumn: spanAll ? "1 / -1" : 1, gridRow: 2 }} />}
      {/* Patch cables (labs): the cables plugged between panes, over them. Not while a pane, tab or sidebar row is being dragged. */}
      {dragId === null && !tabDrag.value && !extOn && <CableLayer />}
      {/* Rooms on a tablet (labs.tabletrooms): the slide-over's tab, and its Pin in and Close when it is out. */}
      {slideItem && dragId === null && !extOn && <SlideControls item={slideItem} open={slideOut} />}
      {dock && dv && dockEdge && (
        <SeamMark key={`seam:dock:${dock.id}`} seam={dockEdge} names={dockEdgeNames} shown={rendered} style={{ gridColumn: spanAll ? "1 / -1" : 1, gridRow: 2 }} />
      )}
      {dock && dv && (
        <div class="grip h" role="separator" aria-orientation="horizontal" aria-label="Resize the dock" tabIndex={0} style={{ gridColumn: spanAll ? "1 / -1" : 1, gridRow: 2 }}
          aria-valuemin={dv.min} aria-valuemax={dv.max} aria-valuenow={dv.now} aria-valuetext={dv.text} aria-controls={`pane-${dock.id}`}
          onPointerDown={(e) => startDockResize(e as PointerEvent)} onKeyDown={(e) => keyGrip(e as KeyboardEvent, "dock")} onFocus={() => gripFocus("dock")}
          onDblClick={() => setLayout(setDockHeight(layout.value, dockFor(dock.appId)))}><span class="grip-hit" aria-hidden="true" /></div>
      )}

      {/* The line round the pane in use (styles.css .pane-ring): after the grips, which it covers at rest. */}
      {ringOn && <i key={`ring:${ringOn.id}`} class="pane-ring" aria-hidden="true" data-edges={ringOn.edges} data-plane-side={ringOn.plane} style={ringOn.style} />}

      {/* Not under the slots of a row out of the sidebar, which say the same places in their own words. */}
      {tabDrag.value && !extOn && Array.from({ length: vis }, (_, i) => {
        const drag = tabDrag.value;
        const item = slots[i];
        const full = allCols.length >= 3;
        const canTransfer = Boolean(drag && item && item.appId === drag.appId && item.id !== drag.sourceInstance);
        return <TabDropPanel key={`tab-${i}`} style={place(i)}>
          <TabDropZone target={full ? { window: true } : { index: i }} label={full ? "New window" : "Open on the left"} />
          {canTransfer && item ? <TabDropZone target={{ instance: item.id }} label="Move tab here" /> : takes(item) ? <PageDropZone item={item} /> : <div class="tab-drop-spacer" />}
          <TabDropZone target={full ? { window: true } : { index: i + 1 }} label={full ? "New window" : "Open on the right"} />
        </TabDropPanel>;
      })}

      {tabDrag.value && !extOn && takes(dock) && <TabDropPanel style={dockStyle}><PageDropZone item={dock} /></TabDropPanel>}

      {/* A file dragged out of Files (labs.filedrag): an area over each pane that takes it. */}
      <FileDropAreas styleOf={(id) => { const at = slotIndex.get(id); return dock?.id === id ? dockStyle : at === undefined ? undefined : place(at); }} />

      <SnapTicks />

      {snapMenu && (
        <Popover x={snapMenu.x} y={snapMenu.y} width={220} onClose={() => setSnapMenu(null)} label="Snap points">
          {arrangeOps.snapPoints(snapMenu.grip).map((p) => (
            <MenuItem key={p.px} shortcut={`${Math.round(p.ratio * 100)}%`} onClick={() => { const g = snapMenu.grip; setSnapMenu(null); arrange({ kind: "resizeTo", grip: g, snap: p.px }, focusId ?? ""); }}>
              {p.label.charAt(0).toUpperCase() + p.label.slice(1)}
            </MenuItem>
          ))}
        </Popover>
      )}

      {dragItem && (
        <>
          {canPane && Array.from({ length: vis }, (_, i) => i).flatMap((i) => {
            const filled = slots[i] !== null;
            const before = filled && insertOk(i), after = filled && insertOk(i + 1);
            const out = [];
            if (self !== i) out.push(
              <div key={`z${i}`} class={`zone${hot(`swap:${i}`)}`} data-drop={`swap:${i}`} data-pos={before || after ? undefined : colPos(i)} style={{ ...place(i), marginLeft: before ? "26%" : 0, marginRight: after ? "26%" : 0 }} aria-hidden="true" />,
            );
            if (before) out.push(
              <div key={`il${i}`} class="zone-hit" data-drop={`insert:${i}`} style={{ ...place(i), justifySelf: "start", width: "26%" }} aria-hidden="true">
                <i class={`zone ins${hot(`insert:${i}`)}`} style={{ position: "absolute", top: 0, bottom: 0, left: i === 0 ? 0 : SEAM_BAR }} />
              </div>,
            );
            if (after) out.push(
              <div key={`ir${i}`} class="zone-hit" data-drop={`insert:${i + 1}`} style={{ ...place(i), justifySelf: "end", width: "26%" }} aria-hidden="true">
                <i class={`zone ins${hot(`insert:${i + 1}`)}`} style={{ position: "absolute", top: 0, bottom: 0, right: i === vis - 1 ? 0 : SEAM_BAR }} />
              </div>,
            );
            return out;
          })}
          {allowed.has("dock") && dragItem.slot !== "dock" && (
            <div class={`zone${hot("dock")}`} data-drop="dock" aria-hidden="true"
              style={dock ? { ...dockStyle, zIndex: 48 } : { gridColumn: "1 / -1", gridRow: 1, alignSelf: "end", height: "30%", margin: 0, zIndex: 48 }}>Bottom dock</div>
          )}
          {canTear && (
            <div class={`tear-rim${hot("tear")}`} aria-hidden="true">
              {rims.map((r) => <i key={r} data-rim={r} data-drop="tear" />)}
            </div>
          )}
          <MoveWords item={dragItem} />
          {canTear && dropHover.value === "tear" && tearChip.value && (
            <div class="tear-chip" aria-hidden="true" style={{ left: `${tearChip.value.x}px`, top: `${tearChip.value.y}px` }}><Icon name="popout" size={12} />New window</div>
          )}
        </>
      )}

      {ext && extApp && (
        <>
          {cols.length === 0 && n === 1 && <div class={`zone xz${xh("stage")}`} data-drop="stage" style={{ gridColumn: "1 / -1", gridRow: "1 / -1" }} aria-hidden="true">{paneDropHint("stage")}</div>}
          {Array.from({ length: vis }, (_, i) => i).flatMap((i) => {
            if (!slots[i]) return cols.length === 0 && n === 1 ? [] : [<div key={`xs${i}`} class={`zone xz${xh(`slot:${i}`)}`} data-drop={`slot:${i}`} data-pos={colPos(i)} style={place(i)} aria-hidden="true">{paneDropHint(`slot:${i}`)}</div>];
            const last = i === vis - 1;
            const into = takes(slots[i]) ? pageTakers.value.get(slots[i]?.id ?? "") : undefined;
            const out = [
              <div key={`xw${i}`} class={`zone xz${into ? " under-take" : ""}${xh(`swap:${i}`)}`} data-drop={`swap:${i}`} data-pos={extInsert ? undefined : colPos(i)} style={{ ...place(i), marginLeft: extInsert && i === 0 ? "26%" : 0, marginRight: extInsert ? "26%" : 0 }} aria-hidden="true">Replace {nameOf(i)}</div>,
            ];
            // Above "Replace", which keeps the middle of the pane as it was.
            if (into) out.push(<div key={`xt${i}`} class={`zone xz take${xh(`take:${i}`)}`} data-drop={`take:${i}`} style={{ ...place(i), marginLeft: extInsert && i === 0 ? "26%" : 0, marginRight: extInsert ? "26%" : 0 }} aria-hidden="true"><TakeWords into={into} /></div>);
            if (extInsert && i === 0) out.push(<div key="xi0" class={`zone xz ins-x${xh("insert:0")}`} data-drop="insert:0" style={{ ...place(i), justifySelf: "start", width: "24%" }} aria-hidden="true">Left</div>);
            if (extInsert) out.push(<div key={`xi${i + 1}`} class={`zone xz ins-x${xh(`insert:${i + 1}`)}`} data-drop={`insert:${i + 1}`} style={{ ...place(i), justifySelf: "end", width: "24%" }} aria-hidden="true">{last ? "Right" : "Between"}</div>);
            return out;
          })}
          {extDock && (
            <div class={`zone xz${xh("dock")}`} data-drop="dock" aria-hidden="true"
              style={dock ? { ...dockStyle, zIndex: 48 } : { gridColumn: "1 / -1", gridRow: 1, alignSelf: "end", height: "24%", margin: 0, zIndex: 48 }}>Bottom dock</div>
          )}
          {takes(dock) && <div class={`zone xz take${xh("take:dock")}`} data-drop="take:dock" aria-hidden="true" style={{ ...dockStyle, zIndex: 49 /* style-ok: one above the dock zones it lies on (48) */ }}><TakeWords into={pageTakers.value.get(dock.id)} /></div>}
          <div class={`tear-rim${xh("tear")}`} aria-hidden="true">
            {rims.map((r) => <i key={r} data-rim={r} data-drop="tear" />)}
          </div>
          <div class="sb-drag-ghost" role="presentation" style={{ "--gx": `${ext.x}px`, left: `${ext.x}px`, top: `${ext.y}px` }}>
            <AppIcon src={api.iconUrl(ext.appId)} size={14} fallback="box" />
            <b>{ext.title}</b>
            <span class="hint">{paneDropHint(externalPaneHover.value, Array.from({ length: vis }, (_, i) => nameOf(i)))}</span>
          </div>
        </>
      )}
    </div>
    </>
  );
}

/**
 * What letting a moved pane go over `key` does, in words: the pane's place alone ("Right pane") did not say that the one there
 * changes places with it. Null where a drop changes nothing, or where the window's edge says it already.
 */
export function moveWords(l: ShellLayout, item: ViewItem, key: string | null, max: number): string | null {
  const to = parseDrop(key);
  if (!to || to.kind === "tear") return null;
  const swap = (other: ViewItem) => {
    if (slotsOf(other).includes(item.slot)) return `Swap with ${itemTitle(other).app}`;
    return `${itemTitle(other).app} can’t go ${item.slot === "dock" ? "in the dock" : "in the side panel"}`;
  };
  if (to.kind === "dock" || to.kind === "side") {
    const there = l.items.find((i) => i.slot === (to.kind === "dock" ? "dock" : "sidebar-panel"));
    return there ? swap(there) : to.kind === "dock" ? "Dock at the bottom" : "Move to the side panel";
  }
  if (to.kind === "swap") { const there = columnSlots(l, l.mode)[to.index]; return there ? swap(there) : "Move here"; }
  const cols = columns(l);
  // With no room for one more column, a view from the dock or the side panel changes places with the nearest one (layout.ts insertView).
  const near = item.slot !== "pane" && cols.length >= Math.min(3, max) ? cols[Math.min(cols.length - 1, to.index)] : undefined;
  if (near) return swap(near);
  return to.index === 0 ? "Move to the left" : to.index >= cols.length ? "Move to the right" : "Move in between";
}

/** The words beside the pointer while a pane is moved. On its own, so following the pointer never draws <Panes> again. */
function MoveWords({ item }: { item: ViewItem }) {
  const at = moveAt.value;
  const words = at && moveWords(layout.value, item, dropHover.value, maxPanes.value);
  if (!at || !words) return null;
  return (
    <div class="sb-drag-ghost move-words" aria-hidden="true" style={{ "--gx": `${at.x}px`, left: `${at.x}px`, top: `${at.y}px` }}><span class="hint">{words}</span></div>
  );
}

/** Isolated snap-tick overlay: updating magnetic detent highlights during grip drag never re-renders <Panes> or any <Pane>. */
function SnapTicks() {
  const t = ticks.value;
  if (!t) return null;
  return (
    <div class="snap-ticks" aria-hidden="true">
      {t.at.map((p) => (
        <span key={p.f} class={`snap-tick ${t.axis}${t.on === p.f ? " on" : ""}`} style={t.axis === "x" ? { left: `${p.pos}px` } : { top: `${p.pos}px` }}>
          <span class="lbl">{Math.round(p.f * 100)}%</span>
        </span>
      ))}
    </div>
  );
}

/**
 * Above the stage while it shows one pane of several (columnsFit): one tab per view, the shown one selected; choosing a
 * tab focuses that view, which is what decides the pane shown. Frames skin it with --pane-switch-* (styles.css).
 */
function PaneSwitch({ items, shown }: { items: ViewItem[]; shown: string | null }) {
  const strip = useRef<HTMLDivElement>(null);
  useListMotion(strip, items.map((it) => it.id), { aside: true });
  useTabGlide(strip, shown);
  return (
    <div ref={strip} class="pane-switch" role="tablist" aria-label="Views in this layout">
      {items.map((it) => {
        const on = it.id === shown;
        // Two views of one app ("Mail", "Mail") read the same; name the view too when it differs from the app.
        const t = itemTitle(it);
        const label = t.title && t.title !== t.app ? `${t.app} · ${t.title}` : t.app;
        return (
          <button key={it.id} data-flip-key={it.id} type="button" role="tab" aria-selected={on} aria-controls={on ? `pane-${it.id}` : undefined} tabIndex={on ? 0 : -1}
            title={label}
            onClick={() => focusView(it.id)}
            onKeyDown={(e) => {
              const k = (e as KeyboardEvent).key;
              const d = k === "ArrowRight" ? 1 : k === "ArrowLeft" ? -1 : 0;
              if (!d) return;
              e.preventDefault();
              const next = items[(items.indexOf(it) + d + items.length) % items.length];
              focusView(next.id);
              requestAnimationFrame(() => document.querySelector<HTMLElement>('.pane-switch [aria-selected="true"]')?.focus());
            }}>
            <span class="ps-ico" aria-hidden="true">{it.appId === CORE ? <Icon name={t.icon} size={14} /> : <AppIcon src={api.iconUrl(it.appId)} size={14} fallback={t.icon} />}</span>
            <span class="ps-title" dir="auto">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

export const dropHoverSignal = dropHover;
