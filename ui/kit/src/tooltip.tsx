// The kit tooltip for icon-only controls (design 7.6): the label and, where there is one, the shortcut as keycaps, opened
// after a short hover rest or at once on keyboard focus, closed by anything that moves on. Drawn in the overlay root with
// the menu's `Portal` and kept inside the window the way `Popover` keeps a menu.
//
// It never moves native pages out of the way: pointing at a button must not swap a live page for a picture. Where the
// desktop draws a native page under the place the tooltip would take, the page's owner lists that area with
// `setTooltipObstacles`. Try beside the control in the same toolbar before handing over to the OS `title`.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Portal } from "./components";
import { formatShortcut, shortcutTitle } from "./platform";

/** `"native"` (the default) leaves every control with its OS `title`; `"kit"` draws this tooltip instead. The shell
 *  chooses `"kit"` once at start-up; apps are separate bundles and keep `"native"`. */
export type TooltipMode = "kit" | "native";
let mode: TooltipMode = "native";
export function setTooltipMode(next: TooltipMode): void { mode = next; }
export function getTooltipMode(): TooltipMode { return mode; }

/** The areas a tooltip must not cover (native pages drawn above the page). Asked at most twice per hover: when the pointer arrives
 *  and when the tooltip is about to show; `null` (the default) means there are none. */
let obstacles: (() => DOMRect[]) | null = null;
export function setTooltipObstacles(get: (() => DOMRect[]) | null): void { obstacles = get; }
export const getTooltipObstacles = (): (() => DOMRect[]) | null => obstacles;

/** The OS tooltip of an icon-only control whose tip is only its name: there while a pointer is over the control, gone after. A `title`
 *  that stays is read out as the control's description, so a screen reader says the name twice. Spread it in place of `title={name}`. */
export const nameTip = (name: string) => ({
  onPointerMove: (e: PointerEvent) => { const el = e.currentTarget as HTMLElement; if (el.title !== name) el.title = name; },
  onPointerLeave: (e: PointerEvent) => { (e.currentTarget as HTMLElement).removeAttribute("title"); },
});

/** How long the pointer rests on a control before its tooltip opens. */
export const TOOLTIP_REST_MS = 500;
/** After a tooltip closes, the next one opens at once for this long (moving along a row of buttons). */
export const TOOLTIP_SKIP_MS = 300;

const GAP = 6;
const EDGE = 8;

/** One tooltip at a time, module-wide, and when the last one closed. `pending` is the one control whose rest timer is
 *  running or whose hidden bubble is waiting: starting or showing any tooltip cancels it. */
interface Slot { close(): void }
let current: Slot | null = null;
let pending: Slot | null = null;
let closedAt = Number.NEGATIVE_INFINITY;
let seq = 0;

/** "hidden": mounted but not shown yet (a native page is listed, so the placement is tested on arrival). "title": handed over to the OS `title`. */
type Phase = "closed" | "hidden" | "measuring" | "open" | "title";
const focusVisible = (el: Element): boolean => { try { return el.matches(":focus-visible"); } catch { return false; } };
const NO_RECTS: DOMRect[] = [];

export interface TooltipAnchor {
  /** The control's element, kept so a `title` that Preact cleared to "" can be dropped. A control that has a ref of its own calls this from it. */
  ref(el: HTMLElement | null): void;
  onPointerEnter(e: PointerEvent): void;
  onPointerLeave(): void;
  onPointerDown(): void;
  onFocus(e: FocusEvent): void;
  onBlur(): void;
  "aria-describedby"?: string;
  title?: string;
}

/**
 * Spread `anchor` on the control and render `tip` beside it. In `"native"` mode, and while the control is disabled, the
 * anchor carries the plain `title` and nothing else happens, so two tooltips never show.
 */
export function useTooltip(opts: { label: string; shortcut?: string; disabled?: boolean }): { anchor: TooltipAnchor; tip: ComponentChildren } {
  const { label, shortcut, disabled } = opts;
  const text = shortcut ? shortcutTitle(label, shortcut) : label;
  const [phase, setPhase] = useState<Phase>("closed");
  const [id] = useState(() => `mini-tip-${++seq}`);
  const s = useRef({ el: null as HTMLElement | null, timer: 0, hushed: false, phase: "closed" as Phase, slot: null as Slot | null, onKey: null as (() => void) | null, rects: NO_RECTS, ref: null as ((el: HTMLElement | null) => void) | null });
  const r = s.current;

  const hide = () => {
    window.clearTimeout(r.timer);
    r.timer = 0;
    if (pending === r.slot) pending = null;
    if (r.onKey) window.removeEventListener("keydown", r.onKey, true);
    const was = r.phase;
    if (was === "closed") return;
    r.phase = "closed";
    if (r.slot && current === r.slot) { current = null; if (was === "open") closedAt = Date.now(); }
    setPhase("closed");
  };
  // Any key closes it, and it stays closed until the pointer leaves and returns or focus moves. One listener, never stopped:
  // Escape and every other key go on to whatever is behind. Armed when a hover or focus starts, off when it ends.
  // The slot and the listener are made once; `hide` closes over this render's setters, which are stable, so the first one stays right.
  if (!r.slot) {
    r.slot = { close: () => hide() };
    r.onKey = () => { r.hushed = true; hide(); };
    r.ref = (el) => { r.el = el; };
  }

  const toTitle = () => {
    window.clearTimeout(r.timer);
    r.timer = 0;
    if (pending === r.slot) pending = null;
    if (r.slot && current === r.slot) current = null;
    r.phase = "title";
    setPhase("title");
  };
  const show = (el: HTMLElement, rects?: DOMRect[]) => {
    if (pending === r.slot) pending = null;
    if (mode !== "kit" || disabled || el.getAttribute("aria-expanded") === "true") return;
    if (r.phase !== "closed" && r.phase !== "hidden") return;
    if (current && current !== r.slot) current.close();
    current = r.slot;
    r.el = el;
    r.rects = rects ?? obstacles?.() ?? NO_RECTS;
    r.phase = "measuring";
    setPhase("measuring");
  };
  const request = (el: HTMLElement, now: boolean) => {
    if (mode !== "kit" || disabled || r.hushed || el.getAttribute("aria-expanded") === "true") return;
    window.clearTimeout(r.timer);
    if (pending && pending !== r.slot) pending.close();
    if (r.onKey) window.addEventListener("keydown", r.onKey, true);
    // Where a native page is listed, the placement is tested now, as the pointer arrives, so a `title` is there before the pointer rests.
    const rects = obstacles?.() ?? NO_RECTS;
    if (now || Date.now() - closedAt <= TOOLTIP_SKIP_MS) { show(el, rects); return; }
    pending = r.slot;
    r.timer = window.setTimeout(() => show(el), TOOLTIP_REST_MS);
    if (rects.length > 0 && r.phase === "closed") {
      r.el = el;
      r.rects = rects;
      r.phase = "hidden";
      setPhase("hidden");
    }
  };
  const placed = (blocked: boolean) => {
    if (r.phase === "closed" || r.phase === "title") return;
    if (blocked) toTitle();
    else if (r.phase === "measuring") { r.phase = "open"; setPhase("open"); }
  };

  // Scroll and resize close it (Escape and the other keys are the listener above).
  useEffect(() => {
    if (phase === "closed") return;
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    window.addEventListener("blur", hide);
    return () => { window.removeEventListener("scroll", hide, true); window.removeEventListener("resize", hide); window.removeEventListener("blur", hide); };
  }, [phase]);
  useEffect(() => { if (disabled) hide(); }, [disabled]);
  // Preact clears a removed `title` by writing "", which leaves an empty attribute behind; drop it so the control has none. Also when
  // the control goes from disabled (which carries the title) to enabled with the phase still closed: the element is the one the ref gave.
  useLayoutEffect(() => { if (phase !== "title" && r.el?.getAttribute("title") === "" && !(mode === "native" || disabled)) r.el.removeAttribute("title"); }, [phase, disabled]);
  useEffect(() => () => {
    window.clearTimeout(r.timer);
    if (r.onKey) window.removeEventListener("keydown", r.onKey, true);
    if (pending === r.slot) pending = null;
    if (r.slot && current === r.slot) { current = null; if (r.phase === "open") closedAt = Date.now(); }
    r.phase = "closed";
  }, []);

  const anchor: TooltipAnchor = {
    ref: r.ref ?? (() => {}),
    onPointerEnter: (e) => { if (e.pointerType === "mouse" || e.pointerType === "pen") request(e.currentTarget as HTMLElement, false); },
    onPointerLeave: () => { r.hushed = false; hide(); },
    // A press hides it and keeps it hidden until the pointer leaves or focus moves on.
    onPointerDown: () => { r.hushed = true; hide(); },
    onFocus: (e) => { const el = e.currentTarget as HTMLElement; if (focusVisible(el)) request(el, true); },
    onBlur: () => { r.hushed = false; hide(); },
  };
  if (phase === "open") anchor["aria-describedby"] = id;
  if (mode === "native" || disabled || phase === "title") anchor.title = text;

  const tip = (phase === "hidden" || phase === "measuring" || phase === "open") && r.el
    ? <Portal><Bubble anchor={r.el} id={id} label={label} shortcut={shortcut} rects={r.rects} visible={phase !== "hidden"} placed={placed} /></Portal>
    : null;
  return { anchor, tip };
}

// Until it is shown the bubble is `hidden` the way the kit hides a menu that has not been placed (`data-ready="0"`, see
// `.mini-menu[data-ready="0"]`: invisible, no pointer events), and also `visibility: hidden` and `aria-hidden`, with no role, so it is
// not in the accessibility tree and nothing counts it as a tooltip. `getBoundingClientRect` still measures it.
function Bubble({ anchor, id, label, shortcut, rects, visible, placed }: { anchor: HTMLElement; id: string; label: string; shortcut?: string; rects: DOMRect[]; visible: boolean; placed(blocked: boolean): void }) {
  const ref = useRef<HTMLDivElement>(null);
  // Before paint: measure, place (centred under the anchor, above it when it would leave the window, 8 px in from the edges: the
  // same clamp as `Popover`), test the placed box against the listed native pages, then hand over to the title or (when it is
  // meant to be visible) fade in.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const a = anchor.getBoundingClientRect();
    const m = el.getBoundingClientRect();
    const w = m.width, h = m.height;
    const right = window.innerWidth - w - EDGE;
    const bottom = window.innerHeight - h - EDGE;
    let left = Math.max(EDGE, Math.min(a.left + (a.width - w) / 2, right));
    let top = a.bottom + GAP;
    if (top > bottom) top = Math.max(EDGE, a.top - GAP - h);
    const overlaps = (x: number, y: number) => rects.some(o => x < o.right && x + w > o.left && y < o.bottom && y + h > o.top);
    // On a menu's row the tip goes beside the menu, level with the row: below the row it lay over the next one, which is where the
    // pointer goes next. With no room on either side it falls back to the usual place.
    const menu = anchor.closest(".mini-menu")?.getBoundingClientRect();
    if (menu) {
      const y = Math.max(EDGE, Math.min(a.top + (a.height - h) / 2, bottom));
      const beside = [menu.right + GAP, menu.left - GAP - w].find(x => x >= EDGE && x <= right && !overlaps(x, y));
      if (beside !== undefined) { left = beside; top = y; }
    }
    if (overlaps(left, top)) {
      // A top bar often has room horizontally, but the native page begins immediately below it.
      top = Math.max(EDGE, Math.min(a.top + (a.height - h) / 2, bottom));
      const side = [a.right + GAP, a.left - GAP - w].find(x => x >= EDGE && x <= right && !overlaps(x, top));
      if (side === undefined) { placed(true); return; }
      left = side;
    }
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    if (visible) {
      el.getBoundingClientRect(); // settle the starting opacity so the change below is a transition
      el.setAttribute("data-shown", "1");
    }
    placed(false);
  }, [rects, visible, label, shortcut]);
  return (
    <div ref={ref} id={id} role={visible ? "tooltip" : undefined} aria-hidden={visible ? undefined : "true"} data-ready={visible ? undefined : "0"} class="mini-tooltip">
      <span>{label}</span>
      {shortcut && <kbd class="kbd">{formatShortcut(shortcut)}</kbd>}
    </div>
  );
}
