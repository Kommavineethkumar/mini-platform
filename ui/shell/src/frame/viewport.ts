// The visible viewport (NU5, mobile § 4.3): the on-screen keyboard's height over the page (`--kb`) and the height left
// above it (`--vvh`), written on <html> from window.visualViewport. The kit's tokens (tokens.css) size the palette, menus,
// dialogs, sheets and toasts from them, so on a phone or tablet they stay above the keyboard; the field being typed into
// is scrolled into view when the keyboard comes up. On a desktop the visual viewport is the window: --kb is 0 (unset).

/** The parts of `window.visualViewport` this reads. */
export interface VisualViewportLike {
  readonly height: number;
  readonly offsetTop: number;
  readonly scale?: number;
  addEventListener(type: "resize" | "scroll", f: () => void): void;
  removeEventListener(type: "resize" | "scroll", f: () => void): void;
}

/**
 * The keyboard inset and the visible height, in CSS px. `layoutHeight` is the layout viewport's height, which the keyboard
 * does not change (Android since Chrome 108, iOS): what the visual viewport leaves uncovered below its bottom edge is the
 * keyboard. A pinch-zoomed page reports nothing, since its visual viewport is small for another reason.
 */
export function viewportInsets(layoutHeight: number, vv: Pick<VisualViewportLike, "height" | "offsetTop" | "scale"> | null | undefined): { kb: number; vvh: number } {
  if (!vv || !(vv.height > 0)) return { kb: 0, vvh: Math.round(layoutHeight) };
  const zoomed = (vv.scale ?? 1) > 1.01;
  const kb = zoomed ? 0 : Math.max(0, Math.round(layoutHeight - vv.offsetTop - vv.height));
  return { kb, vvh: Math.round(vv.height) };
}

const EDITABLE = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"]), textarea, select, [contenteditable=""], [contenteditable="true"]';

/** Writes --kb and --vvh on <html> and keeps them current. Returns a function that stops and removes them. */
export function installViewport(win: Window & typeof globalThis = window): () => void {
  const vv = win.visualViewport as VisualViewportLike | null | undefined;
  const root = win.document?.documentElement;
  if (!vv || !root) return () => {};
  let frame = 0;
  let kb = 0;
  const update = () => {
    frame = 0;
    const next = viewportInsets(Math.max(win.innerHeight, root.clientHeight), vv);
    if (next.kb > 0) root.style.setProperty("--kb", `${next.kb}px`); else root.style.removeProperty("--kb");
    root.style.setProperty("--vvh", `${next.vvh}px`);
    // The keyboard came up (or grew): the dialog or sheet holding the field just got shorter, so bring the field back into view.
    const field = win.document.activeElement;
    if (next.kb > kb && field instanceof win.HTMLElement && field.matches(EDITABLE)) field.scrollIntoView?.({ block: "nearest" });
    kb = next.kb;
  };
  // A keyboard animates in: one write per frame. (`frame` is -1 while the request is being made, so a frame callback that
  // runs at once, as some environments do, does not leave a stale id behind that would block every later update.)
  const schedule = () => {
    if (frame) return;
    if (typeof win.requestAnimationFrame !== "function") { update(); return; }
    frame = -1;
    const id = win.requestAnimationFrame(update);
    if (frame === -1) frame = id;
  };
  vv.addEventListener("resize", schedule);
  vv.addEventListener("scroll", schedule);
  win.addEventListener("resize", schedule);
  update();
  return () => {
    vv.removeEventListener("resize", schedule);
    vv.removeEventListener("scroll", schedule);
    win.removeEventListener("resize", schedule);
    if (frame > 0) win.cancelAnimationFrame?.(frame);
    root.style.removeProperty("--kb");
    root.style.removeProperty("--vvh");
  };
}
