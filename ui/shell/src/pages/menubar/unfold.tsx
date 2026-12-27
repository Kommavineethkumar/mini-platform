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
import { MiniFace, type MiniMood } from "./MiniFace";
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

/** The motion's clock here, in ms: a token, so a theme's tempo and the motion setting have their say, and any hold delay. */
function clockOf(layer: Element): { duration: number; delay: number } {
  const ms = (v?: string | null) => (Number.parseFloat(v ?? "") || 0) * 1000;
  for (const sel of [".mu-glass", ".mu-p"]) {
    const node = layer.querySelector(sel), css = node && getComputedStyle(node);
    const duration = ms(css?.animationDuration);
    if (duration > 0) return { duration, delay: ms(css?.animationDelay) };
  }
  return { duration: 0, delay: 0 };
}

/** The styles' own animations of the motion: in its layer, on the window under it and on the face in the head. The rows' and Mini's
 *  own (a blink, a breath) are not part of it. */
function styled(layer: Element, root: Element | null): Animation[] {
  const all = [layer, root].flatMap((el) => el?.getAnimations?.({ subtree: true }) ?? []);
  return all.filter((a) => (a as CSSAnimation).animationName?.startsWith("mu-"));
}

export function useMenubarUnfold(
  root: { current: HTMLElement | null },
  opts?: { mood?: MiniMood; viewKey?: string },
): { phase?: UnfoldPhase; layer: preact.JSX.Element | null; /** It is seen to open right now. */ opening: { current: boolean } } {
  const mood = opts?.mood ?? "idle";
  const viewKey = opts?.viewKey ?? "";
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
  // The clock when the motion starts or turns round, in ms from its start; `hold` keeps fresh openings at t=0 until unveiled.
  const turned = useRef<{ phase?: UnfoldPhase; at: number; hold: boolean }>({ at: 0, hold: false });
  useLayoutEffect(() => {
    const el = layer.current;
    if (!seen || !el) return;
    const setHold = (on: boolean) => {
      el.toggleAttribute("data-hold", on);
      root.current?.toggleAttribute("data-hold", on);
    };
    const place = () => {
      const o = from.current;
      if (!o) return;
      const er = el.getBoundingClientRect();
      const w = el.clientWidth || er.width || innerWidth, h = el.clientHeight || er.height || innerHeight;
      const at = root.current?.querySelector(".mb-head .mb-face")?.getBoundingClientRect();
      const r = Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) || 12;
      const ox = er.width > 0 ? er.left : 0, oy = er.height > 0 ? er.top : 0;
      const geo = { w, h, x: o.x, below: o.below, r, face: at ? { x: at.left - ox + at.width / 2, y: at.top - oy + at.height / 2, size: at.width || 32 } : null };
      el.toggleAttribute("data-gone", !at);
      const key = JSON.stringify(geo);
      if (key === moving.current.key) return;
      // The window got another size on the way, or its head another view: the same moment of the new course.
      const had = moving.current.all.length > 0;
      const now = moving.current.all[0]?.currentTime ?? 0;
      for (const a of moving.current.all) a.cancel();
      const clock = clockOf(el), all: Animation[] = [];
      for (const [part, frames] of Object.entries(unfoldFrames(geo))) {
        const node = el.querySelector<HTMLElement>(`[data-p="${part}"]`);
        if (part === "drop" && node) node.style.transformOrigin = `${Math.min(w - r, Math.max(r, o.x))}px ${o.below ? h : 0}px`;
        const a = node?.animate?.(frames, { ...clock, easing: "linear", fill: "both" });
        if (a) {
          if (had && turned.current.hold) { a.currentTime = 0; a.pause?.(); }
          else if (now) a.currentTime = now;
          if (turned.current.phase === "fold" && had) a.playbackRate = -FOLD_RATE;
          all.push(a);
        }
      }
      moving.current = { key, all };
    };
    place();
    if (turned.current.phase !== phase) {
      const { duration, delay } = clockOf(el), end = delay + duration, was = turned.current.phase;
      const midway = moving.current.all[0]?.currentTime;
      // Out of its icon or back into it: from the place it has got to, or from the start of that way.
      const at = was === undefined ? (phase === "fold" ? end : 0) : Math.min(end, Math.max(0, Number(midway ?? 0)));
      const hold = phase === "play" && was === undefined;
      turned.current = { phase, at, hold };
      setHold(hold);
      // Ensure styles on the sibling popover (.mb-pop) are resolved before querying its CSS animations.
      void root.current?.offsetWidth;
      if (hold) {
        for (const a of [...moving.current.all, ...styled(el, root.current)]) {
          a.currentTime = 0;
          a.pause?.();
        }
      } else if (phase === "fold" || was !== undefined) {
        for (const a of [...moving.current.all, ...styled(el, root.current)]) {
          a.currentTime = at;
          a.playbackRate = phase === "fold" ? -FOLD_RATE : 1;
          a.play?.();
        }
      }
    }
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [phase, session, viewKey]);
  useLayoutEffect(() => {
    if (seen) return;
    root.current?.removeAttribute("data-hold");
    if (phase === "folded") return;
    turned.current = { at: 0, hold: false };
    if (phase !== "skip") moving.current = { key: "", all: [] };
  }, [phase]);

  useEffect(() => {
    if (phase !== "play" || !layer.current) return;
    const el = layer.current;
    const { duration, delay } = clockOf(el), at = turned.current.at;
    let frame = 0;
    let covered: ReturnType<typeof setTimeout> | undefined;
    let over: ReturnType<typeof setTimeout> | undefined;
    const startTimers = (fromAt: number) => {
      covered = setTimeout(menubarUnfolded, Math.max(0, delay + duration * LANDED / LENGTH - fromAt));
      over = setTimeout(() => setPhase("done"), Math.max(0, delay + duration + 40 - fromAt));
    };
    const releaseHold = () => {
      el.removeAttribute("data-hold");
      root.current?.removeAttribute("data-hold");
      turned.current.hold = false;
    };
    if (turned.current.hold) {
      // Paint two clean frames at t=0 while veiled (erasing the previous open's pixels), unveil the window, then start
      // every WAAPI and CSS animation together on the next frame so the first visible frame is always t=0.
      let step = 0;
      const next = () => {
        step += 1;
        if (step < 2) {
          frame = requestAnimationFrame(next);
        } else if (step === 2) {
          opening.current = true;
          menubarUnfolding();
          frame = requestAnimationFrame(next);
        } else {
          releaseHold();
          void root.current?.offsetWidth;
          for (const a of [...moving.current.all, ...styled(el, root.current)]) {
            a.currentTime = 0;
            a.playbackRate = 1;
            a.play?.();
          }
          startTimers(0);
        }
      };
      frame = requestAnimationFrame(next);
    } else {
      opening.current = true;
      startTimers(at);
    }
    const skip = () => { releaseHold(); menubarUnfolded(); setPhase("skip"); };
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
      <div class="mb-unfold" ref={layer} data-skip={phase === "skip" ? "" : undefined} data-folded={phase === "folded" ? "" : undefined} aria-hidden="true">
        <div class="mu-glass">
          <div class="mu-drop" data-p="drop">
            {PARTS.map((p) => <i class="mu-p" data-p={p} key={p} />)}
            <i class="mu-light" data-p="light" />
          </div>
        </div>
        <div class="mu-face" data-p="face"><div class="mu-body"><MiniFace mood={mood} size={FACE} id="mu" /></div></div>
      </div>
    ) : null,
  };
}
