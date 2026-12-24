// Builder's own motion, built on the kit's (docs/design/design-system/motion.md), after the Agent's (apps/agent/src/ui/motion.ts):
// what the person did settles, what Builder does by itself is only shown in place, and text that is being read never moves. So
// everything here that travels or settles answers a press (`personActed`). Two things happen by themselves and stay where they
// are: a finished step's tick pops in its own box, and the first version of an app fades in where the wait for it stood.
import { afterUnfold, arrive, beforeUnfold, FEEDBACK_MS, motionLevel, personActed, SETTLE_SM, settle, type SettleOptions, type Unfold } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import "./motion.css";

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

/**
 * For folds a component draws itself, as many as it has. Call what this returns when a heading is pressed, before the state
 * changes: with the fold's root (its heading first), whether it is open now, and which of its parts open (a selector inside the
 * root; everything after the heading when left out).
 */
export function useFolds(): (root: HTMLElement | null | undefined, open: boolean, parts?: string) => void {
  const pressed = useRef<{ was: Unfold; parts?: string } | null>(null);
  // Every render: the one that follows the press is the one that opened or closed the fold.
  useLayoutEffect(() => {
    const p = pressed.current;
    if (!p) return;
    pressed.current = null;
    const { fold, open } = p.was;
    const opened = p.parts ? [...fold.querySelectorAll<HTMLElement>(p.parts)] : [...fold.children].slice(1) as HTMLElement[];
    afterUnfold({ ...p.was, open: !open }, opened);
  });
  return (root, open, parts) => {
    const was = root ? beforeUnfold(root, open) : null;
    pressed.current = was ? { was, ...(parts ? { parts } : {}) } : null;
  };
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
