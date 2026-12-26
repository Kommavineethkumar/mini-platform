// The sidebar's resize grip (docs/design/continuous-sidebar-and-modular-surfaces.md § 2.4): a separator with magnetic
// detents. The pointer has three outcomes (a free width, a detent within 6 px, or hide below 160); the rail is reached
// from the keyboard (Shift+ArrowLeft from the compact detent) or the menu. The model is state/sidebarDetents.ts.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { announce } from "../../state/announce";
import {
  DETENTS, SIDEBAR_MAX, SIDEBAR_MIN, SIDEBAR_STEP, clampWidth, detentAt, releaseAction, sidebarDetent, snapWidth, stepDetent, widthText,
  type Detent,
} from "../../state/sidebarDetents";

export { sidebarDetent } from "../../state/sidebarDetents";

export interface GripProps {
  /** The width now (`sidebarWidth.value`). */
  width: number;
  /** A drag began. */
  onStart(): void;
  /** While dragging: the width to show, the detent it is held in, and whether a release here would hide the sidebar. */
  onPreview(width: number, detent: Detent["id"] | null, willHide: boolean): void;
  /** The pointer was released. */
  onCommit(action: "keep" | "hide"): void;
  /** The drag was cancelled or lost its capture: restore the starting width. */
  onCancel(): void;
  /** A keyboard step (arrows, Home, End, a detent), or Escape back to the width before them. */
  onSet(width: number, detent: Detent["id"] | null): void;
  /** Enter or a double-click: the default width. */
  onReset(): void;
  /** The rail detent. */
  onCollapse(): void;
  /** Lets the sidebar cancel a drag in flight (its grip is about to go away). */
  registerCancel(fn: (() => void) | undefined): void;
}

/** How long the tick stays after a keyboard step or a release into a detent. */
const TICK_MS = 600;
const label = (id: Detent["id"]) => DETENTS.find((d) => d.id === id)!;

export function Grip({ width, onStart, onPreview, onCommit, onCancel, onSet, onReset, onCollapse, registerCancel }: GripProps) {
  const [active, setActive] = useState(false);
  const [willHide, setWillHide] = useState(false);
  // The pointer is on the edge. Pointer events and not :hover: a drag and drop that passes over it sends none, so the line cannot stay lit.
  const [over, setOver] = useState(false);
  const cancelRef = useRef<() => void>();
  const tick = useRef<ReturnType<typeof setTimeout>>();
  /** The width when the keyboard came to the grip: Escape puts it back, as it does on the panes' grips. */
  const atFocus = useRef(width);
  const detent = sidebarDetent.value;

  const hold = (id: Detent["id"] | null, linger: boolean) => {
    clearTimeout(tick.current);
    sidebarDetent.value = id;
    if (id && linger) tick.current = setTimeout(() => { sidebarDetent.value = null; }, TICK_MS);
  };
  // Frame adds `sb-live` from `sidebarResizing`; the class is also set here so the edge tracks the pointer wherever the grip is mounted.
  const live = (el: HTMLElement, on: boolean) => el.closest(".shell")?.classList.toggle("sb-live", on);

  useLayoutEffect(() => () => { cancelRef.current?.(); clearTimeout(tick.current); sidebarDetent.value = null; }, []);

  const down = (e: PointerEvent) => {
    e.preventDefault();
    cancelRef.current?.();
    const el = e.currentTarget as HTMLElement;
    const sx = e.clientX, w0 = width;
    try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    onStart();
    setActive(true);
    live(el, true);
    let candidate = w0;
    let raf = 0;
    let held: Detent["id"] | null = null;
    const preview = () => {
      raf = 0;
      const hide = releaseAction(candidate) === "hide";
      const s = snapWidth(candidate);
      const id = hide ? null : s.detent?.id ?? null;
      if (id && id !== held) {
        try { navigator.vibrate?.(8); } catch { /* not allowed here */ }
        announce(`${s.detent!.label}, ${s.width} pixels`, { key: "snap", coalesceMs: 400 });
      }
      held = id;
      hold(id, false);
      setWillHide(hide);
      onPreview(s.width, id, hide);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      candidate = w0 + ev.clientX - sx;
      if (!raf) raf = requestAnimationFrame(preview);
    };
    const cleanup = () => {
      cancelAnimationFrame(raf); raf = 0;
      cancelRef.current = undefined; registerCancel(undefined);
      window.removeEventListener("keydown", escape, true);
      el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", cancel); el.removeEventListener("lostpointercapture", cancel);
      try { el.releasePointerCapture(e.pointerId); } catch { /* capture may already be lost */ }
      live(el, false);
      setActive(false); setWillHide(false);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      candidate = w0 + ev.clientX - sx;
      cancelAnimationFrame(raf);
      preview();
      cleanup();
      const action = releaseAction(candidate);
      hold(action === "keep" ? held : null, true);
      onCommit(action);
      if (action === "hide") announce("Sidebar hidden.");
    };
    const cancel = (ev?: PointerEvent) => { if (ev && ev.pointerId !== e.pointerId) return; cleanup(); hold(null, false); onCancel(); };
    // Escape while the edge is held lets go of it: the sidebar is as wide as before, and a release that would have hidden it does not.
    const escape = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || ev.isComposing) return;
      ev.preventDefault(); ev.stopPropagation();
      cancel();
      announce(widthText(w0), { key: "snap", coalesceMs: 400 });
    };
    cancelRef.current = cancel;
    registerCancel(cancel);
    window.addEventListener("keydown", escape, true);
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", cancel); el.addEventListener("lostpointercapture", cancel);
  };

  const set = (w: number) => {
    const next = clampWidth(w);
    const d = detentAt(next);
    hold(d?.id ?? null, true);
    onSet(next, d?.id ?? null);
    if (d && next !== width) announce(`${d.label}, ${next} pixels`, { key: "snap", coalesceMs: 400 });
  };
  const key = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const dir = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (dir && e.shiftKey) {
      e.preventDefault();
      const d = stepDetent(width, dir);
      if (!d) { set(dir < 0 ? SIDEBAR_MIN : SIDEBAR_MAX); return; }
      if (d.id === "rail") { hold(null, false); announce("Sidebar collapsed."); onCollapse(); return; }
      set(d.width);
    } else if (dir) { e.preventDefault(); set(width + dir * SIDEBAR_STEP); }
    else if (e.key === "Home") { e.preventDefault(); set(SIDEBAR_MIN); }
    else if (e.key === "End") { e.preventDefault(); set(SIDEBAR_MAX); }
    else if (e.key === "Enter") { e.preventDefault(); reset(); }
    else if (e.key === "Escape" && width !== atFocus.current) {
      e.preventDefault(); e.stopPropagation();
      hold(null, false);
      onSet(atFocus.current, null);
      announce(widthText(atFocus.current), { key: "snap", coalesceMs: 400 });
    }
  };
  const reset = () => { hold("default", true); onReset(); announce(`${label("default").label}, ${label("default").width} pixels`, { key: "snap", coalesceMs: 400 }); };

  return (
    <div class="sb-grip" role="separator" aria-orientation="vertical" aria-label="Resize sidebar" tabIndex={0}
      aria-valuemin={SIDEBAR_MIN} aria-valuemax={SIDEBAR_MAX} aria-valuenow={width} aria-valuetext={willHide ? "Release to hide the sidebar" : widthText(width)}
      aria-keyshortcuts="ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Home End Enter Escape"
      data-active={active ? "" : undefined} data-detent={detent ?? undefined} data-release={willHide ? "hide" : undefined}
      data-over={over ? "" : undefined} onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}
      onFocus={() => { atFocus.current = width; }} onPointerDown={down as any} onKeyDown={key as any} onDblClick={reset} />
  );
}
