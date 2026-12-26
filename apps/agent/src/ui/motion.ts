// The Agent's own motion, built on the kit's (docs/design/design-system/motion.md). Two rules hold here above the rest:
// text that is being read never moves, and what the agent does by itself is only shown in place. So everything below
// that travels or settles answers a press (`personActed`), and the one thing that does not (a checklist tick) stays in
// its own box.
import { SETTLE_SM, arrive, personActed, reducedMotion, settle, useMakesRoom, type SettleOptions } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** A message this old, or older, was already in the chat: opening it does not play its arrival again. */
export const JUST_SENT_MS = 2000;

/** Whether the message at `at` is the one the person sent a moment ago, and not one read back with an older chat. */
export const justSent = (at: number, now = Date.now()): boolean => now - at < JUST_SENT_MS && now - at > -JUST_SENT_MS;

/** How the chat scrolls to a place somebody asked for: there at once under reduced motion. Asked for in code, "smooth" outweighs the stylesheet that says so. */
export const glide = (): ScrollBehavior => (reducedMotion() ? "auto" : "smooth");

/** The message the person just sent settles into its place in the chat, once. A message read back is simply there. */
export function useSentMotion(ref: RefObject<HTMLElement | null>, at: number): void {
  useLayoutEffect(() => {
    if (ref.current && justSent(at) && personActed()) settle(ref.current);
  }, []);
}

/** What stands under an answer once it is written out: the line with its buttons, what it made and its sources. */
const UNDER = ".run-foot, .run-result, .ag-sources";

/** They fade in where they stand when the answer ended a moment ago (`at`), as the words above them already did. With an older chat they are simply there. */
export function useAnswerEnds(foot: RefObject<HTMLElement | null>, at: number | undefined): void {
  useLayoutEffect(() => {
    if (at === undefined || !justSent(at)) return;
    for (let el: Element | null = foot.current; el instanceof HTMLElement && el.matches(UNDER); el = el.previousElementSibling) arrive(el);
  }, []);
}

/**
 * `useSettle` for something that can also change by itself (another device opens a chat, a run ends): it settles when the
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

/** A panel beside the chat that a press brought up (the chat list, Details): it settles as it mounts, and is simply there when it opened by itself. */
export function useArrive(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => { if (ref.current && personActed()) settle(ref.current, SETTLE_SM); }, []);
}

/**
 * A component that draws one of two things (a message, or the box to edit it): the new one settles in and what is under it slides.
 * The two are different elements, so the room is measured in what holds them, which stays. `drawn` finds the one on the page.
 */
export function useSwapRoom(drawn: () => HTMLElement | null, shows: string, opened?: string): void {
  const holder = useRef<HTMLElement | null>(null);
  useMakesRoom(holder, shows, opened);
  useLayoutEffect(() => { holder.current = drawn()?.parentElement ?? null; });
}

/**
 * A part that is only there while it has something to show (answers, suggestions, what a check found): what a press brings fades in, and what
 * is under it slides the distance it was pushed. Wear it on a box with the class `ag-room`, which is never drawn and so leaves no gap.
 */
export function useRoom(shows: string, opened?: string): RefObject<HTMLDivElement> {
  const ref = useRef<HTMLDivElement>(null);
  useMakesRoom(ref, shows, opened);
  return ref;
}

/**
 * Words that a press put in the message box (a quote, a saved prompt, steps to change first) settle there, so it is seen where
 * they went. `words` counts how often that happened and `beside` says that the box held some already: those only dim.
 * Typing, and words that come back with a chat, are simply there.
 */
export function useWordsLand(ref: RefObject<HTMLElement | null>, words: number, beside: boolean): void {
  useActedSettle(ref, words, beside ? { ...SETTLE_SM, opacity: 0.4 } : SETTLE_SM);
}

/** The same for a box that stays as it is around the words: an answer a teammate gave, filled in on the card by a press. */
export function landWords(el: HTMLElement | null | undefined): void {
  if (el && personActed()) settle(el, { ...SETTLE_SM, opacity: 0.4 });
}

/** Which rows of a checklist became done since `before`: their ticks pop. A row already done when it was first seen is not one. */
export function newlyDone(before: ReadonlyMap<string, string> | undefined, now: ReadonlyMap<string, string>): Set<string> {
  const out = new Set<string>();
  if (before) for (const [k, status] of now) if (status === "done" && before.has(k) && before.get(k) !== "done") out.add(k);
  return out;
}

const ids = new WeakMap<object, string>();
let made = 0;
/** A stable key for a thing that carries no id of its own (an attachment waiting to be sent): the same object, the same key. */
export function keyOf(x: object): string {
  let k = ids.get(x);
  if (!k) { k = `k${++made}`; ids.set(x, k); }
  return k;
}

/**
 * Another chat, or one of the Agent's pages, takes the main column: what the person opened settles into place. A chat
 * that opens by itself (this device follows another) is simply there, and so is one that the message just sent started
 * (`sent`): there the message settles, not the whole thread.
 */
export function useThreadSettle(ref: RefObject<HTMLElement | null>, shown: string | undefined, sent: () => boolean): void {
  const last = useRef(shown);
  useLayoutEffect(() => {
    if (last.current === shown) return;
    last.current = shown;
    if (ref.current && shown && personActed() && !sent()) settle(ref.current, SETTLE_SM);
  }, [shown]);
}

/** `ref` while `rows` holds something, and nothing once it is empty: for a row that goes away with the last thing in it. */
export const whileAny = <T extends HTMLElement>(ref: RefObject<T>, rows: readonly unknown[]): RefObject<T> => (rows.length ? ref : { current: null });
