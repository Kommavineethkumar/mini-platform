// The kit tooltip for icon-only controls (design 7.6): the label and, where there is one, the shortcut as keycaps, opened
// after a short hover rest or at once on keyboard focus, closed by anything that moves on. Drawn in the overlay root with
// the menu's `Portal` and kept inside the window the way `Popover` keeps a menu.
//
// It never moves native pages out of the way: pointing at a button must not swap a live page for a picture. Where the
// desktop draws a native page under the place the tooltip would take, the page's owner lists that area with
// `setTooltipObstacles`, and the tooltip hands over to the OS `title`, which the system draws above the page.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Portal } from "./components";
import { formatShortcut, shortcutTitle } from "./platform";

/** `"native"` (the default) leaves every control with its OS `title`; `"kit"` draws this tooltip instead. The shell
 *  chooses `"kit"` once at start-up; apps are separate bundles and keep `"native"`. */
export type TooltipMode = "kit" | "native";
let mode: TooltipMode = "native";
export function setTooltipMode(next: TooltipMode): void { mode = next; }

/** The areas a tooltip must not cover (native pages drawn above the page). Asked once per tooltip, when it is about to
 *  open; `null` (the default) means there are none. */
let obstacles: (() => DOMRect[]) | null = null;
export function setTooltipObstacles(get: (() => DOMRect[]) | null): void { obstacles = get; }

/** How long the pointer rests on a control before its tooltip opens. */
export const TOOLTIP_REST_MS = 500;
/** After a tooltip closes, the next one opens at once for this long (moving along a row of buttons). */
export const TOOLTIP_SKIP_MS = 300;

const GAP = 6;
const EDGE = 8;

/** One tooltip at a time, module-wide, and when the last one closed. */
interface Slot { close(): void }
let current: Slot | null = null;
let closedAt = Number.NEGATIVE_INFINITY;
let seq = 0;

type Phase = "closed" | "measuring" | "open" | "title";
const focusVisible = (el: Element): boolean => { try { return el.matches(":focus-visible"); } catch { return false; } };

export interface TooltipAnchor {
  onPointerEnter(e: PointerEvent): void;
  onPointerLeave(): void;
  onPointerDown(): void;
  onFocus(e: FocusEvent): void;
  onBlur(): void;
  onKeyDown(e: KeyboardEvent): void;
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
  const s = useRef({ el: null as HTMLElement | null, timer: 0, hushed: false, phase: "closed" as Phase, slot: null as Slot | null });
  const r = s.current;

  const hide = () => {
    window.clearTimeout(r.timer);
    r.timer = 0;
    const was = r.phase;
    if (was === "closed") return;
    r.phase = "closed";
    if (r.slot && current === r.slot) { current = null; if (was === "open") closedAt = Date.now(); }
    setPhase("closed");
  };
  if (!r.slot) r.slot = { close: hide };
  // The slot is made once, but `hide` closes over this render's setters, which are stable, so the first one stays right.

  const show = (el: HTMLElement) => {
    if (mode !== "kit" || disabled || el.getAttribute("aria-expanded") === "true") return;
    if (r.phase !== "closed") return;
    current?.close();
    current = r.slot;
    r.el = el;
    r.phase = "measuring";
    setPhase("measuring");
  };
  const request = (el: HTMLElement, now: boolean) => {
    if (mode !== "kit" || disabled || r.hushed) return;
    window.clearTimeout(r.timer);
    if (now || Date.now() - closedAt <= TOOLTIP_SKIP_MS) show(el);
    else r.timer = window.setTimeout(() => show(el), TOOLTIP_REST_MS);
  };
  const placed = (ok: boolean) => {
    if (r.phase !== "measuring") return;
    r.phase = ok ? "open" : "title";
    if (!ok && r.slot && current === r.slot) current = null;
    setPhase(r.phase);
  };

  // Everything that moves on closes it; Escape is only watched, never stopped, so it goes on to a menu or dialog behind.
  useEffect(() => {
    if (phase === "closed") return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") hide(); };
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("scroll", hide, true); window.removeEventListener("resize", hide); window.removeEventListener("keydown", onKey, true); };
  }, [phase]);
  useEffect(() => { if (disabled) hide(); }, [disabled]);
  // Preact clears a removed `title` by writing "", which leaves an empty attribute behind; drop it so the control has none.
  useLayoutEffect(() => { if (phase !== "title" && r.el?.getAttribute("title") === "" && !(mode === "native" || disabled)) r.el.removeAttribute("title"); }, [phase]);
  useEffect(() => () => {
    window.clearTimeout(r.timer);
    if (r.slot && current === r.slot) { current = null; if (r.phase === "open") closedAt = Date.now(); }
    r.phase = "closed";
  }, []);

  const anchor: TooltipAnchor = {
    onPointerEnter: (e) => { if (e.pointerType === "mouse" || e.pointerType === "pen") request(e.currentTarget as HTMLElement, false); },
    onPointerLeave: () => { r.hushed = false; hide(); },
    // A press (or the key that presses) hides it and keeps it hidden until the pointer leaves or focus moves on.
    onPointerDown: () => { r.hushed = true; hide(); },
    onFocus: (e) => { const el = e.currentTarget as HTMLElement; if (focusVisible(el)) request(el, true); },
    onBlur: () => { r.hushed = false; hide(); },
    onKeyDown: (e) => {
      if (e.key === "Escape") hide();
      else if (e.key === "Enter" || e.key === " ") { r.hushed = true; hide(); }
    },
  };
  if (phase === "open") anchor["aria-describedby"] = id;
  if (mode === "native" || disabled || phase === "title") anchor.title = text;

  const tip = (phase === "measuring" || phase === "open") && r.el
    ? <Portal><Bubble anchor={r.el} id={id} label={label} shortcut={shortcut} placed={placed} /></Portal>
    : null;
  return { anchor, tip };
}

function Bubble({ anchor, id, label, shortcut, placed }: { anchor: HTMLElement; id: string; label: string; shortcut?: string; placed(ok: boolean): void }) {
  const ref = useRef<HTMLDivElement>(null);
  // Before the first paint: measure, place (centred under the anchor, above it when it would leave the window, 8 px in from
  // the edges: the same clamp as `Popover`), ask for the obstacles once, then fade in or hand over to the title.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const a = anchor.getBoundingClientRect();
    const m = el.getBoundingClientRect();
    const w = m.width, h = m.height;
    const left = Math.max(EDGE, Math.min(a.left + a.width / 2 - w / 2, window.innerWidth - w - EDGE));
    let top = a.bottom + GAP;
    if (top + h > window.innerHeight - EDGE) top = Math.max(EDGE, a.top - GAP - h);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    const blocked = (obstacles?.() ?? []).some((o) => left < o.right && left + w > o.left && top < o.bottom && top + h > o.top);
    if (blocked) { placed(false); return; }
    el.getBoundingClientRect(); // settle the starting opacity so the change below is a transition
    el.setAttribute("data-shown", "1");
    placed(true);
  }, []);
  return (
    <div ref={ref} id={id} role="tooltip" class="mini-tooltip">
      <span>{label}</span>
      {shortcut && <kbd class="kbd">{formatShortcut(shortcut)}</kbd>}
    </div>
  );
}
