// The menu bar window comes out of Mini's icon (lab `labs.unfold`, as Mini's own opening; docs/design/menubar-motion.md): a drop of warm
// glass with Mini's face in it falls from the icon, spreads into the window, and clears while the face takes its place in the head. The
// motion is unfold.css. The desktop decides whether it plays and from where (`unfold` in `menubarShown`); this only plays it, once each
// time the window opens. The window underneath is live from its first frame, and any key, press or scroll ends the motion at once.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { motionLevel } from "@mini/kit";
import { type MenubarUnfold, menubarSession, menubarUnheard, menubarUnfolded, menubarUnfolding } from "../../state/desktopBridge";
import { UNFOLD_KEY } from "../../state/unfold";
import { MiniFace } from "./MiniFace";
import "./unfold.css";

/** `wait`: a new page that has not heard from the desktop yet; `play`; `skip`: the person did something; `done`: open, all still. */
export type UnfoldPhase = "wait" | "play" | "skip" | "done";

/** The part of the motion after which the warm glass covers the window (unfold.css `mu-drop`). */
const COVERED = .58;
/** The face is drawn this large and scaled down, so it is sharp all the way (`.mu-body` is half of it off its middle). */
const FACE = 64;
/** Half the drop as it is drawn (unfold.css `.mu-drop`), and how far past a box's edges an ellipse goes that covers its corners. */
const DROP = 350, OVER = 1.46;
/** A new page shows itself without the desktop's word after this. */
const WAIT_MS = 400;
const ENDS = ["pointerdown", "keydown", "wheel"] as const;

/** Whether a new page has reason to think that it will unfold, so it does not show the finished window for a moment first. */
function expected(): boolean {
  try { return menubarSession.peek() === menubarUnheard && motionLevel() === "full" && localStorage.getItem(UNFOLD_KEY) === "1" && !!(window as { ipc?: unknown }).ipc; } catch { return false; }
}

const px = (n: number) => `${Math.round(n * 10) / 10}px`;

export function useMenubarUnfold(root: { current: HTMLElement | null }): { phase?: UnfoldPhase; layer: preact.JSX.Element | null } {
  const session = menubarSession.value;
  const layer = useRef<HTMLDivElement>(null);
  const [held, setPhase] = useState<UnfoldPhase | undefined>(() => (expected() ? "wait" : undefined));
  const from = useRef<MenubarUnfold | null>(null);
  const up = useRef(false);
  // Settled while rendering, so the frame in which the window appears is already the first one of the motion.
  let phase = held;
  if (session !== menubarUnheard && session.shown !== up.current) {
    up.current = session.shown;
    from.current = session.shown && motionLevel() === "full" ? session.unfold ?? null : null;
    phase = from.current ? "play" : undefined;
  }
  useLayoutEffect(() => { setPhase(phase); }, [phase]);

  useEffect(() => {
    if (phase !== "wait") return;
    const t = setTimeout(() => setPhase((p) => (p === "wait" ? undefined : p)), WAIT_MS);
    return () => clearTimeout(t);
  }, [phase]);

  // Where the face lands: its place in the head, which another view may move while the glass still covers it.
  useLayoutEffect(() => {
    const el = layer.current, o = from.current;
    if (phase !== "play" || !el || !o) return;
    const w = el.clientWidth || innerWidth, h = el.clientHeight || innerHeight;
    const r = root.current?.querySelector(".mb-head .mb-face")?.getBoundingClientRect();
    const y = (n: number) => px(o.below ? h - n : n);
    const geo: Record<string, string> = {
      x: px(o.x), y0: y(-14), y1: y(28), yf: y(50), x2: px(o.x + (w / 2 - o.x) * .4), y2: y(48), cx: px(w / 2), cy: px(h / 2),
      kx: String(w / 2 * OVER / DROP), ky: String(h / 2 * OVER / DROP),
      fx: px(r ? r.left + r.width / 2 : o.x), fy: r ? px(r.top + r.height / 2) : y(h * .36), k: String((r?.width || 32) / FACE),
    };
    for (const [k, v] of Object.entries(geo)) el.style.setProperty(`--mu-${k}`, v);
    el.toggleAttribute("data-gone", !r);
  });

  useEffect(() => {
    const drop = layer.current?.querySelector(".mu-drop");
    if (phase !== "play" || !drop) return;
    const ms = Number.parseFloat(getComputedStyle(drop).animationDuration) * 1000 || 0;
    // The desktop keeps the window unseen until the first of this is on it. A frame can reach the screen two
    // frames after it was asked for (WebKitGTK).
    let left = 4, frame = 0;
    const next = () => { if (left-- > 0) frame = requestAnimationFrame(next); else menubarUnfolding(); };
    next();
    const covered = setTimeout(menubarUnfolded, ms * COVERED);
    const over = setTimeout(() => setPhase("done"), ms + 60);
    const skip = () => { menubarUnfolded(); setPhase("skip"); };
    for (const e of ENDS) addEventListener(e, skip, { capture: true, passive: true, once: true });
    return () => { cancelAnimationFrame(frame); clearTimeout(covered); clearTimeout(over); for (const e of ENDS) removeEventListener(e, skip, true); };
  }, [phase]);
  useEffect(() => {
    if (phase !== "skip") return;
    const t = setTimeout(() => setPhase("done"), 160);
    return () => clearTimeout(t);
  }, [phase]);

  return {
    phase,
    layer: phase === "play" || phase === "skip" ? (
      <div class="mb-unfold" ref={layer} data-skip={phase === "skip" ? "" : undefined} aria-hidden="true">
        <i class="mu-drop" />
        <div class="mu-x"><div class="mu-y"><div class="mu-body"><MiniFace size={FACE} id="mu" /></div></div></div>
      </div>
    ) : null,
  };
}
