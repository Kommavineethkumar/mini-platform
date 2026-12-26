// Notes' own motion, on the kit's (docs/design/design-system/motion.md). History opened above the text and the rest of the tags opened
// above the list use the kit's `useMakesRoom` where they are drawn. Everything answers a press: the text never moves while someone
// types in it.
import { SETTLE_SM, arrive, personActed, settle } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { Mode, Ref } from "./types";

/** Write, Split and Preview: the page settles in when it was not on screen, and the text to write in fades in where it stands. What was there stays as it is. */
export function useModeSettle(mode: Mode, text: Ref<HTMLElement | null>, page: Ref<HTMLElement | null>): void {
  const last = useRef(mode);
  useLayoutEffect(() => {
    const was = last.current;
    last.current = mode;
    if (was === mode || !personActed()) return;
    if (was === "write" && page.current) settle(page.current, SETTLE_SM);
    else if (was === "preview" && text.current) arrive(text.current);
  }, [mode]);
}

/** A panel that a press opened beside the text settles as it comes. One that a teammate's link opens is simply there. */
export function useOpened(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => { if (ref.current && personActed()) settle(ref.current, SETTLE_SM); }, []);
}

/**
 * A press replaced what a page shows: another tag, the other view. It settles, the small step. `parts` finds what was replaced inside
 * `ref`, and one that matches `fade` only fades in where it stands (lines that are drawn by measuring would come out askew under a scale).
 */
export function useSwapped(ref: RefObject<HTMLElement | null>, key: string, parts: string, fade?: string): void {
  const last = useRef(key);
  useLayoutEffect(() => {
    if (last.current === key) return;
    last.current = key;
    if (!personActed()) return;
    for (const el of ref.current?.querySelectorAll<HTMLElement>(parts) ?? []) { if (fade && el.matches(fade)) arrive(el); else settle(el, SETTLE_SM); }
  }, [key]);
}

/**
 * For `useMakesRoom` over something that is read a moment after its page opened: what the read brings is simply there. `state` says
 * what is shown, and a change of it counts only from `asked` on, the person's own press here.
 */
export function useSinceAsked(state: string, asked: boolean): string {
  const base = useRef(state);
  if (!asked) base.current = state;
  return state === base.current ? "" : state;
}

/** A press in this note brought something beside its text ("1 ticked", after the first tick): it fades in where it stands. What comes with another note, a new `visit`, is simply there. */
export function useBrought(page: RefObject<HTMLElement | null>, selector: string, there: boolean, visit: number): void {
  const last = useRef({ there, visit });
  useLayoutEffect(() => {
    const was = last.current;
    last.current = { there, visit };
    const el = there && !was.there && was.visit === visit && personActed() ? page.current?.querySelector<HTMLElement>(selector) : null;
    if (el) arrive(el);
  }, [there, visit]);
}
