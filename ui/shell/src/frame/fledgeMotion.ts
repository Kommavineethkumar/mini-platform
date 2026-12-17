// Fledge (Labs; docs/design/fledge.md, step 1): "lift and drop". The pane lifts off the desk, folds into the app's icon,
// the icon holds a beat, then drops toward the bottom middle of the window, where the Dock is, and fades. About 900 ms,
// transform and opacity only (frame/fledge.css). It never blocks: the host call runs beside it, and the caller decides,
// once both are done, whether the pane leaves (`settle(true)`) or comes back as it was (`settle(false)`).
// Motion "off" hides the pane at once; reduced motion fades it.
import type { MotionLevel } from "@mini/kit";

/** The whole motion. */
export const LIFT_AND_DROP_MS = 900;
/** Reduced motion: the pane only fades. */
export const FADE_MS = 200;
/** Arrival back on the desk. */
export const ARRIVE_MS = 420;

export interface LiftAndDrop {
  /** Resolves when the motion has played (at once for motion off). */
  done: Promise<void>;
  /** Show this image in the tile (the rendered 1024 PNG once it is ready). */
  setIcon(src: string): void;
  /** End it: the pane leaves (`true`, the caller closes it) or comes back as it was (`false`). */
  settle(left: boolean): void;
}

const PANE_CLASSES = ["fledge-leaving", "fledge-fading", "fledge-gone"];

/** The tile's size for a pane of this size: about a third of its short side, between 96 and 160 px. */
export const tileSize = (w: number, h: number): number => Math.round(Math.max(96, Math.min(160, Math.min(w, h) * 0.32)));

/** Play the motion over `pane`. `level` is the kit's `motionLevel()`. */
export function liftAndDrop(pane: HTMLElement | null, iconSrc: string, level: MotionLevel, win: Window = window): LiftAndDrop {
  let settled = false;
  let fly: HTMLElement | null = null;
  let img: HTMLImageElement | null = null;
  let timer = 0;
  const clear = () => {
    win.clearTimeout(timer);
    fly?.remove();
    fly = null;
    if (pane) {
      pane.classList.remove(...PANE_CLASSES);
      for (const p of ["--fl-s", "--fl-ox", "--fl-oy"]) pane.style.removeProperty(p);
    }
  };
  const after = (ms: number) => new Promise<void>((resolve) => { timer = win.setTimeout(resolve, ms); });

  let done: Promise<void>;
  if (!pane || level === "off") {
    pane?.classList.add("fledge-gone");
    done = Promise.resolve();
  } else if (level === "reduced") {
    pane.classList.add("fledge-fading");
    done = after(FADE_MS);
  } else {
    const r = pane.getBoundingClientRect();
    const t = tileSize(r.width, r.height);
    const vw = win.innerWidth || r.right, vh = win.innerHeight || r.bottom;
    // The pane folds toward its own middle, down to the tile's size.
    pane.style.setProperty("--fl-s", String(Math.min(1, t / Math.max(1, Math.max(r.width, r.height)))));
    pane.classList.add("fledge-leaving");
    const doc = win.document;
    fly = doc.createElement("div");
    fly.className = "fledge-fly";
    fly.setAttribute("aria-hidden", "true");
    Object.assign(fly.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    // The drop: from the pane's middle to the bottom middle of the window, just above its edge.
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    fly.style.setProperty("--fl-dx", `${Math.round(vw / 2 - cx)}px`);
    fly.style.setProperty("--fl-dy", `${Math.round(vh - t * 0.3 - cy)}px`);
    fly.style.setProperty("--fl-size", `${t}px`);
    const lift = doc.createElement("div");
    lift.className = "fledge-lift";
    img = doc.createElement("img");
    img.className = "fledge-tile";
    img.alt = "";
    img.draggable = false;
    img.src = iconSrc;
    fly.append(lift, img);
    doc.body.appendChild(fly);
    done = after(LIFT_AND_DROP_MS);
  }
  return {
    done,
    setIcon(src) { if (img && !settled) img.src = src; },
    settle(left) {
      if (settled) return;
      settled = true;
      clear();
      // A pane that leaves stays out of sight until the layout drops it (the same turn); one that stays is shown again.
      if (left && pane) pane.classList.add("fledge-gone");
    },
  };
}

/** A view that came back from its own app lands gently: it rises a little and fades in (reduced motion: fades only). */
export function arrive(pane: HTMLElement | null, level: MotionLevel, win: Window = window): void {
  if (!pane || level === "off") return;
  const cls = level === "reduced" ? "fledge-arrive-fade" : "fledge-arrive";
  pane.classList.add(cls);
  win.setTimeout(() => pane.classList.remove(cls), ARRIVE_MS + 40);
}
