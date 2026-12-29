// The Agent side column glides in and out, the way the sidebar slides: the column's track grows from nothing to its width
// (or back) while the panel itself keeps its full width and rides in from the window's edge, so its content never reflows
// and the view beside it resizes with it. One variable drives it all: `--side-hide` on the shell is how much of the column
// is still off-screen. Panes.tsx subtracts it from the column's track, styles.css keeps the panel's own width and moves
// the page card's edge by it, and the app frames are placed in the same frame it is written (as sidebarSlide.ts does).
import { syncFrameLayerNow } from "./layer/placeNow";

/** A little longer than the sidebar slide (sidebarSlide.ts): most of the way is behind it in the first third. */
export const SIDE_GLIDE_MS = 220;
/** The class the shell wears while the side column glides. */
export const SIDE_GLIDING = "side-gliding";
/** The variable the glide writes on the shell: the px of the side column still off-screen. */
export const SIDE_HIDE = "--side-hide";

/** Fast away, soft to rest: the panel answers a press, so it is seen to move with it. An ease that also starts softly spent its
 *  first frames in place, and read as a panel that opens late. */
const ease = (t: number): number => { const c = 1 - Math.min(Math.max(t, 0), 1); return 1 - c * c * c; };

function reducedMotion(): boolean {
  const pref = document.documentElement.getAttribute("data-motion");
  if (pref === "reduced") return true;
  if (pref === "full") return false;
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const FRAME_MS = 1000 / 60;

interface Glide { shell: HTMLElement; raf: number; hide: number; settle: () => void }
let active: Glide | null = null;

/** Set when the person asks for the Agent panel, read once by the pane that mounts for it: only that opening glides. */
let armedAt = 0;
export function armSideGlide(): void { armedAt = typeof performance !== "undefined" ? performance.now() : 0; }
function takeArm(): boolean {
  const on = armedAt > 0 && performance.now() - armedAt < 1500;
  armedAt = 0;
  return on;
}

function write(g: Glide, hide: number) {
  g.hide = hide;
  g.shell.style.setProperty(SIDE_HIDE, `${hide}px`);
  syncFrameLayerNow(true);
}

function run(shell: HTMLElement, from: number, to: number, done: () => void): Glide {
  active?.settle();
  let start = 0, over = false;
  const g: Glide = {
    shell, raf: 0, hide: from,
    settle: () => {
      if (over) return;
      over = true;
      if (g.raf) cancelAnimationFrame(g.raf);
      if (active === g) active = null;
      // Land exactly on the end while the grid's own transition is still off, so the last pixels are not eased a second time.
      write(g, to);
      void shell.offsetWidth;
      done();
    },
  };
  active = g;
  shell.classList.add(SIDE_GLIDING);
  // Frame 0: the starting edge is in place before the first paint.
  write(g, from);
  const step = (now: number) => {
    if (over) return;
    // The first frame moves already. Counted from that frame, not from the press: a slow mount then never skips part of the way.
    if (!start) start = now - FRAME_MS;
    const t = (now - start) / SIDE_GLIDE_MS;
    if (t >= 1) { g.raf = 0; g.settle(); return; }
    // Whole pixels, so the seam, the card's edge and the frames agree on every frame.
    write(g, Math.round(from + (to - from) * ease(t)));
    g.raf = requestAnimationFrame(step);
  };
  g.raf = requestAnimationFrame(step);
  return g;
}

function rest(shell: HTMLElement) {
  shell.classList.remove(SIDE_GLIDING);
  shell.style.removeProperty(SIDE_HIDE);
  syncFrameLayerNow(true);
}

/**
 * Glide the side column in. Called from the pane's layout effect when it mounts; does nothing unless the person just asked
 * for the panel (`armSideGlide`), so a panel that is simply there (a restart, a layout change) does not move.
 */
export function glideSideIn(pane: HTMLElement): void {
  if (!takeArm() || reducedMotion()) return;
  const shell = pane.closest<HTMLElement>(".shell");
  const width = pane.offsetWidth;
  if (!shell || width < 2) return;
  run(shell, width, 0, () => rest(shell));
}

/**
 * Glide the side column out, then call `close`, which takes the view away. Returns false when there is nothing to glide
 * (not the side column, reduced motion, already going): the caller then closes at once.
 */
export function glideSideOut(id: string, close: () => void): boolean {
  const pane = document.querySelector<HTMLElement>(`.panes > section.pane[data-side-col][data-pane="${CSS.escape(id)}"]`);
  const shell = pane?.closest<HTMLElement>(".shell");
  if (!pane || !shell || reducedMotion()) return false;
  if (active && shell.hasAttribute("data-side-closing")) return false;
  // The track's width now: a glide in that is still running is turned round from where it is.
  const width = pane.offsetWidth, from = active ? active.hide : 0;
  if (width < 2) return false;
  shell.setAttribute("data-side-closing", "");
  run(shell, from, width, () => {
    close();
    // The pane leaves on the next render: keep the column hidden until it has, so it never flashes back.
    let tries = 0;
    const wait = () => {
      if (pane.isConnected && tries++ < 30) { requestAnimationFrame(wait); return; }
      shell.removeAttribute("data-side-closing");
      if (!active) rest(shell);
    };
    wait();
  });
  return true;
}
