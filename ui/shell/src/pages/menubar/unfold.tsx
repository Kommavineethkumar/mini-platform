// The menu bar window comes out of Mini's icon (lab `labs.unfold`, as Mini's own opening; docs/design/menubar-motion.md): a drop of warm
// glass with Mini's face in it comes out of the icon, grows into the window, and clears while the face takes its place in the head. Its
// shape is unfoldShape.ts, its colours are unfold.css. The desktop decides whether it plays and from where (`unfold` in `menubarShown`); this only plays it, once each
// time the window opens. The window underneath is live from its first frame, and any key, press or scroll ends the motion at once.
// Closed, it goes back into the icon: the same animations, run backwards and faster from wherever they are. Opened again on the way,
// they turn round there. The desktop keeps the window on screen until the page says that it is folded, or for a moment at the most.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { motionLevel } from "@mini/kit";
import { type MenubarUnfold, menubarFolded, menubarFolding, menubarSession, menubarUnheard, menubarUnfolded, menubarUnfolding } from "../../state/desktopBridge";
import { UNFOLD_KEY } from "../../state/unfold";
import { MiniFace } from "./MiniFace";
import { FACE, FOLD_RATE, LANDED, LENGTH, PARTS, unfoldFrames } from "./unfoldShape";
import "./unfold.css";

/** `wait`: a new page that has not heard from the desktop yet; `play`; `skip`: the person did something; `done`: open, all still;
 *  `fold`: it closes; `folded`: closed, with nothing of it to see until the desktop opens it again. */
export type UnfoldPhase = "wait" | "play" | "skip" | "done" | "fold" | "folded";

/** A new page shows itself without the desktop's word after this. */
const WAIT_MS = 400;
const ENDS = ["pointerdown", "keydown", "wheel"] as const;

/** Whether a new page has reason to think that it will unfold, so it does not show the finished window for a moment first. */
function expected(): boolean {
  try { return menubarSession.peek() === menubarUnheard && motionLevel() === "full" && localStorage.getItem(UNFOLD_KEY) === "1" && !!(window as { ipc?: unknown }).ipc; } catch { return false; }
}

/** The motion's clock here, in ms: a token, so a theme's tempo and the motion setting have their say, and the moment it waits before. */
function clockOf(layer: Element): { duration: number; delay: number } {
  const part = layer.querySelector(".mu-p"), css = part && getComputedStyle(part);
  const ms = (v?: string | null) => (Number.parseFloat(v ?? "") || 0) * 1000;
  return { duration: ms(css?.animationDuration), delay: ms(css?.animationDelay) };
}

/** The styles' own animations of the motion: in its layer, on the window under it and on the face in the head. The rows' and Mini's
 *  own (a blink, a breath) are not part of it. */
function styled(layer: Element, root: Element | null): Animation[] {
  const all = [layer, root].flatMap((el) => el?.getAnimations?.({ subtree: true }) ?? []);
  return all.filter((a) => (a as CSSAnimation).animationName?.startsWith("mu-"));
}

export function useMenubarUnfold(root: { current: HTMLElement | null }): { phase?: UnfoldPhase; layer: preact.JSX.Element | null; /** It is seen to open right now. */ opening: { current: boolean } } {
  const session = menubarSession.value;
  const layer = useRef<HTMLDivElement>(null);
  const [held, setPhase] = useState<UnfoldPhase | undefined>(() => (expected() ? "wait" : undefined));
  const from = useRef<MenubarUnfold | null>(null);
  const up = useRef(false);
  const opening = useRef(false);
  // Settled while rendering, so the frame in which the window appears is already the first one of the motion.
  let phase = held;
  if (session !== menubarUnheard && session.shown !== up.current) {
    up.current = session.shown;
    from.current = motionLevel() === "full" ? session.unfold ?? null : null;
    phase = !from.current ? undefined : session.shown ? "play" : "fold";
  }
  if (phase !== "play" && phase !== "fold") opening.current = false;
  useLayoutEffect(() => { setPhase(phase); }, [phase]);
  // The desktop waits for a motion that does not play here (less motion was asked for a moment ago): it need not.
  useEffect(() => { if (!session.shown && session.unfold && phase !== "fold" && phase !== "folded") menubarFolded(); }, [session]);

  useEffect(() => {
    if (phase !== "wait") return;
    const t = setTimeout(() => setPhase((p) => (p === "wait" ? undefined : p)), WAIT_MS);
    return () => clearTimeout(t);
  }, [phase]);

  // Everything that moves is one set of animations that start together and run apart from the page, which is busy when it is new.
  const moving = useRef<{ key: string; all: Animation[] }>({ key: "", all: [] });
  const seen = phase === "play" || phase === "fold";
  // The clock when the motion turns round, in ms from its start; and whether it runs from there or anew.
  const turned = useRef<{ phase?: UnfoldPhase; at: number }>({ at: 0 });
  useLayoutEffect(() => {
    const el = layer.current;
    if (!seen || !el) return;
    const place = () => {
      const o = from.current;
      if (!o) return;
      const w = el.clientWidth || innerWidth, h = el.clientHeight || innerHeight;
      const at = root.current?.querySelector(".mb-head .mb-face")?.getBoundingClientRect();
      const r = Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) || 12;
      const geo = { w, h, x: o.x, below: o.below, r, face: at ? { x: at.left + at.width / 2, y: at.top + at.height / 2, size: at.width || 32 } : null };
      el.toggleAttribute("data-gone", !at);
      const key = JSON.stringify(geo);
      if (key === moving.current.key) return;
      // The window got another size on the way, or its head another view: the same moment of the new course.
      const now = moving.current.all[0]?.currentTime ?? 0;
      for (const a of moving.current.all) a.cancel();
      const clock = clockOf(el), all: Animation[] = [];
      for (const [part, frames] of Object.entries(unfoldFrames(geo))) {
        const node = el.querySelector<HTMLElement>(`[data-p="${part}"]`);
        if (part === "drop" && node) node.style.transformOrigin = `${Math.min(w - r, Math.max(r, o.x))}px ${o.below ? h - r : r}px`;
        const a = node?.animate?.(frames, { ...clock, easing: "linear", fill: "both" });
        if (a) { if (now) a.currentTime = now; if (turned.current.phase === "fold" && moving.current.all.length) a.playbackRate = -FOLD_RATE; all.push(a); }
      }
      moving.current = { key, all };
    };
    place();
    if (turned.current.phase !== phase) {
      const { duration, delay } = clockOf(el), end = delay + duration, was = turned.current.phase;
      const midway = moving.current.all[0]?.currentTime;
      // Out of its icon or back into it: from the place it has got to, or from the start of that way.
      const at = was === undefined ? (phase === "fold" ? end : 0) : Math.min(end, Math.max(0, Number(midway ?? 0)));
      turned.current = { phase, at };
      if (phase === "fold" || was !== undefined) {
        for (const a of [...moving.current.all, ...styled(el, root.current)]) {
          a.currentTime = at;
          a.playbackRate = phase === "fold" ? -FOLD_RATE : 1;
          a.play();
        }
      }
    }
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [phase, session]);
  useLayoutEffect(() => {
    if (seen || phase === "folded") return;
    turned.current = { at: 0 };
    if (phase !== "skip") moving.current = { key: "", all: [] };
  }, [phase]);

  useEffect(() => {
    if (phase !== "play" || !layer.current) return;
    const { duration, delay } = clockOf(layer.current), at = turned.current.at;
    // The desktop keeps the window unseen until the first of this is on it. A frame can reach the screen two
    // frames after it was asked for (WebKitGTK).
    let left = 4, frame = 0;
    const next = () => { if (left-- > 0) frame = requestAnimationFrame(next); else { opening.current = true; menubarUnfolding(); } };
    next();
    const covered = setTimeout(menubarUnfolded, Math.max(0, delay + duration * LANDED / LENGTH - at));
    const over = setTimeout(() => setPhase("done"), delay + duration + 60 - at);
    const skip = () => { menubarUnfolded(); setPhase("skip"); };
    for (const e of ENDS) addEventListener(e, skip, { capture: true, passive: true, once: true });
    return () => { cancelAnimationFrame(frame); clearTimeout(covered); clearTimeout(over); for (const e of ENDS) removeEventListener(e, skip, true); };
  }, [phase]);
  // Back into the icon. What the desktop draws behind the page goes once the glass covers the window, and the window itself at the end.
  useEffect(() => {
    if (phase !== "fold" || !layer.current) return;
    opening.current = true;
    const { duration, delay } = clockOf(layer.current), at = turned.current.at;
    const covered = setTimeout(menubarFolding, Math.max(0, at - delay - duration * LANDED / LENGTH) / FOLD_RATE);
    const over = setTimeout(() => { menubarFolded(); setPhase("folded"); }, Math.max(0, at - delay) / FOLD_RATE);
    return () => { clearTimeout(covered); clearTimeout(over); };
  }, [phase]);
  useEffect(() => {
    if (phase !== "skip") return;
    const t = setTimeout(() => setPhase("done"), 160);
    return () => clearTimeout(t);
  }, [phase]);

  return {
    phase,
    opening,
    layer: seen || phase === "skip" || phase === "folded" ? (
      <div class="mb-unfold" ref={layer} data-skip={phase === "skip" ? "" : undefined} aria-hidden="true">
        <div class="mu-glass">
          <div class="mu-drop" data-p="drop">
            {PARTS.map((p) => <i class="mu-p" data-p={p} key={p} />)}
            <i class="mu-light" data-p="light" />
          </div>
        </div>
        <div class="mu-face" data-p="face"><div class="mu-body"><MiniFace size={FACE} id="mu" /></div></div>
      </div>
    ) : null,
  };
}
