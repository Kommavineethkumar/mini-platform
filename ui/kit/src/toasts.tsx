// Stacked, actionable toasts. Up to `max` show as a stack (newest in front), the rest fold behind it; hovering or
// focusing the stack fans it out. Each toast can carry inline actions (Approve / Deny …), is dismissed with its
// close button, a sideways swipe or Esc while it has focus (unless it is not `dismissible`). Timers belong to the owner (it removes items), unless a
// toast carries a `duration`: then the stack dismisses it itself, and the opt-in timer props apply (start-command.md
// §7 item 3, Tide's first piece): `pauseOnHover`, `pauseWhenHidden`, `countdown` and `undoWindowMs`. Without them
// nothing changes. `onDismiss` is told whether the person closed a toast or its timer ran out (`DismissReason`), so an
// owner can keep the timed-out ones somewhere (the shell's tide line, start-command.md §7 item 10).
// A request that waits for an answer keeps the front, so the newest plain notice (an Undo, a warning) stands whole right above it
// instead of folding behind it. The request and its buttons stay exactly where they are, and pointing at that notice does not fan
// the stack out, so nothing moves under the pointer on its way to Undo.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "./components";
import { useExit } from "./exit";
import { focusFree, focusNear, focusPlace, type FocusPlace } from "./focusPlace";
import { useFootClear } from "./keepClear";
import { BusyButton } from "./pending";
import { ariaKeyShortcuts } from "./platform";
import { IN_FRONT, markBehind, stacksMarkThemselves } from "./toastsBehind";

export interface ToastAction {
  label: string; kind?: "" | "primary" | "danger" | "ghost"; run: () => unknown;
  /** True: drawn but not pressable yet. The owner clears it when the action may act (the shell's click-through guard on a
   *  request's Approve, TRUST-SPEC 5.10), so a press is never taken and then silently dropped. */
  disabled?: boolean;
}
export interface StackToast {
  id: string | number;
  text: ComponentChildren;
  sub?: ComponentChildren;
  icon?: string;
  kind?: "neutral" | "ok" | "agent" | "needs" | "warn" | "danger";
  actions?: ToastAction[];
  /** Pulse a "needs you" ring around the icon. */
  attention?: boolean;
  /** Milliseconds until the stack dismisses this toast by itself. Without it the owner removes it (no timer here). */
  duration?: number;
  /** False: the person cannot put it away from the stack (no close button, no swipe, Esc does nothing); only its own
   *  actions and its owner end it. The shell's approval requests under Tide, which are answered or snoozed, never
   *  swiped away (command.html#tide). Default true. */
  dismissible?: boolean;
  /** Lines drawn under the text, across the toast's full width, before its actions: the shell's approval requests under
   *  Tide show their card's four cells here in the Line form (TRUST-SPEC 5.11, command.html#tide). Not clamped with the
   *  text, so the text running long never hides it. */
  detail?: ComponentChildren;
  /** True: shown but not said. The card is not a live region of its own and opts out of the stack's (`aria-live="off"`, no
   *  `role="status"`), for a result the page that raised it already says in its own status line, so a screen reader hears it
   *  once. Its words and buttons are still read when the person reaches them. Default false: said as before. */
  quiet?: boolean;
}

/** Why a toast left: the person closed it (close button, Esc, a swipe), or its own timer ran out. */
export type DismissReason = "closed" | "timeout";

/** The undo window the shell asks for under Tide: a toast with an action stays up at least this long (8 s). */
export const UNDO_WINDOW_MS = 8000;

/** How long a timed toast stays up: its `duration`, raised to the undo window when it has an action. */
export function toastDuration(t: Pick<StackToast, "duration" | "actions">, undoWindowMs?: number): number | undefined {
  if (t.duration == null) return undefined;
  return t.actions?.length && undoWindowMs ? Math.max(t.duration, undoWindowMs) : t.duration;
}

/** The card `focusToast` goes to, newest first: the first with a button of its own to press, else the newest. A request that
 *  waits for an answer (`needs`) comes last, so one that arrives as the key is pressed never takes the place of an Undo. */
function goCard<T extends Pick<StackToast, "kind" | "actions">>(newestFirst: readonly T[]): T | undefined {
  return newestFirst.find((t) => t.kind !== "needs" && t.actions?.some((a) => !a.disabled)) ?? newestFirst[0];
}
/** Each stack on the page, and how to put the keyboard in it. */
const stacks = new Set<(back?: () => void) => boolean>();
/**
 * Puts the keyboard on the newest toast, for an app's own shortcut: on its first action, else its close button. On a request
 * that waits for an answer it goes to the card itself, so nothing is answered before a Tab to one of its buttons. The toast
 * waits meanwhile (`pauseOnHover`, or its owner's own timer) and the keyboard goes back to where it was once the toast is dealt
 * with: its action ran, it was put away, Escape. `back` does that instead of the stack, when the way back is not on this page.
 * False when there is no toast that can take it.
 */
export function focusToast(back?: () => void): boolean {
  for (const go of [...stacks].reverse()) if (go(back)) return true;
  return false;
}

const GAP = 8;
/** How far each folded card peeks out over the one in front of it (tokens.css). */
const PEEK = 10;

/** Where in the stack (newest first) the notice stands that a waiting request would otherwise hide, or -1. */
export function standsAbove(order: readonly Pick<StackToast, "kind">[]): number {
  return order[0]?.kind === "needs" ? order.findIndex((t) => t.kind !== "needs") : -1;
}

/** A pointer that lay still this long before it let go was not flicking. */
const REST_MS = 80;
/** Whether a sideways drag puts the message away: far enough, or a short quick flick that was still going the same way. `speed` is in px per ms. */
export const thrownAway = (dx: number, speed: number): boolean => Math.abs(dx) > 80 || (Math.abs(dx) > 16 && Math.abs(speed) > 0.4 && Math.sign(speed) === Math.sign(dx));

/** Menus, popovers and the command palette (`.mini-menu`, `.collab-pop`, `.palette`) are what a person is using right now; a toast stack that has grown up over
 * one of them, as it does on a narrow window over the last rows of a tall panel, steps aside until they close. */
const OPEN_SURFACES = ".mini-menu, .collab-pop, .palette";
function yieldsToOpenSurface(stack: HTMLElement): boolean {
  const cards = [...stack.querySelectorAll<HTMLElement>(".mini-toast:not(.hidden)")].map((c) => c.getBoundingClientRect()).filter((r) => r.width > 0);
  if (!cards.length) return false;
  const left = Math.min(...cards.map((r) => r.left)), right = Math.max(...cards.map((r) => r.right));
  const top = Math.min(...cards.map((r) => r.top)), bottom = Math.max(...cards.map((r) => r.bottom));
  for (const m of document.querySelectorAll<HTMLElement>(OPEN_SURFACES)) {
    const r = m.getBoundingClientRect();
    if (Math.min(right, r.right) - Math.max(left, r.left) > 2 && Math.min(bottom, r.bottom) - Math.max(top, r.top) > 2) return true;
  }
  return false;
}

/** The whole message as a tooltip: a toast shows two or three lines, and a long one is otherwise unreadable past the ellipsis. */
export function clampedTitle(t: Pick<StackToast, "text" | "sub">): string | undefined {
  const parts = [t.text, t.sub].filter((p): p is string | number => typeof p === "string" || typeof p === "number").map(String);
  const all = parts.join("\n");
  return all.length > 60 ? all : undefined;
}

export function ToastStack({ items, onDismiss, max = 3, label = "Notifications", center, pauseOnHover, pauseWhenHidden, countdown, undoWindowMs, goShortcut }: {
  items: StackToast[]; onDismiss: (id: StackToast["id"], reason: DismissReason) => void; max?: number; label?: string; center?: boolean;
  /** Timed toasts wait while the pointer is over the stack or focus is inside it, and resume with the time they had left. */
  pauseOnHover?: boolean;
  /** Timed toasts wait while the window is hidden (`document.visibilityState`), and resume with the time they had left. */
  pauseWhenHidden?: boolean;
  /** Timed toasts show a thin bar of the time left (still under reduced motion); screen readers get it as text on focus. */
  countdown?: boolean;
  /** A timed toast with an action stays up at least this long (see UNDO_WINDOW_MS). */
  undoWindowMs?: number;
  /** The key that runs `focusToast`, as people read it here ("⇧⌘P", "Ctrl+Shift+P"): the button it goes to says so in its
   *  tooltip and to a screen reader. */
  goShortcut?: string;
}) {
  const [open, setOpen] = useState(false);
  // Hover and focus are kept apart for the pause: leaving with the pointer must not resume a toast that still has focus.
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const regionRef = useRef<HTMLElement | null>(null);
  const [heights, setHeights] = useState<Record<string, number>>({});
  const refs = useRef(new Map<string, HTMLElement>());
  const order = [...items].reverse(); // newest first = front
  const latest = useRef({ order, heights });
  latest.current = { order, heights };
  // In an app's view: Mini's own notice rests above this one, never over its Undo.
  useFootClear(() => (order[0] && refs.current.get(String(order[0].id))) ?? null);
  // scrollHeight forces layout, so it is read only when the toasts or their content change (`contentKey`) or a card
  // resizes (the observer: a width, density or text-scale change, a folded toast opening out). Without an observer,
  // on every render.
  const [measure] = useState(() => () => {
    const { order, heights } = latest.current;
    const next: Record<string, number> = {};
    let changed = false;
    for (const t of order) {
      // scrollHeight: the natural height, also while a folded toast is squeezed to the front one's height
      const h = refs.current.get(String(t.id))?.scrollHeight ?? 44;
      next[String(t.id)] = h;
      if (heights[String(t.id)] !== h) changed = true;
    }
    if (changed || Object.keys(heights).length !== order.length) { latest.current.heights = next; setHeights(next); }
  });
  const observed = typeof ResizeObserver === "function";
  // The shell rebuilds the item objects on every render, so content is compared by value where it is a primitive.
  const contentKey = order.flatMap((t) => [t.id, t.text, t.sub, t.actions?.map((a) => a.label).join("\n"), t.dismissible === false]);
  useLayoutEffect(measure, observed ? contentKey : undefined);
  const ids = order.map((t) => String(t.id)).join("\n");
  useLayoutEffect(() => {
    if (!observed || !ids) return;
    // Measured in the next frame: new heights resize the folded cards, and doing that inside the observer's own
    // callback would raise "ResizeObserver loop completed with undelivered notifications".
    let frame = 0;
    const ro = new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); });
    for (const el of refs.current.values()) ro.observe(el);
    return () => { cancelAnimationFrame(frame); ro.disconnect(); };
  }, [observed, ids, measure]);
  // A toast that leaves with the keyboard on it (its Undo ran, Escape, its close button) hands it back to where the person came
  // from, so they go on with what they were doing. Without this it fell to the page.
  const cameFrom = useRef<FocusPlace | null>(null);
  const holds = useRef(false);
  const goBack = useRef<(() => void) | undefined>(undefined);
  /** The keyboard came by the shortcut: the toast waits for it, whatever `pauseOnHover` says. */
  const byKey = useRef(false);
  const [giveBack] = useState(() => () => {
    holds.current = false;
    const back = goBack.current;
    goBack.current = undefined;
    if (back) back(); else focusNear(cameFrom.current);
  });
  useLayoutEffect(() => {
    const el = regionRef.current;
    if (!holds.current || el?.contains(document.activeElement)) return;
    holds.current = false;
    if (focusFree()) giveBack();
  }, [ids]);
  // `focusToast`. A card folded behind the front one is inert until the stack opens, which focus inside it does.
  useEffect(() => {
    const go = (back?: () => void): boolean => {
      const region = regionRef.current;
      const cardOf = (t: StackToast) => refs.current.get(String(t.id));
      const t = goCard(latest.current.order.filter((x) => !cardOf(x)?.classList.contains("leaving")));
      const card = t && cardOf(t);
      if (!region || !card) return false;
      const was = document.activeElement;
      const to = (t.kind === "needs" ? null : card.querySelector<HTMLElement>(".ta button:not([disabled]), .tx")) ?? card;
      card.removeAttribute("inert");
      byKey.current = true;
      // The key may have been pressed in an app's frame, where this page saw no key: the ring is asked for.
      to.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
      if (document.activeElement !== to) { if (card.classList.contains("behind")) card.setAttribute("inert", ""); return false; }
      if (!region.contains(was)) { cameFrom.current = focusPlace(was); goBack.current = back; }
      return true;
    };
    // The same key pressed in an app's frame (sdk/js/src/shellKeys.ts, `TOAST_EVENT` in @mini/types/shellKeys): the app's own toast
    // is the nearer one, so it is answered here, and the shell never hears of it. On the toast already, it goes back.
    const asked = (e: Event) => {
      if (e.defaultPrevented) return;
      if (regionRef.current?.contains(document.activeElement)) { e.preventDefault(); giveBack(); }
      else if (go()) e.preventDefault();
    };
    stacks.add(go);
    window.addEventListener("mini:toast", asked);
    return () => { stacks.delete(go); window.removeEventListener("mini:toast", asked); };
  }, []);
  // A focused toast that is removed takes its focus along without a focusout in every engine: a stack that still
  // believed it had focus would hold the other toasts' timers forever.
  useLayoutEffect(() => {
    if (focused && !regionRef.current?.contains(document.activeElement)) setFocused(false);
  }, [ids, focused]);
  // A toast removed from under the pointer sends no mouseleave: when the set of toasts changes, a stack that neither the
  // pointer nor the focus is in folds back, instead of staying fanned out over the page.
  useLayoutEffect(() => {
    const el = regionRef.current;
    if (!el || el.matches(":hover")) return;
    if (hovered) setHovered(false);
    if (open && !el.contains(document.activeElement)) setOpen(false);
  }, [ids]);
  const pageHidden = usePageHidden(!!pauseWhenHidden);
  const paused = (!!pauseOnHover && (hovered || focused)) || (focused && byKey.current) || pageHidden;
  // Behind a dialog or the command bar from the frame it opens in: an observer is told before anything is painted.
  useLayoutEffect(() => {
    stacksMarkThemselves();
    const el = regionRef.current;
    if (!el || !ids) return;
    markBehind(el);
    const mo = new MutationObserver((records) => {
      for (const r of records) for (const n of [...r.addedNodes, ...r.removedNodes]) if (n instanceof Element && (n.matches(IN_FRONT) || n.querySelector(IN_FRONT))) return markBehind(el);
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => { mo.disconnect(); el.removeAttribute("data-behind"); };
  }, [ids]);
  // The live region stays mounted while empty: screen readers announce what is added to a region that already exists,
  // and often miss a region that arrives together with its first toast. Unnamed while empty, so it is no landmark.
  // The stack steps aside while a menu, popover or the palette is open over it.
  useEffect(() => {
    const el = regionRef.current;
    if (!el || !ids) return;
    let frame = 0;
    const check = () => { frame = 0; el.toggleAttribute("data-yield", yieldsToOpenSurface(el)); };
    const soon = () => { if (!frame) frame = requestAnimationFrame(check); };
    soon();
    // Menus come and go as children of the page: look again when the set of them changes or the window is resized.
    const mo = new MutationObserver((records) => {
      for (const r of records) for (const n of [...r.addedNodes, ...r.removedNodes]) if (n instanceof Element && (n.matches(OPEN_SURFACES) || n.querySelector(OPEN_SURFACES))) return soon();
    });
    mo.observe(document.body, { childList: true, subtree: true });
    addEventListener("resize", soon);
    return () => { cancelAnimationFrame(frame); mo.disconnect(); removeEventListener("resize", soon); el.removeAttribute("data-yield"); };
  }, [ids, open]);
  if (!order.length) {
    if (open) setOpen(false);
    if (hovered) setHovered(false);
    if (focused) setFocused(false);
    return <section ref={regionRef} class="mini-toasts" aria-live="polite" style={{ height: 0, pointerEvents: "none" }} />;
  }
  let y = 0;
  const ys = order.map((t) => { const v = y; y += (heights[String(t.id)] ?? 44) + GAP; return v; });
  const total = Math.max(0, y - GAP);
  const fh = heights[String(order[0].id)] ?? 44;
  // The notice standing above a waiting request takes no place among the folded ones.
  const above = standsAbove(order);
  const placeOf = (i: number) => (above >= 0 && i > above ? i - 1 : i);
  const cards = above < 0 ? order.length : order.length - 1;
  const folded = Math.max(0, cards - max);
  const peeks = Math.min(max - 1, cards - 1) * PEEK;
  const aboveY = fh + GAP + peeks;
  const topY = above < 0 ? fh + peeks : aboveY + (heights[String(order[above].id)] ?? 44);
  const goTo = goShortcut ? goCard(order) : undefined;
  return (
    <section ref={regionRef} class={`mini-toasts${open ? " open" : ""}${center ? " center" : ""}`} aria-label={label} aria-live="polite"
      onMouseEnter={() => { if (above < 0) setOpen(true); setHovered(true); }}
      onPointerOver={(e) => { if (above >= 0 && !open && !(e.target as Element).closest(".mini-toast.above")) setOpen(true); }}
      onMouseLeave={() => { setOpen(false); setHovered(false); }}
      onFocusIn={(e) => {
        const from = e.relatedTarget as Element | null;
        if (from && !(e.currentTarget as HTMLElement).contains(from)) { cameFrom.current = focusPlace(from); goBack.current = undefined; }
        holds.current = true;
        setOpen(true); setFocused(true);
      }}
      onFocusOut={(e) => {
        if ((e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) return;
        const was = e.target as HTMLElement;
        // Gone to another control: left on purpose. Gone to nothing: on purpose too, unless this toast is on its way out.
        if (e.relatedTarget) { holds.current = false; goBack.current = undefined; }
        else queueMicrotask(() => { if (was.isConnected && !regionRef.current?.contains(document.activeElement)) holds.current = false; });
        byKey.current = false;
        setOpen(false); setFocused(false);
      }}
      // Escape that no toast took (a request stays until it is answered) only gives the keyboard back.
      onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing && (cameFrom.current || goBack.current)) { e.stopPropagation(); giveBack(); } }}
      style={{ height: open ? Math.min(total, innerHeight - 32) : 0, pointerEvents: open ? "auto" : "none" }}>
      {folded > 0 && <span class="more" aria-hidden="true" style={{ bottom: topY + 6 }}>{folded} more</span>}
      {order.map((t, i) => (
        <ToastCard key={t.id} t={t} i={placeOf(i)} y={!open && i === above ? aboveY : ys[i]} above={!open && i === above} fh={fh} z={!open && i === above ? 100 : 100 - i}
          hidden={!open && i !== above && placeOf(i) >= max} behind={!open && i > 0 && i !== above}
          refFn={(el) => { if (el) refs.current.set(String(t.id), el); else refs.current.delete(String(t.id)); }}
          ms={toastDuration(t, undoWindowMs)} paused={paused} pauseOnHover={!!pauseOnHover} countdown={!!countdown} goShortcut={t === goTo ? goShortcut : undefined}
          onDismiss={(reason) => onDismiss(t.id, reason)} />
      ))}
    </section>
  );
}

/** True while the window is hidden, followed through `visibilitychange`; always false when not asked to follow. */
function usePageHidden(follow: boolean): boolean {
  const read = () => follow && typeof document !== "undefined" && document.visibilityState === "hidden";
  const [hidden, setHidden] = useState(read);
  useEffect(() => {
    setHidden(read());
    if (!follow || typeof document === "undefined") return;
    const on = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, [follow]);
  return hidden;
}

function ToastCard({ t, i, y, z, hidden, behind, above, fh, refFn, onDismiss, ms, paused, pauseOnHover, countdown, goShortcut }: {
  t: StackToast; i: number; y: number; z: number; hidden: boolean; behind: boolean; /** Standing whole over a request that keeps the front. */ above: boolean; fh: number; refFn: (el: HTMLElement | null) => void; onDismiss: (reason: DismissReason) => void;
  /** This toast's own timer, when the stack times it. */
  ms?: number; paused: boolean; pauseOnHover: boolean; countdown: boolean;
  /** Set on the one toast `focusToast` would go to now. */
  goShortcut?: string;
}) {
  const [busy, setBusy] = useState<number | null>(null);
  const [leaving, setLeaving] = useState<0 | 1 | -1>(0);
  const drag = useRef<{ x0: number; dx: number; id: number; at: number; speed: number } | null>(null);
  const el = useRef<HTMLElement | null>(null);
  const gone = useRef(false);
  // One taken away by its own action (Undo) or by the app fades where it stood; one that slid out is clear by then.
  useExit(el);
  const leave = (dir: 1 | -1 = 1, reason: DismissReason = "closed") => {
    if (gone.current) return;
    gone.current = true; setLeaving(dir); setTimeout(() => onDismiss(reason), 150);
  };
  // The dismiss timer: `left` ms remain, counted from `at` while it runs. A pause banks the time that passed.
  const timer = useRef<{ total: number; left: number; at: number } | null>(null);
  // While its own action is still working it stays: an Undo that took a while used to lose its message, and with it the word on how it went.
  const running = !!ms && !paused && !leaving && busy === null;
  useEffect(() => {
    if (!ms) { timer.current = null; return; }
    if (timer.current?.total !== ms) timer.current = { total: ms, left: ms, at: 0 };
    const s = timer.current;
    if (!running) return;
    s.at = Date.now();
    const h = setTimeout(() => { s.left = 0; leave(1, "timeout"); }, s.left);
    return () => { clearTimeout(h); s.left = Math.max(0, s.left - (Date.now() - s.at)); };
  }, [ms, running]);
  // What is left, as words for a screen reader, written once when focus comes in: never ticking, never announced.
  const [leftText, setLeftText] = useState("");
  const leftId = useId();
  const tellLeft = () => {
    const s = timer.current;
    if (!countdown || !s) return;
    const left = running ? s.left - (Date.now() - s.at) : s.left;
    const secs = Math.max(1, Math.ceil(left / 1000));
    const unit = secs === 1 ? "second" : "seconds";
    setLeftText(pauseOnHover ? `Waiting while you are here. Closes ${secs} ${unit} after you move away.` : `Closes in about ${secs} ${unit}.`);
  };
  const described = countdown && ms && leftText ? leftId : undefined;
  const run = async (a: ToastAction, n: number) => {
    setBusy(n);
    try { await a.run(); } finally { setBusy(null); }
  };
  const fixed = t.dismissible === false;
  const onDown = (e: PointerEvent) => {
    if (fixed || (e.target as HTMLElement).closest("button")) return;
    drag.current = { x0: e.clientX, dx: 0, id: e.pointerId, at: e.timeStamp, speed: 0 };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current; if (!d || !el.current) return;
    const dx = e.clientX - d.x0, ms = e.timeStamp - d.at;
    if (ms > 0) { d.speed = (dx - d.dx) / ms; d.at = e.timeStamp; }
    d.dx = dx;
    el.current.classList.add("dragging");
    el.current.style.transform = `translate(${d.dx}px, ${-y}px)`;
    el.current.style.opacity = String(Math.max(0.2, 1 - Math.abs(d.dx) / 220));
  };
  const onUp = (e: Pick<PointerEvent, "type" | "timeStamp">) => {
    const d = drag.current; drag.current = null;
    if (!d || !el.current) return;
    el.current.classList.remove("dragging");
    el.current.style.opacity = "";
    if (e.type !== "pointercancel" && thrownAway(d.dx, e.timeStamp - d.at > REST_MS ? 0 : d.speed)) { el.current.style.transform = `translate(${Math.sign(d.dx) * 120}%, ${-y}px)`; leave(d.dx > 0 ? 1 : -1); }
    else el.current.style.transform = "";
  };
  // The part of the card the shortcut goes to, as `focusToast` picks it.
  const goAction = goShortcut && t.kind !== "needs" ? (t.actions?.findIndex((a) => !a.disabled) ?? -1) : -1;
  const goCloses = !!goShortcut && t.kind !== "needs" && goAction < 0;
  const icon = t.icon ?? (t.kind === "warn" || t.kind === "danger" ? "warn" : t.kind === "agent" || t.kind === "needs" ? "agent" : "check");
  return (
    <div ref={(e) => { el.current = e; refFn(e); }} class={`mini-toast ${t.kind ?? "neutral"}${t.actions?.length ? " acts" : ""}${hidden ? " hidden" : ""}${behind ? " behind" : ""}${above ? " above" : ""}${leaving ? " leaving" : ""}${ms && !running ? " paused" : ""}`} role={t.quiet ? undefined : "status"} aria-keyshortcuts={goShortcut && t.kind === "needs" ? ariaKeyShortcuts(goShortcut) : undefined} aria-live={t.quiet ? "off" : undefined} tabIndex={-1}
      aria-hidden={hidden ? "true" : undefined} inert={behind || hidden ? true : undefined}
      style={{ "--i": i, "--y": y, zIndex: z, ...(behind ? { height: fh, overflow: "hidden" } : {}), ...(leaving ? { transform: `translate(${leaving * 110}%, ${-y}px)` } : {}) } as JSX.CSSProperties}
      onPointerDown={onDown as any} onPointerMove={onMove as any} onPointerUp={onUp} onPointerCancel={onUp}
      onFocusIn={tellLeft} onFocusOut={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setLeftText(""); }}
      onKeyDown={(e) => { if (e.key === "Escape" && !fixed) { e.stopPropagation(); leave(); } }}>
      <span class={`ti${t.attention ? " mini-attn" : ""}`} style={t.attention ? { borderRadius: 999 } : undefined}><Icon name={icon} size={15} /></span>
      <span class="tt" title={clampedTitle(t)}>{t.sub ? <><span class="tl">{t.text}</span><span class="ts">{t.sub}</span></> : t.text}</span>
      {t.detail != null && t.detail !== false && <span class="td">{t.detail}</span>}
      {t.actions && t.actions.length > 0 && (
        <span class="ta">
          {/* The running action keeps its name and shows the kit's loading ladder; only the others wait, disabled. */}
          {t.actions.map((a, n) => (
            <BusyButton key={a.label} size="sm" kind={a.kind ?? ""} busy={busy === n} disabled={a.disabled === true || (busy !== null && busy !== n)} describedBy={described} onClick={() => void run(a, n)}
              {...(n === goAction ? { shortcut: goShortcut, title: `${goShortcut} moves the keyboard here` } : {})}>{a.label}</BusyButton>
          ))}
        </span>
      )}
      {!fixed && <button type="button" class="ib tx" aria-label="Dismiss" title="Dismiss" aria-describedby={described} aria-keyshortcuts={goCloses ? ariaKeyShortcuts(goShortcut) : undefined} onClick={() => leave()}><Icon name="x" size={13} /></button>}
      {countdown && ms ? <span class="tbar" aria-hidden="true" style={{ "--toast-ms": `${ms}ms` } as JSX.CSSProperties} /> : null}
      {described && <span id={leftId} class="sr-only" aria-live="off">{leftText}</span>}
    </div>
  );
}
