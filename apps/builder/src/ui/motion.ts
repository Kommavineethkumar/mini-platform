// Builder's own motion, built on the kit's (docs/design/design-system/motion.md), after the Agent's (apps/agent/src/ui/motion.ts):
// what the person did settles, what Builder does by itself is only shown in place, and text that is being read never moves. So
// everything here that travels or settles answers a press (`personActed`). Two things happen by themselves and stay where they
// are: a finished step's tick pops in its own box, and the first version of an app fades in where the wait for it stood.
import { arrive, FEEDBACK_MS, motionLevel, personActed, SETTLE_SM, settle, type SettleOptions, useLeaving } from "@mini/kit";
import { toMs } from "@mini/kit/src/ms";
import type { RefCallback, RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import "./motion.css";

/** Whether a made app that Builder shows may move (buildAppDoc's `motion`): Mini's own setting, and the computer's where Mini follows it. */
export const motionNow = (): "full" | "reduced" => (motionLevel() === "full" ? "full" : "reduced");

/**
 * `useSettle` for something that can also change by itself (a change ends, the next one in line starts): it settles when the
 * change answers a press, and is simply there when it does not. Nothing plays on the first render.
 */
export function useActedSettle(ref: RefObject<HTMLElement | null>, key: unknown, opts: SettleOptions = SETTLE_SM): void {
  const last = useRef(key);
  useLayoutEffect(() => {
    if (Object.is(last.current, key)) return;
    last.current = key;
    if (ref.current && personActed()) settle(ref.current, opts);
  }, [key]);
}

/**
 * Builder's screens (Start, an app's working screen, the studio) and what one of them shows (a studio page, the chat or the app
 * in a narrow window): the largest thing that was replaced settles, and nothing inside it does so as well.
 */
export function useScreens(screen: RefObject<HTMLElement | null>, shown: string, part: RefObject<HTMLElement | null>, inside: string): void {
  const last = useRef({ shown, inside });
  useLayoutEffect(() => {
    const was = last.current;
    last.current = { shown, inside };
    if (!personActed()) return;
    if (was.shown !== shown) { if (screen.current) settle(screen.current, SETTLE_SM); return; }
    // The box to describe a draft in stands over every page of the studio: it stays, and what is under it settles.
    if (was.inside !== inside) for (const el of part.current?.children ?? []) if (!el.classList.contains("draftbar")) settle(el as HTMLElement, SETTLE_SM);
  }, [shown, inside]);
}

/** Which of the steps before `at` were finished while the list was on screen: their ticks pop. One that was done when the list opened is not one. */
export function useTicked(at: number): (i: number) => boolean {
  const from = useRef(at);
  return (i) => i >= from.current && i < at;
}

/** How long the first look at an app may wait for its page: after this it is shown as it is. */
const FIRST_LOOK_MS = 800;

/**
 * For the stage while the first version of an app is made. When the app takes its place, by itself and after a wait, the page of the
 * app fades in where it stands. The kit's `useHandover` would fade the empty frame, and the page in it would still arrive in one
 * frame a moment later; so the frame is held clear until its page has loaded, and never longer than FIRST_LOOK_MS. Until then the
 * stage keeps the ground that the wait stood on, so that nothing darkens in between.
 */
export function useFirstLook(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const from = performance.now(), wait = ref.current, stage = wait?.parentElement;
    return () => {
      if (!stage || !wait || performance.now() - from < FEEDBACK_MS.reveal) return;
      const ground = getComputedStyle(wait).backgroundColor;
      // The render that takes the wait away is still going; what replaces it is on the page once it ends, before a paint.
      queueMicrotask(() => {
        const frame = stage.isConnected ? stage.querySelector("iframe") : null;
        if (!frame || typeof frame.animate !== "function" || motionLevel() === "off" || document.visibilityState === "hidden") return;
        const held = frame.animate([{ opacity: 0 }, { opacity: 0 }], { duration: FIRST_LOOK_MS });
        // Letting go early is meant: the promise for its end says "cancelled", which is no error.
        held.finished?.catch(() => {});
        frame.parentElement?.animate([{ backgroundColor: ground }, { backgroundColor: ground }], { duration: 2 * FIRST_LOOK_MS });
        frame.addEventListener("load", () => { if (held.playState === "running") { held.finish(); arrive(frame); } }, { once: true });
      });
    };
  }, []);
}

/**
 * The live app shown at another size. The app is at its new width at once, so it can be used from the first frame; an empty sheet
 * behind it draws the ground from the old size to the new, and the app, which laid itself out again, fades in on it. The old size
 * is read in the render that changes `size`, while it is still on the page.
 */
export function useStageSize(frame: RefObject<HTMLElement | null>, size: string): void {
  const last = useRef(size), was = useRef<DOMRect | null>(null);
  if (size !== last.current && !was.current && frame.current && personActed()) was.current = frame.current.getBoundingClientRect();
  useLayoutEffect(() => {
    last.current = size;
    const from = was.current, el = frame.current, view = el?.parentElement;
    was.current = null;
    if (!from?.width || !el || !view || typeof el.animate !== "function" || motionLevel() === "off" || document.visibilityState === "hidden") return;
    const to = el.getBoundingClientRect(), box = view.getBoundingClientRect();
    if (!to.width || !to.height || (Math.abs(to.width - from.width) < 1 && Math.abs(to.height - from.height) < 1)) return;
    arrive(el);
    if (motionLevel() !== "full") return;
    const sheet = document.createElement("div");
    sheet.className = "bd-stage-sheet";
    sheet.setAttribute("aria-hidden", "true");
    Object.assign(sheet.style, { left: `${to.left - box.left - view.clientLeft}px`, top: `${to.top - box.top - view.clientTop}px`, width: `${to.width}px`, height: `${to.height}px` });
    view.insertBefore(sheet, el);
    const cs = getComputedStyle(el), duration = toMs(cs.getPropertyValue("--dur-settle"), 320);
    const how = { duration, easing: cs.getPropertyValue("--ease-settle").trim() || "ease-out" };
    const run = sheet.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})` }, { transform: "none" }], how);
    const done = () => { clearTimeout(late); sheet.remove(); };
    const late = setTimeout(done, duration + 200);
    run.onfinish = run.oncancel = done;
  }, [size]);
}

/**
 * The line between the version before and now, when a press puts it somewhere else: it travels there, and the earlier version is
 * uncovered with it. Returns what moves it: from `from` percent to where it is drawn now. The hand takes over at once.
 */
export function useCompareGlide(before: RefObject<HTMLElement | null>, line: RefObject<HTMLElement | null>): { glide: (from: number, to: number) => void; stop: () => void } {
  const runs = useRef<Animation[]>([]);
  const stop = () => {
    // Letting go early is meant: the promise for the end says "cancelled", which is no error.
    for (const r of runs.current) { r.finished?.catch(() => {}); r.cancel(); }
    runs.current = [];
  };
  const glide = (from: number, to: number) => {
    const app = before.current, bar = line.current;
    stop();
    if (!app || !bar || from === to || typeof bar.animate !== "function" || motionLevel() !== "full" || !personActed()) return;
    const cs = getComputedStyle(bar), width = app.getBoundingClientRect().width;
    const how = { duration: toMs(cs.getPropertyValue("--dur-settle"), 320), easing: cs.getPropertyValue("--ease-settle").trim() || "ease-out" };
    runs.current = [
      app.animate([{ clipPath: `inset(0 ${100 - from}% 0 0)` }, { clipPath: `inset(0 ${100 - to}% 0 0)` }], how),
      bar.animate([{ transform: `translateX(${((from - to) / 100) * width}px)` }, { transform: "none" }], how),
    ];
  };
  return { glide, stop };
}

/**
 * The ref of a panel beside the live app (Fields, Screens, the sketch). Closed, it is gone at once and the app takes its room; a
 * picture of it, held where it stood, slides back to its edge and fades.
 */
export function usePanelLeaves<T extends HTMLElement>(ref?: { current: T | null }): RefCallback<T> {
  const leaves = useLeaving<T>(ref), cb = useRef<RefCallback<T> | null>(null);
  cb.current ??= (el) => {
    const gone = leaves(el);
    return () => {
      const from = el?.offsetParent;
      if (el && from) {
        const at = el.getBoundingClientRect(), to = from.getBoundingClientRect();
        Object.assign(el.style, {
          position: "absolute", inset: "auto", margin: "0", maxWidth: "none",
          left: `${at.left - to.left - from.clientLeft}px`, top: `${at.top - to.top - from.clientTop}px`, width: `${at.width}px`, height: `${at.height}px`,
        });
      }
      if (typeof gone === "function") gone();
    };
  };
  return cb.current;
}
