// Pop-ups over native pages (CONTRACT.md § 5, "Pop-ups over native pages").
//
// Native pages (host.webview) are drawn above the shell's HTML. Any shell overlay that can sit over
// them — menus, the palette, dialogs, sheets, the voice stage — calls `occlude(reason)` while it is
// open and the returned function when it closes. Outside the desktop window this is a no-op.
//
// Two ways to show an overlay above live pages, chosen by the desktop:
// - lifted (macOS, Linux on X11): the pages keep painting under the overlay boxes the shell reports (macOS raises the
//   shell's webview, masked to the gaps plus those boxes; Linux cuts a hole in each page per box); clicks outside the
//   boxes go to the pages.
// - snapshots (Windows, Linux on Wayland, or an overlay that cannot be lifted): the desktop swaps the pages for pictures.
//
// Wire protocol (desktop IPC, `window.ipc.postMessage`):
//   shell → desktop  {type:"occlude", on:true, lift?:true, backdrop?:true, rects?, modal?, keyboard?}   first hold, then every
//                    HEARTBEAT_MS while held (a lease); again at once when `lift` changes. `lift` = every holder is a box
//                    `measureOverlays` finds, and `rects` is where they are now, so the page makes room in the same step
//   desktop → shell  __MINI_SHELL__.occlusion({seq, lifted:true, pages:[]})      lifted: no pictures, overlays may show
//   shell → desktop  {type:"overlayRects", seq, rects:[{x,y,w,h,r}], modal, keyboard}   while lifted, on every change
//   desktop → shell  __MINI_SHELL__.occlusion({seq, format?, pages:[{id,x,y,w,h,png}]})   snapshots, CSS px of the shell
//   shell → desktop  {type:"occlusionPainted", seq}  after the pictures are on screen; the desktop hides the views
//   desktop → shell  __MINI_SHELL__.occlusionHidden(seq)    when waitForHide was true, all views have been hidden
//   shell → desktop  {type:"occlude", on:false}     last overlay closed (after RELEASE_DELAY_MS, so menu → dialog does not flicker)
//   desktop → shell  __MINI_SHELL__.occlusion({seq, pages:[], done:true})        views are back; drop the pictures
//   desktop → shell  __MINI_SHELL__.occlusionMove({seq, id, x, y, w, h})          a page moved while hidden
//
// An app's own menu (frame bridge, `postMessage`; AppFrame.tsx calls `occludeApp`, appOverlay.ts checks the boxes):
//   app → shell  {mini:1, type:"overlay.rects", rects:[{x,y,w,h,r?}], modal?}   the menu's boxes in the app's viewport, before
//                `occlude on:true` and on every change; no boxes = closed. A hold with boxes counts as liftable
//   shell → app  {mini:1, type:"overlay.live", on}   whether a page can stay live under the app's menus (false after a refused lift)
import { batch, computed, effect, signal } from "@preact/signals";
import { afterOverlayFrame, nextOverlayFrame, OVERLAY_READY_CAP_MS, restingBox, setOverlayAtOnce, setOverlayHold, setOverlayReady } from "@mini/kit";
import { placeAppRects, type AppOverlay, type FrameBox } from "./appOverlay";
import { nativePageRects } from "./tooltipSetup";

const holders = signal<ReadonlyMap<symbol, string>>(new Map());

/** The boxes an app reported for its own hold, by hold (`occludeApp`). A hold is in here only while its boxes are present. */
interface AppRegion { overlay: AppOverlay; frame: () => FrameBox | null }
const appRegions = signal<ReadonlyMap<symbol, AppRegion>>(new Map());

/** True while at least one overlay holds occlusion. */
export const occluded = computed(() => holders.value.size > 0);

/** Reasons currently holding occlusion (for debugging and tests). */
export const occlusionReasons = computed(() => [...holders.value.values()]);

/** Only overlays with a full click shield can lift on systems without hit-test overrides. */
const BACKDROP_REASONS = new Set(["menu-backdrop", "dialog-backdrop", "sidebar-sheet", "island", "palette", "address-backdrop"]);
export const backdropHeld = computed(() => [...holders.value].some(([key, reason]) => BACKDROP_REASONS.has(reason) || appRegions.value.get(key)?.overlay.modal === true));

/** Surfaces measured by measureOverlays. Whole-pane overlays still need snapshots. */
export const LIFTABLE_REASONS: ReadonlySet<string> = new Set([...BACKDROP_REASONS, "menu", "dialog", "sheet", "lasso", "toast", "seam", "tide", "desk-tab", "kept-widget", "site-card"]);

/** True while something holds occlusion and every holder can be drawn above live pages. */
export const liftable = computed(() => holders.value.size > 0 && [...holders.value].every(([key, r]) => LIFTABLE_REASONS.has(r) || appRegions.value.has(key)));

/** True while something holds occlusion that can only be shown with snapshots (it draws over whole panes). */
export const unliftableHeld = computed(() => [...holders.value].some(([key, r]) => !LIFTABLE_REASONS.has(r) && !appRegions.value.has(key)));

// ---------------------------------------------------------------- lasting holds (small boxes that stay up)

/** True from the shell's `occlude on:true` to its `on:false` (after the release delay): the desktop may still be occluding. */
export const desktopHeld = signal(false);
/** True once the desktop answered a hold that asked to be lifted with pictures: this window cannot lift (Windows,
 *  Linux on Wayland, a window that gave up). A small box that stays up must then never hold, or the pages would stay pictures. */
export const liftRefused = signal(false);

/** The same for a hold with a full click shield (a menu, a dialog). macOS 27 lifts those and gives everything else pictures, so a
 *  toast that was answered with pictures says nothing about a menu. */
export const shieldRefused = signal(false);
/** True once this desktop lifted the shell. Linux learns it so: only under X11 can it. */
const liftSeen = signal(false);

/**
 * Watches the holds the shell posts, to tell whether pictures that arrive answer a hold that asked to be lifted from its
 * start (the desktop cannot lift) rather than one that an overlay needing pictures joined (expected). Pure.
 */
export function createLiftWatch() {
  let on = false;
  let asked = false;
  let shielded = false;
  return {
    /** A message the link posted. */
    posted(msg: Record<string, unknown>): void {
      if (msg.type !== "occlude") return;
      const next = msg.on === true;
      if (next && !on) { asked = msg.lift === true; shielded = msg.backdrop === true; }
      else if (!next || msg.lift !== true) asked = false;
      if (msg.backdrop !== true) shielded = false;
      on = next;
    },
    /** Pictures arrived. True when they answer a hold that asked to be lifted all along. */
    pictures(): boolean { const refused = asked; asked = false; return refused; },
    /** Whether the hold those pictures answer had a click shield all along. Ask before `pictures`. */
    get shielded(): boolean { return asked && shielded; },
  };
}
const liftWatch = createLiftWatch();

// ---------------------------------------------------------------- "are the pictures up yet?"

export interface ReadinessTimers { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(t: unknown): void }

/**
 * Tracks whether the native pages have been swapped for pictures since the last overlay opened, for callers that must
 * not start (the voice stage unfolding over the pages) until they have. Pure: the shell wires it to `occlude`, the
 * snapshot acknowledgement and the platform.
 */
export function createReadiness(timers: ReadinessTimers, timeoutMs = OVERLAY_READY_CAP_MS) {
  let held = false;
  let painted = false;
  const waiters = new Set<() => void>();
  const flush = () => { for (const done of waiters) done(); };
  return {
    /** The first overlay opened. */
    hold() { held = true; painted = false; },
    /** Native pages are hidden, lifted underneath the overlay, or absent. */
    paint() { painted = true; flush(); },
    /** The last overlay closed, or the desktop has put the pages back: nobody is waiting for pictures any more. */
    release() { held = false; flush(); },
    /** Resolves when the pictures are up; at once when nothing is held; after `timeoutMs` at the latest (a hidden window never paints). */
    wait(): Promise<void> {
      if (!held || painted) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const t = timers.setTimeout(() => done(), timeoutMs);
        const done = () => { waiters.delete(done); timers.clearTimeout(t); resolve(); };
        waiters.add(done);
      });
    },
  };
}
const readiness = createReadiness({ setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) });

/**
 * Resolves once the native pages have been swapped for pictures after the latest `occlude()`: the moment something may
 * safely cover them (the voice stage starts its animation here instead of guessing two frames). Resolves at once outside
 * the desktop window, when nothing holds occlusion, and after the emergency timeout at the latest.
 */
export function whenOcclusionReady(): Promise<void> {
  return isDesktop() && occluded.peek() ? readiness.wait() : Promise.resolve();
}

/** Hold occlusion while an overlay is open; call the returned function once when it closes. */
export function occlude(reason: string): () => void {
  return holdOcclusion(reason).release;
}

function holdOcclusion(reason: string, region?: AppRegion): { key: symbol; release: () => void } {
  // peek(): overlays call this from inside effects; reading `.value` there would subscribe the
  // effect to the holders it writes, a "Cycle detected" loop.
  const key = Symbol(reason);
  // During a menu → dialog handoff the desktop keeps the same hold and sends no second confirmation.
  if (!desktopHeld.peek() || (lifted.peek() !== null && !LIFTABLE_REASONS.has(reason) && !region)) readiness.hold();
  const next = new Map(holders.peek());
  next.set(key, reason);
  batch(() => {
    if (region) setAppRegion(key, region);
    holders.value = next;
  });
  let released = false;
  return {
    key,
    release: () => {
      if (released) return;
      released = true;
      const after = new Map(holders.peek());
      after.delete(key);
      batch(() => {
        holders.value = after;
        setAppRegion(key, null);
      });
      if (after.size === 0 && !desktopHeld.peek()) readiness.release();
    },
  };
}

function setAppRegion(key: symbol, region: AppRegion | null): void {
  const had = appRegions.peek().has(key);
  if (!region && !had) return;
  const next = new Map(appRegions.peek());
  if (region) next.set(key, region); else next.delete(key);
  appRegions.value = next;
}

/** What an app's hold lets its frame do after `occludeApp`. */
export interface AppHold {
  /** The app's boxes changed; null (or no boxes) = its overlay is closed. Ignored after `release`. */
  set(overlay: AppOverlay | null): void;
  /** The frame moved or resized: measure it again. */
  moved(): void;
  release(): void;
}

/**
 * Hold occlusion for an app's own menu or pop-up. While the app has reported boxes the hold counts as liftable, and as a
 * backdrop when the app said the overlay is modal, so the page stays live under it (macOS 27 lifts only backdrop holds).
 * The boxes are the app's, clipped to `frame()` (the app's iframe on the shell's screen); the hold is this frame's alone,
 * so a second app's hold never changes it. Without boxes it is a plain hold: the pages are pictures, as before.
 */
export function occludeApp(appId: string, frame: () => FrameBox | null, overlay: AppOverlay | null): AppHold {
  const live = (o: AppOverlay | null): AppRegion | null => (o && o.rects.length > 0 ? { overlay: o, frame } : null);
  const { key, release } = holdOcclusion(`app:${appId}`, live(overlay) ?? undefined);
  let open = true;
  return {
    set: (o) => { if (open) setAppRegion(key, live(o)); },
    moved: () => { if (open && appRegions.peek().has(key)) requestRegionReport?.(); },
    release: () => { open = false; release(); },
  };
}

// ---------------------------------------------------------------- snapshots painted by the shell

/** How the desktop encoded a message's pictures. A message without `format` is PNG (desktops from before the field). */
export type SnapshotFormat = "image/png" | "image/jpeg";
const SNAPSHOT_FORMATS: readonly SnapshotFormat[] = ["image/png", "image/jpeg"];
/** One picture: where the page is (CSS px), its encoding and its base64 bytes (`png` on the wire, whatever the format). */
export interface SnapshotPage { id: string; x: number; y: number; w: number; h: number; format: SnapshotFormat; data: string }
export interface OcclusionMsg { seq: number; pages: SnapshotPage[]; done?: boolean; lifted?: boolean; waitForHide?: boolean }

/** The `<img src>` of a picture. */
export const snapshotSrc = (p: Pick<SnapshotPage, "format" | "data">): string => `data:${p.format};base64,${p.data}`;

/** The pictures standing in for hidden native pages (rendered by `<OcclusionLayer/>`). */
export const snapshots = signal<{ seq: number; pages: SnapshotPage[] } | null>(null);

const MAX_PAGES = 64;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Validate a message from the desktop (it comes from our own process, but stay strict). */
export function parseOcclusionMsg(raw: unknown): OcclusionMsg | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  const seq = num(m.seq);
  if (seq === null || !Array.isArray(m.pages) || m.pages.length > MAX_PAGES) return null;
  const format = m.format === undefined ? "image/png" : SNAPSHOT_FORMATS.find((f) => f === m.format);
  if (!format) return null;
  const pages: SnapshotPage[] = [];
  for (const p of m.pages as unknown[]) {
    if (!p || typeof p !== "object") return null;
    const r = p as Record<string, unknown>;
    const [x, y, w, h] = [num(r.x), num(r.y), num(r.w), num(r.h)];
    if (typeof r.id !== "string" || typeof r.png !== "string" || x === null || y === null || w === null || h === null) return null;
    if (!/^[A-Za-z0-9+/=]*$/.test(r.png.slice(0, 64))) return null;
    pages.push({ id: r.id, x, y, w: Math.max(0, w), h: Math.max(0, h), format, data: r.png });
  }
  const lifted = m.lifted === true;
  // A lifted shell has no pictures: a message claiming both is not one the desktop sends.
  if (lifted && pages.length > 0) return null;
  return { seq, pages, done: m.done === true, lifted, waitForHide: typeof m.waitForHide === "boolean" ? m.waitForHide : undefined };
}

/** The generation the shell is lifted for (macOS), or `null`. */
export const lifted = signal<number | null>(null);

// ---------------------------------------------------------------- overlay boxes (while lifted)

/** The surfaces a lifted shell shows over live pages, one box each. */
export const OVERLAY_BOX_SELECTOR = ".bb-addr, .mini-menu, .mini-dialog, .mini-sheet, .palette:not(.standalone), .mini-toast, .collab-pop, .sidebar.sheet, .island-card, .ls, .seam-badge, .seam-ledger, .tide-count, .tide-tray, .desktab, .kw, .mini-hovercard[data-wide]";
/** Backdrops that catch every click while their overlay is open (outside clicks close it rather than reach a page). */
export const OVERLAY_MODAL_SELECTOR = ".mini-menu-backdrop, .mini-scrim, .mini-sheet-scrim, .sb-scrim, .isl-scrim, .pal-scrim, .bb-shield";
const MAX_BOXES = 64;

export interface OverlayBox { x: number; y: number; w: number; h: number; r: number }
export interface OverlayRegion { rects: OverlayBox[]; modal: boolean; keyboard: boolean }

const round = (v: number) => Math.round(v * 100) / 100;

/** Where the open overlays are (CSS px), whether a backdrop catches every click, and whether an overlay holds the
 *  keyboard (a backdrop, or the focus inside a box). Empty boxes (closed, `display: none`) are left out. */
export function measureOverlays(root: ParentNode, active: Element | null, schedule?: () => void): OverlayRegion {
  const rects: OverlayBox[] = [];
  let focused = false;
  for (const el of root.querySelectorAll<HTMLElement>(OVERLAY_BOX_SELECTOR)) {
    const parent = el.parentElement;
    if (parent?.classList.contains("sb-overlay-host") && !parent.classList.contains("open")) continue;
    const drawn = el.getBoundingClientRect();
    if (!(drawn.width > 0 && drawn.height > 0)) continue;
    // A transform moves the native hit region without a DOM mutation. Only track finite surface animations.
    if (schedule && el.getAnimations?.().some(a => a.playState === "running" && a.effect?.getTiming().iterations !== Infinity)) schedule();
    if (rects.length < MAX_BOXES) {
      // Drawn and resting place as one box (`restingBox`): an entrance animation never leaves an edge under a page.
      const b = restingBox(el, drawn);
      const r = Number.parseFloat(getComputedStyle(el).borderTopLeftRadius);
      rects.push({ x: round(b.left), y: round(b.top), w: round(b.right - b.left), h: round(b.bottom - b.top), r: Number.isFinite(r) && r > 0 ? round(r) : 0 });
    }
    if (active && el.contains(active)) focused = true;
  }
  const modal = [...root.querySelectorAll<HTMLElement>(OVERLAY_MODAL_SELECTOR)].some((el) => {
    if (el.classList.contains("sb-scrim-clear") && !el.classList.contains("open")) return false;
    const b = el.getBoundingClientRect();
    return b.width > 0 && b.height > 0;
  });
  return { rects, modal, keyboard: modal || focused };
}

// ---------------------------------------------------------------- the link to the desktop (testable)

export const HEARTBEAT_MS = 1000;
export const RELEASE_DELAY_MS = 90;

export interface LinkDeps {
  post(msg: Record<string, unknown>): void;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(t: unknown): void;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(t: unknown): void;
  /** Where the overlays are now, for a hold that can be lifted. */
  region?(): OverlayRegion | null;
}

/** Turns "is anything held" (and "can it be lifted") into the IPC conversation: on (+ heartbeat), a short-delayed
 *  off. A change of `lift` while held is sent at once rather than at the next beat. */
export function createLink(d: LinkDeps) {
  let on = false;
  let lifting = false;
  let backdrop = false;
  let beat: unknown = null;
  let pendingOff: unknown = null;
  const hold = (where?: OverlayRegion | null) => d.post({ type: "occlude", on: true, ...(lifting && { lift: true }), ...(lifting && backdrop && { backdrop: true }), ...(lifting && where) });
  return {
    get on() { return on; },
    set(held: boolean, lift = false, catchesOutside = false) {
      if (held) {
        if (pendingOff !== null) { d.clearTimeout(pendingOff); pendingOff = null; }
        if (on && lift === lifting && catchesOutside === backdrop) return;
        backdrop = catchesOutside;
        const first = !on;
        on = true;
        lifting = lift;
        hold(lift ? d.region?.() : null);
        if (first) beat = d.setInterval(() => hold(), HEARTBEAT_MS);
        return;
      }
      if (!on || pendingOff !== null) return;
      pendingOff = d.setTimeout(() => {
        pendingOff = null;
        on = false;
        if (beat !== null) { d.clearInterval(beat); beat = null; }
        d.post({ type: "occlude", on: false });
      }, RELEASE_DELAY_MS);
    },
  };
}

// ---------------------------------------------------------------- desktop wiring

type Ipc = { postMessage(s: string): void };
const w = (typeof window !== "undefined" ? window : undefined) as (Window & { __MINI__?: { desktop?: boolean }; ipc?: Ipc; __MINI_SHELL__?: Record<string, unknown> }) | undefined;

/** True inside the Mini desktop window (native pages exist only there). */
export const isDesktop = () => !!w?.__MINI__?.desktop && !!w?.ipc;

/** True where a small box that stays up may hold occlusion: the macOS desktop, which lifts the shell over live pages,
 *  until it has answered a lift with pictures. Elsewhere such a hold would turn the pages into pictures for as long.
 *  Reads `liftRefused`, so a component that calls it while rendering follows it. */
export const liftsAtRest = (): boolean => !liftRefused.value && isDesktop() && (w?.__MINI__ as { platform?: string } | undefined)?.platform === "macos";

/** True where a menu or a dialog (a hold with a click shield) is drawn over live pages, a menu of an app's own included. */
export const liftsUnderShield = (): boolean => !shieldRefused.value && isDesktop() && (w?.__MINI__ as { platform?: string } | undefined)?.platform === "macos";

/**
 * Whether an overlay that has just asked for room may be drawn now, before the desktop says it is lifted. A menu that waits for that
 * word opens late, and the desktop then shows its two halves one after the other: what lies over the page as soon as there is room,
 * and what lies over the sidebar when the word has come back. Drawn at once it is whole when the page makes room for it.
 */
const drawnFirst = (): boolean => !unliftableHeld.peek() && snapshots.peek() === null &&
  (nativePageRects().length === 0 || (backdropHeld.peek() && !shieldRefused.peek() && (liftSeen.peek() || liftsUnderShield())));

/** Post a message to the desktop (no-op elsewhere). */
export function postDesktop(msg: Record<string, unknown>): void {
  if (!isDesktop()) return;
  try { w!.ipc!.postMessage(JSON.stringify(msg)); } catch { /* the window is closing */ }
}

// Pictures stay mounted until the native clear arrives. Retire their callbacks as soon as we send off.
let pendingSwap: number | null = null;

/** After the pictures are decoded and two frames have been painted, tell the desktop it may hide the views. */
async function acknowledge({ seq, pages, waitForHide }: OcclusionMsg) {
  if (pendingSwap !== seq) return;
  const imgs = pages.map((p) => document.querySelector<HTMLImageElement>(`img[data-occlusion="${CSS.escape(p.id)}"]`));
  await Promise.all(imgs.map((i) => (i?.decode ? i.decode().catch(() => {}) : Promise.resolve())));
  await new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())));
  if (pendingSwap !== seq) return;
  postDesktop({ type: "occlusionPainted", seq });
  if (!waitForHide) occlusionHidden(seq); // Older desktops have no hide confirmation.
}

/** A late hide from a previous generation must never expose a newly opened overlay. */
function occlusionHidden(seq: number) {
  if (pendingSwap !== seq) return;
  pendingSwap = null;
  readiness.paint();
}

/** Called by the desktop with snapshots (or `done`). Exposed as `window.__MINI_SHELL__.occlusion`. */
export function receiveOcclusion(raw: unknown): boolean {
  const m = parseOcclusionMsg(raw);
  if (!m) return false;
  const current = snapshots.peek()?.seq ?? lifted.peek();
  if (current !== null && m.seq < current) return true;
  pendingSwap = null;
  if (m.done) {
    snapshots.value = null;
    lifted.value = null;
    // A lift can end because a second overlay needs snapshots. Its replacement still has to hide pages.
    if (!desktopHeld.peek()) readiness.release();
    return true;
  }
  if (m.lifted) {
    // The pages stay live under the shell: nothing to paint first, the overlays may show now.
    snapshots.value = null;
    lifted.value = m.seq;
    liftSeen.value = true;
    if (!unliftableHeld.peek()) readiness.paint();
    return true;
  }
  lifted.value = null;
  tintLifted(false);
  if (liftWatch.shielded) shieldRefused.value = true;
  if (liftWatch.pictures()) liftRefused.value = true;
  pendingSwap = m.seq;
  snapshots.value = { seq: m.seq, pages: m.pages };
  if (m.pages.length === 0) {
    // No images to decode. Even failed captures must finish hiding the live pages.
    if (m.waitForHide !== false) postDesktop({ type: "occlusionPainted", seq: m.seq });
    if (!m.waitForHide) occlusionHidden(m.seq);
  } else {
    requestAnimationFrame(() => { void acknowledge(m); });
  }
  return true;
}

/** Marks the root while overlays are drawn over live pages, so their materials get a stronger tint (frame/native.css). */
const tintLifted = (on: boolean): void => { document.documentElement.toggleAttribute("data-overlays-lifted", on); };

/** A page moved while hidden. Exposed as `window.__MINI_SHELL__.occlusionMove`. */
export function moveSnapshot(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as Record<string, unknown>;
  const cur = snapshots.value;
  const [x, y, ww, h] = [num(r.x), num(r.y), num(r.w), num(r.h)];
  if (!cur || r.seq !== cur.seq || typeof r.id !== "string" || x === null || y === null || ww === null || h === null) return false;
  snapshots.value = { seq: cur.seq, pages: cur.pages.map((p) => (p.id === r.id ? { ...p, x, y, w: ww, h } : p)) };
  return true;
}

/** While lifted: report the overlay boxes whenever the DOM, the window size or an animation may have moved them, at
 *  most once a frame and only when they changed. Marks the root so materials over live pages get a stronger tint. */
/** Set while `installRegionReports` is running: asks for a report on the next frame (an app's frame moved). */
let requestRegionReport: (() => void) | null = null;

/**
 * The shell's own boxes plus the boxes of every app hold that has some, placed on the shell's screen (an app's are its own,
 * clipped to its frame). The shell's come first, so a crowded window never drops one of its menus for an app's boxes.
 * An open app overlay that is modal also takes every click and the keyboard, like a backdrop.
 */
function withAppBoxes(region: OverlayRegion): OverlayRegion {
  const apps = appRegions.peek();
  if (apps.size === 0) return region;
  const rects = [...region.rects];
  let modal = region.modal, keyboard = region.keyboard;
  for (const { overlay, frame } of apps.values()) {
    const box = frame();
    if (!box) continue;
    for (const r of placeAppRects(overlay.rects, box)) if (rects.length < MAX_BOXES) rects.push(r);
    if (overlay.modal) { modal = true; keyboard = true; }
  }
  return { rects, modal, keyboard };
}

function installRegionReports(): void {
  let observer: MutationObserver | null = null;
  let cancel: (() => void) | null = null;
  let last = "";
  let seq: number | null = null;
  const report = () => {
    cancel?.();
    cancel = null;
    if (seq === null) return;
    const region = withAppBoxes(measureOverlays(document, document.activeElement, schedule));
    const key = JSON.stringify(region);
    if (key === last) return;
    last = key;
    postDesktop({ type: "overlayRects", seq, ...region });
  };
  // The next frame, or a timer when frames run late (this webview is under native pages until it is lifted).
  const schedule = () => { if (!cancel && seq !== null) cancel = nextOverlayFrame(report); };
  requestRegionReport = schedule;
  const events = ["resize", "transitionend", "animationend", "focusin", "focusout"] as const;
  // An app's boxes came, moved or went: say so now (while lifted). The app measured them already; a frame's wait here
  // would leave that much of its menu under the page.
  effect(() => { void appRegions.value; report(); });
  effect(() => {
    const next = lifted.value;
    if (next === seq) return;
    cancel?.();
    cancel = null;
    seq = next;
    last = "";
    if (next === null) {
      observer?.disconnect();
      observer = null;
      for (const e of events) window.removeEventListener(e, schedule, true);
      tintLifted(false);
      return;
    }
    tintLifted(true);
    if (!observer) {
      observer = new MutationObserver(schedule);
      observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style", "data-ready", "hidden"] });
      for (const e of events) window.addEventListener(e, schedule, true);
    }
    // A background WKWebView can suspend animation frames. Install the initial mask
    // immediately, then coalesce movement and animation updates on the next frame.
    report();
  });
}

let installed = false;

/** Wire occlusion to the desktop and the kit overlays. Idempotent; call once at startup. */
export function installOcclusion(): void {
  if (installed || !w) return;
  installed = true;
  // Every kit Popover, Dialog and Sheet holds occlusion while open (also when not on the desktop: harmless).
  setOverlayHold(occlude);
  // ...and waits, invisible, until the pictures are up (a menu must never be seen behind a native page). A promise only on the desktop.
  setOverlayAtOnce(() => isDesktop() && nativePageRects().length > 0 && drawnFirst());
  setOverlayReady(() => (isDesktop() && !drawnFirst() ? whenOcclusionReady() : null));
  const hook = () => { w.__MINI_SHELL__ = Object.assign(w.__MINI_SHELL__ ?? {}, { occlusion: receiveOcclusion, occlusionMove: moveSnapshot, occlusionHidden }); };
  hook();
  // main.tsx replaces `__MINI_SHELL__` after the imports ran: add ours again once it did.
  queueMicrotask(hook);
  setTimeout(hook, 0);
  if (!isDesktop()) return;
  const link = createLink({
    post: (msg) => {
      postDesktop(msg);
      liftWatch.posted(msg);
      if (msg.type === "occlude") {
        desktopHeld.value = msg.on === true;
        if (!desktopHeld.peek()) {
          pendingSwap = null;
          readiness.release();
        }
      }
    },
    setTimeout: (f, ms) => setTimeout(f, ms),
    clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
    setInterval: (f, ms) => setInterval(f, ms),
    clearInterval: (t) => clearInterval(t as ReturnType<typeof setInterval>),
    region: () => withAppBoxes(measureOverlays(document, document.activeElement)),
  });
  // A first hold whose overlay is drawn at once is told as soon as a frame has drawn it, so the page makes room for a menu that is there.
  let cancelFirst: (() => void) | null = null;
  effect(() => {
    const [held, lift, shield] = [occluded.value, liftable.value, backdropHeld.value];
    cancelFirst?.();
    cancelFirst = null;
    // An app drew and measured its own menu before it asked.
    if (!held || !lift || link.on || appRegions.peek().size > 0 || !drawnFirst()) {
      link.set(held, lift, shield);
      if (!link.on) tintLifted(false);
      return;
    }
    if (nativePageRects().length > 0) tintLifted(true);
    cancelFirst = afterOverlayFrame(() => { cancelFirst = null; link.set(true, lift, shield); });
  });
  installRegionReports();
  // The desktop learns the shell's viewport (CSS px) to check that CSS y = 0 is the window's top.
  let raf = 0;
  const viewport = () => { raf = 0; postDesktop({ type: "viewport", w: window.innerWidth, h: window.innerHeight }); };
  window.addEventListener("resize", () => { if (!raf) raf = requestAnimationFrame(viewport); });
  viewport();
}
