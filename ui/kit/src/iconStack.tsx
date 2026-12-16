import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { iconKnown, loadIcon } from "./iconLoad";
import { onMotion, reducedMotion } from "./motion";

/** Below this size the layers of an icon cannot be told apart, so a smaller icon is always one image. */
export const ICON_STACK_MIN = 28;

/** How long the layers stay in place after a lift ends: the move itself plus the last layer's stagger, with room. */
const SETTLE_MS = 320;
/** The open spring normally ends on its own animation; this is the longest it is waited for. */
const OPEN_LIMIT_MS = 1200;

const NO_LAYERS: readonly string[] = [];

/** The URL of layer `n` of an app icon served by the host: `/n` goes after the path and before any query. */
export function layerSrc(src: string, n: number): string {
  const q = src.indexOf("?");
  return q < 0 ? `${src}/${n}` : `${src.slice(0, q)}/${n}${src.slice(q)}`;
}

function whenIdle(run: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(run, { timeout: 2000 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(run, 200);
  return () => clearTimeout(id);
}

function focusIsFromKeyboard(el: Element): boolean {
  try { return el.matches(":focus-visible"); } catch { return true; }
}

type Phase = "rest" | "live" | "lifted";

/**
 * An app icon that can come apart. At rest it is one image, `flat`. When `layers` holds two or more images (back
 * first) that all load, hovering or focusing the nearest button, link or `[data-icon-host]` swaps the flat image for
 * the layers, which part by depth, lean toward the pointer and squeeze on press; `play="open"` springs them once.
 * An icon without layers makes the same moves as one piece. Under reduced motion no layer is mounted and nothing
 * moves; the icon only brightens.
 */
export function IconStack({ flat, layers = NO_LAYERS, size, play }: { flat: string; layers?: readonly string[]; size: number; play?: "open" }) {
  const root = useRef<HTMLSpanElement>(null);
  const key = layers.join("\n");
  const [reduced, setReduced] = useState(reducedMotion);
  const [ready, setReady] = useState(() => layers.length > 1 && layers.every((l) => iconKnown(l) === true));
  const [phase, setPhase] = useState<Phase>("rest");
  const [pressed, setPressed] = useState(false);
  const [opening, setOpening] = useState(false);
  const hovering = useRef(false);
  const played = useRef(false);
  const springing = useRef(false);

  useEffect(() => onMotion(() => setReduced(reducedMotion())), []);

  // The layers are asked for when the page has nothing better to do, so the first hover finds them loaded.
  useEffect(() => {
    if (reduced || layers.length < 2) { setReady(false); return; }
    if (layers.every((l) => iconKnown(l) !== undefined)) { setReady(layers.every((l) => iconKnown(l) === true)); return; }
    setReady(false);
    let live = true;
    const cancel = whenIdle(() => {
      void Promise.all(layers.map(loadIcon)).then((all) => { if (live) setReady(all.every(Boolean)); });
    });
    return () => { live = false; cancel(); };
  }, [key, reduced]);

  const stacked = ready && !reduced;

  useEffect(() => {
    const el = root.current;
    if (!el || !stacked) return;
    const host = el.closest<HTMLElement>("button, a, [data-icon-host]") ?? el;
    let settle: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    let leanFrame = 0;
    let over = false;
    let focused = false;

    const lift = () => {
      hovering.current = true;
      clearTimeout(settle);
      setPhase((p) => (p === "rest" ? "live" : p));
      // The layers are first drawn where the flat image was, then moved, so the move is seen.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setPhase("lifted"));
    };
    const drop = () => {
      if (over || focused) return;
      hovering.current = false;
      cancelAnimationFrame(frame);
      setPressed(false);
      setPhase((p) => (p === "lifted" ? "live" : p));
      el.style.removeProperty("--lean-x");
      el.style.removeProperty("--lean-y");
      clearTimeout(settle);
      settle = setTimeout(() => setPhase((p) => (p === "live" && !springing.current ? "rest" : p)), SETTLE_MS);
    };
    const enter = () => { over = true; lift(); };
    const leave = () => { over = false; drop(); };
    const focusIn = () => { if (focusIsFromKeyboard(host)) { focused = true; lift(); } };
    const focusOut = () => { focused = false; drop(); };
    const move = (e: PointerEvent) => {
      if (leanFrame) return;
      leanFrame = requestAnimationFrame(() => {
        leanFrame = 0;
        const box = el.getBoundingClientRect();
        if (!box.width || !box.height) return;
        const lean = (at: number, start: number, length: number) => Math.max(-1, Math.min(1, ((at - start) / length) * 2 - 1));
        el.style.setProperty("--lean-x", lean(e.clientX, box.left, box.width).toFixed(3));
        el.style.setProperty("--lean-y", lean(e.clientY, box.top, box.height).toFixed(3));
      });
    };
    const down = () => setPressed(true);
    const up = () => setPressed(false);

    host.addEventListener("pointerenter", enter);
    host.addEventListener("pointerleave", leave);
    host.addEventListener("pointermove", move);
    host.addEventListener("pointerdown", down);
    host.addEventListener("pointerup", up);
    host.addEventListener("pointercancel", up);
    host.addEventListener("focusin", focusIn);
    host.addEventListener("focusout", focusOut);
    return () => {
      host.removeEventListener("pointerenter", enter);
      host.removeEventListener("pointerleave", leave);
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerdown", down);
      host.removeEventListener("pointerup", up);
      host.removeEventListener("pointercancel", up);
      host.removeEventListener("focusin", focusIn);
      host.removeEventListener("focusout", focusOut);
      clearTimeout(settle);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(leanFrame);
      hovering.current = false;
      setPhase("rest");
      setPressed(false);
    };
  }, [stacked]);

  // The open spring plays once for the life of the icon: on the layers when there are any, else on the one image.
  useEffect(() => {
    if (play !== "open" || reduced || played.current) return;
    if (layers.length > 1 && !ready) return;
    played.current = true;
    springing.current = true;
    setOpening(true);
    if (ready) setPhase((p) => (p === "rest" ? "live" : p));
    const el = root.current;
    const finish = () => {
      clearTimeout(limit);
      el?.removeEventListener("animationend", ended);
      springing.current = false;
      setOpening(false);
      if (!hovering.current) setPhase((p) => (p === "live" ? "rest" : p));
    };
    // The last layer starts latest, so its end is the end of the spring; one image animates on the root itself.
    const ended = (e: Event) => { if (e.target === el || e.target === el?.lastElementChild) finish(); };
    const limit = setTimeout(finish, OPEN_LIMIT_MS);
    el?.addEventListener("animationend", ended);
    return () => { clearTimeout(limit); el?.removeEventListener("animationend", ended); springing.current = false; };
  }, [play, reduced, ready, key]);

  const live = stacked && phase !== "rest";
  const names = ["mini-icon-stack"];
  if (reduced) names.push("is-still");
  else if (!stacked) names.push("is-lively");
  if (live) names.push("is-live");
  if (live && phase === "lifted") names.push("is-lifted");
  if (live && pressed) names.push("is-pressed");
  if (opening) names.push("is-opening");

  return (
    <span
      ref={root}
      class={names.join(" ")}
      aria-hidden="true"
      style={{ width: size, height: size, "--n": layers.length, "--mini-icon-size": `${size}px` } as JSX.CSSProperties}
    >
      <img src={flat} alt="" draggable={false} width={size} height={size} class="mini-app-icon" />
      {live && layers.map((src, i) => (
        <img key={src} src={src} alt="" draggable={false} class="mini-icon-layer" style={{ "--i": i } as JSX.CSSProperties} />
      ))}
    </span>
  );
}
