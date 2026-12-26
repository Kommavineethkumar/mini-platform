// How a pane comes to rest (docs/design/design-system/motion.md, "Settling"). A pane that opens, a pane that takes the
// whole window or gives it back, a pane a rearrangement moved and a pane dropped from a drag all end the same way: the
// last part of the way is travelled slowly, around the pane's own centre, so it reads as sitting down where it belongs.
//
// The motion is an inline transform with a transition, not a CSS animation or WAAPI: the frame layer follows a pane
// whose `style.transform` is set through the pane's own matrix (layer/FrameLayer.tsx `lift`), so the app frame over the
// pane moves and fades with it as a compositor update and is never resized on the way. A native page cannot be
// transformed or faded, only moved: a pane that holds one flies by translation alone (the page follows its place,
// as it follows the sidebar's glide), and where a flight has no travel (a pane opening, fill window) it stays still.
//
// Full motion only: reduced and off leave the pane where the layout put it. Nothing waits on a flight: the layout is
// already final, the pane takes input from the first frame, and an interrupted flight (another one, the window hidden,
// a timer) clears every inline style it set.
import { motionLevel } from "@mini/kit";
import { followFrameLayer } from "./layer/placeNow";

/** Where a flight starts, relative to the pane at rest. */
export interface PaneFrom { dx?: number; dy?: number; rotate?: number; scale?: number; opacity?: number; /** Above its neighbours on the way (a dropped pane). */ raise?: boolean; /** The short page-turn timing (`--dur-slow`, `--ease`) of a swipe step instead of the slow settle. */ quick?: boolean }
export interface PaneBox { x: number; y: number; w: number; h: number }

const FALLBACK_MS = 320;
const TRANSITION = "transform var(--dur-settle, 320ms) var(--ease-settle, cubic-bezier(.22,1,.36,1)), opacity var(--dur-settle, 320ms) var(--ease-settle, cubic-bezier(.22,1,.36,1))";
/** A step by swipe or arrow is a page turn, not a sit-down: shorter, on the kit's standard ease. */
const QUICK_FALLBACK_MS = 240;
const QUICK_TRANSITION = "transform var(--dur-slow, 240ms) var(--ease, cubic-bezier(.2,.8,.2,1)), opacity var(--dur-slow, 240ms) var(--ease, cubic-bezier(.2,.8,.2,1))";
/** At rest, but still a transform: the frame layer keeps following the pane's matrix until the flight is cleared. */
const REST = "translate(0px, 0px)";
/** How much of the way a pane moved by a rearrangement travels, and the most it travels (px): a hint of where it came from, not the trip. */
export const SHIFT_PART = 0.3;
export const SHIFT_MAX = 40;
/** The opacity a pane that was already on screen starts from (a new one starts from 0). */
export const RESEAT_OPACITY = 0.4;

const flights = new WeakMap<HTMLElement, () => void>();

// Nothing moves on a screen nobody touched: panes drawn while the window starts are simply there.
let touched = false;
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  const mark = () => { touched = true; window.removeEventListener("pointerdown", mark, true); window.removeEventListener("keydown", mark, true); };
  window.addEventListener("pointerdown", mark, true);
  window.addEventListener("keydown", mark, true);
}
/** For tests: as if the person had (not) used the window yet. */
export function setPaneMotionTouched(on: boolean): void { touched = on; }
/** Whether the person has used this window yet. */
export const paneMotionTouched = (): boolean => touched;

/** True when panes may move now: full motion, a window somebody has used, and one that is showing. */
export function paneMotionOn(): boolean {
  return touched && typeof document !== "undefined" && document.visibilityState !== "hidden" && motionLevel() === "full";
}

function tokenMs(el: HTMLElement, name = "--dur-settle", fallback = FALLBACK_MS): number {
  let raw = "";
  try { raw = getComputedStyle(el).getPropertyValue(name).trim(); } catch { raw = ""; }
  const m = /^([\d.]+)(ms|s)$/.exec(raw);
  if (!m) return fallback;
  const n = Number(m[1]) * (m[2] === "s" ? 1000 : 1);
  return Number.isFinite(n) ? n : fallback;
}
function tokenScale(el: HTMLElement): number {
  let raw = "";
  try { raw = getComputedStyle(el).getPropertyValue("--motion-settle").trim(); } catch { raw = ""; }
  const n = Number(raw);
  return raw && Number.isFinite(n) && n > 0 ? n : 0.97;
}
export const holdsNativePage = (el: HTMLElement) => el.querySelector(".fl-slot[data-native-page]") !== null;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** End the flight of `el` now, if it has one (styles cleared). */
export function landPane(el: HTMLElement): void { flights.get(el)?.(); }

/**
 * Fly `el` from `from` to where the layout has it. Returns false when nothing was played (motion reduced or off, the
 * window hidden, nothing to travel).
 */
export function settlePane(el: HTMLElement, from: PaneFrom): boolean {
  if (typeof document === "undefined" || !el.isConnected || document.visibilityState === "hidden" || motionLevel() !== "full") return false;
  const dx = from.dx ?? 0, dy = from.dy ?? 0, rotate = from.rotate ?? 0, scale = from.scale ?? 1, opacity = from.opacity ?? 1;
  const moves = Math.abs(dx) >= 1 || Math.abs(dy) >= 1 || rotate !== 0 || scale !== 1;
  if (!moves && opacity >= 1) return false;
  landPane(el);
  // A native page can follow a pane's place but not its turn, size or opacity.
  if (holdsNativePage(el)) return slidePane(el, dx, dy, from.raise, from.quick);
  return flyPane(el, dx, dy, rotate, scale, opacity, from.raise, from.quick);
}

/** A flight by translation alone, for a pane whose page can only be moved. */
function slidePane(el: HTMLElement, dx: number, dy: number, raise?: boolean, quick?: boolean): boolean {
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return false;
  return flyPane(el, dx, dy, 0, 1, 1, raise, quick);
}

function flyPane(el: HTMLElement, dx: number, dy: number, rotate: number, scale: number, opacity: number, raise?: boolean, quick?: boolean): boolean {
  const from = { raise };
  const st = el.style;
  st.transition = "none";
  st.transform = `translate(${round2(dx)}px, ${round2(dy)}px)${rotate ? ` rotate(${rotate}deg)` : ""}${scale !== 1 ? ` scale(${round2(scale * 1000) / 1000})` : ""}`;
  if (opacity < 1) st.opacity = String(opacity);
  if (from.raise) st.zIndex = "50";
  void el.offsetWidth; // the start is drawn before the transition is set
  st.transition = quick ? QUICK_TRANSITION : TRANSITION;
  st.transform = REST;
  st.opacity = "";
  let timer = 0;
  const onEnd = (e: Event) => { if (e.target === el && (e as TransitionEvent).propertyName === "transform") finish(); };
  const onHide = () => { if (document.visibilityState === "hidden") finish(); };
  const finish = () => {
    clearTimeout(timer);
    el.removeEventListener("transitionend", onEnd);
    el.removeEventListener("transitioncancel", onEnd);
    document.removeEventListener("visibilitychange", onHide);
    flights.delete(el);
    st.transition = "";
    st.transform = "";
    st.opacity = "";
    if (from.raise) st.zIndex = "";
    followFrameLayer(0);
  };
  flights.set(el, finish);
  el.addEventListener("transitionend", onEnd);
  el.addEventListener("transitioncancel", onEnd);
  document.addEventListener("visibilitychange", onHide);
  const ms = quick ? tokenMs(el, "--dur-slow", QUICK_FALLBACK_MS) : tokenMs(el);
  // (A page that is gone by then has no styles left to clear.)
  timer = window.setTimeout(() => { if (typeof document !== "undefined") finish(); }, ms + 150);
  // The frame over the pane follows it for the whole flight, not only for the layer's usual short follow.
  followFrameLayer(ms + 120);
  return true;
}

/** The opacity a pane (or empty column) starts from when it takes the place of what stood there: with nothing under it, a start from 0 is a blank stage for a frame or two. */
export const TAKE_OPACITY = 0.5;

/**
 * A pane that just opened grows into its place from just under full size, fading in: from nothing where it opened a new
 * column, from `TAKE_OPACITY` where it `took` the place of another pane (a switch, a close, another workspace). `asked`: the app that opened it asked
 * for a visible arrival (frame/glowOpen.ts), so it also moves when the person has only used an app's frame so far, which
 * this window never hears of.
 */
export function arrivePane(el: HTMLElement, asked = false, took = false): boolean {
  // The Agent side column glides in from the window's edge instead (sideGlide.ts).
  if (!(asked || paneMotionOn()) || holdsNativePage(el) || el.hasAttribute("data-side-col")) return false;
  return settlePane(el, { scale: tokenScale(el), opacity: took && !asked ? TAKE_OPACITY : 0 });
}

/** What a stage showed: how many columns it had and which views stood in them and in the dock. */
export interface StageShape { mode: number; dock: boolean; ids: readonly string[] }
/** Pure: a pane (or empty column) that mounts as the stage goes from `was` to `now` takes a place that was already there, unless the stage was cut up anew around a pane that stayed. */
export function takesPlace(was: StageShape, now: StageShape): boolean {
  return (was.mode === now.mode && was.dock === now.dock) || !was.ids.some((id) => now.ids.includes(id));
}

/** How far (px) a pane brought on screen by a swipe or an arrow step comes in from the side it was swiped from. */
export const SWIPE_SHIFT = 32;
/** The opacity it starts from: the new pane is already mostly there, so the switch never flashes the empty stage. */
export const SWIPE_OPACITY = 0.5;

/**
 * A pane that a step to the next ("next") or previous ("prev") pane or room just brought on screen: it eases in from the side
 * the content is coming from (the right for "next", as a page turned by fingers moving left; mirrored right to left), over
 * `--dur-slow` on `--ease`. A new step lands the flight of an earlier one first, so quick swipes never stack. Full motion only:
 * reduced and off switch at once.
 */
export function swipeInPane(el: HTMLElement, dir: "next" | "prev"): boolean {
  if (!paneMotionOn() || el.hasAttribute("data-slide-over")) return false;
  let rtl = false;
  try { rtl = getComputedStyle(el).direction === "rtl"; } catch { rtl = false; }
  const side = (dir === "next" ? 1 : -1) * (rtl ? -1 : 1);
  return settlePane(el, { dx: side * SWIPE_SHIFT, opacity: SWIPE_OPACITY, quick: true });
}

/** How far (px) a pane placed by a sidebar drop comes in from its neighbour's side. */
export const ATTACH_SHIFT = 14;
/** A pane a drop just placed: it comes in a short way from `side` (-1 the left, 1 the right) and settles. */
export function attachPane(el: HTMLElement, side: -1 | 1): boolean {
  if (!paneMotionOn()) return false;
  return settlePane(el, { dx: side * ATTACH_SHIFT, scale: tokenScale(el), opacity: 0.6 });
}

const shown = (el: HTMLElement) => el.offsetWidth > 0 && el.offsetHeight > 0;
const panesOf = (stage: HTMLElement) => [...stage.querySelectorAll<HTMLElement>(":scope > section.pane[data-pane]")];

/** The Agent side column is gliding in or out (sideGlide.ts): the panes beside it already move with its track. */
const sideGliding = (stage: HTMLElement) => !!stage.closest(".shell.side-gliding");

/** The panes on the stage took another size together (one fills the window, or the window was given back): each sits down again. */
export function reseatPanes(stage: HTMLElement): void {
  if (!paneMotionOn() || sideGliding(stage)) return;
  // The stage's width changes with the window's chrome, and its tracks would glide to their new widths under the
  // settling panes (resizing every frame on the way): they take their new widths at once, for the two frames in which
  // the stage's own resize arrives.
  const held = stage.style.transition;
  stage.style.transition = "none";
  const release = () => { if (stage.style.transition === "none") stage.style.transition = held; };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(release)); else release();
  for (const el of panesOf(stage)) {
    if (!shown(el) || holdsNativePage(el) || el.classList.contains("lifting") || el.hasAttribute("data-slide-over")) continue;
    settlePane(el, { scale: tokenScale(el), opacity: RESEAT_OPACITY });
  }
}

/** What stood above the panes came or went (the line of a restored session, a view docked under the top bar): they give it room, or
 *  take the room back, from `dy` px off, and never more than a short way. */
export function pushPanes(stage: HTMLElement | null, dy: number): void {
  if (!stage || !paneMotionOn() || Math.abs(dy) < 1) return;
  const from = Math.max(-SHIFT_MAX, Math.min(SHIFT_MAX, dy));
  for (const el of [...panesOf(stage), ...stage.querySelectorAll<HTMLElement>(":scope > .slot-empty")]) {
    if (shown(el) && !el.classList.contains("lifting") && !el.hasAttribute("data-slide-over")) settlePane(el, { dy: from });
  }
}

/** Where each pane on the stage is drawn now, by view id. Empty when panes would not move anyway. */
export function measurePanes(stage: HTMLElement | null): Map<string, PaneBox> {
  const out = new Map<string, PaneBox>();
  if (!stage || !paneMotionOn()) return out;
  for (const el of panesOf(stage)) {
    const id = el.dataset.pane;
    if (!id || !shown(el)) continue;
    landPane(el); // its place in the layout, not a place half-way through an earlier flight
    const r = el.getBoundingClientRect();
    out.set(id, { x: r.left, y: r.top, w: r.width, h: r.height });
  }
  return out;
}

/** Where a pane that went from `was` to `now` starts its flight: a part of the way back, centre to centre, a little off its new size. */
export function shiftFrom(was: PaneBox, now: PaneBox): PaneFrom | null {
  const cx = was.x + was.w / 2 - (now.x + now.w / 2), cy = was.y + was.h / 2 - (now.y + now.h / 2);
  const grew = now.w > 0 && now.h > 0 ? Math.min(was.w / now.w, was.h / now.h) : 1;
  if (Math.abs(cx) < 2 && Math.abs(cy) < 2 && Math.abs(was.w - now.w) < 2 && Math.abs(was.h - now.h) < 2) return null;
  const part = (d: number) => Math.max(-SHIFT_MAX, Math.min(SHIFT_MAX, d * SHIFT_PART));
  return { dx: part(cx), dy: part(cy), scale: Math.max(0.97, Math.min(1.02, grew)), opacity: 0.7 };
}

/**
 * The arrangement changed (a pane opened beside, closed, swapped, a preset): every pane that was already there and is
 * now somewhere else eases into its new place from the direction it came. `skip` is a pane with a flight of its own
 * (the one the person dropped).
 */
export function shiftPanes(stage: HTMLElement, before: ReadonlyMap<string, PaneBox>, skip?: string | null): void {
  if (!before.size || !paneMotionOn() || sideGliding(stage)) return;
  const moves: [HTMLElement, PaneFrom][] = [];
  for (const el of panesOf(stage)) {
    const id = el.dataset.pane;
    const was = id ? before.get(id) : undefined;
    if (!id || !was || id === skip || !shown(el) || el.classList.contains("lifting") || el.classList.contains("attaching") || el.classList.contains("absorbing") || el.hasAttribute("data-slide-over")) continue;
    const r = el.getBoundingClientRect();
    const from = shiftFrom(was, { x: r.left, y: r.top, w: r.width, h: r.height });
    if (from) moves.push([el, from]);
  }
  for (const [el, from] of moves) settlePane(el, from);
}
