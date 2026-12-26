// The Editor's own motion, on the kit's blocks (docs/design/design-system/motion.md). Nothing here moves the text under the caret,
// waits for anything or runs while someone types: a press on a folder, on a file or on another view of it is answered, and that is all.
import { SETTLE_SM, afterUnfold, arrive, beforeUnfold, motionLevel, personActed, settle, useExit, type Unfold } from "@mini/kit";
import { toMs } from "@mini/kit/src/ms";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/**
 * A folder of the tree that the person opened or closed: its files drop in and the rows under it slide the distance they were pushed.
 * Read for the first time it changes twice, once to a spinner and once to its files, and the second carries on from the first.
 * `state` tells what a folder shows now ("" is closed). Call what this returns with the folder's path when it is pressed.
 */
export function useFolds(tree: RefObject<HTMLElement | null>, state: (path: string) => string): (path: string) => void {
  const pressed = useRef<{ path: string; was: string } | null>(null);
  const before = useRef<Unfold | null>(null);
  const now = pressed.current ? state(pressed.current.path) : "";
  if (pressed.current && now !== pressed.current.was && !before.current) {
    const { path, was } = pressed.current;
    const row = [...tree.current?.querySelectorAll<HTMLElement>("[data-path]") ?? []].find((el) => el.dataset.path === path);
    if (row?.parentElement) before.current = beforeUnfold(row.parentElement, !!was);
  }
  useLayoutEffect(() => {
    if (pressed.current) pressed.current.was = now;
    const was = before.current;
    before.current = null;
    if (was) afterUnfold({ ...was, open: !!now }, now ? [...was.fold.children].slice(1) as HTMLElement[] : []);
  });
  return (path) => { pressed.current = { path, was: state(path) }; };
}

/**
 * Another file, or another view of it. Text to write in fades in where it stands (the code view measures itself, as
 * a table does, and a scale would mislead it); a page drawn from it (Preview, Compare) settles. `file` is empty while none is open.
 */
export function useFileShown(body: RefObject<HTMLElement | null>, text: RefObject<HTMLElement | null>, file: string, view: string): void {
  const last = useRef({ file, view });
  useLayoutEffect(() => {
    const was = last.current;
    last.current = { file, view };
    if (!file || (was.file === file && was.view === view) || !personActed()) return;
    if (view === "edit") { if (text.current) arrive(text.current); return; }
    const page = body.current?.querySelector<HTMLElement>(":scope > .ed-pane");
    if (page) { if (view === "table") arrive(page); else settle(page, SETTLE_SM); }
  }, [file, view]);
}

/**
 * A press replaced what a panel shows: a deleted file's text in place of the list, the change in place of the files. It settles, the
 * small step. `parts` finds what was replaced when that is not the whole of `ref`. A change nobody pressed for moves nothing.
 */
export function useSwapped(ref: RefObject<HTMLElement | null>, key: string, parts?: string): void {
  const last = useRef(key);
  useLayoutEffect(() => {
    if (last.current === key) return;
    last.current = key;
    const box = ref.current;
    if (!box || !personActed()) return;
    for (const el of parts ? box.querySelectorAll<HTMLElement>(parts) : [box]) settle(el, SETTLE_SM);
  }, [key]);
}

/** A view or a panel that a press opened settles as it comes. One that opens by itself (a run that failed) is simply there. */
export function useOpened(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => { if (ref.current && personActed()) settle(ref.current, SETTLE_SM); }, []);
}

/** The tick beside "Saved" pops when the person saved (`saves` counts how often), also when nothing had changed: the answer to Ctrl+S. A save by itself moves nothing. */
export function useSavedTick(app: RefObject<HTMLElement | null>, saves: number): void {
  useLayoutEffect(() => {
    const tick = saves ? app.current?.querySelector<HTMLElement>(".status .sb.saved svg") : null, level = motionLevel();
    if (!tick || typeof tick.animate !== "function" || level === "off") return;
    const cs = getComputedStyle(tick), ms = toMs(cs.getPropertyValue("--dur-slow"), 240);
    tick.animate(level === "reduced" ? [{ opacity: 0.2 }, { opacity: 1 }] : [{ opacity: 0, transform: "scale(.5)" }, { opacity: 1, transform: "none" }],
      { duration: ms, easing: level === "reduced" ? "linear" : cs.getPropertyValue("--ease-pop").trim() || "cubic-bezier(.3,1.2,.5,1)" });
  }, [saves]);
}

/** Drawn inside a bar that lies over the text: when the bar goes, it leaves a fading picture. */
export function Leaves({ bar }: { bar: RefObject<HTMLElement | null> }): null { useExit(bar); return null; }

/** Something the size of a pane that stands `x` px further along than a moment ago slides to its new place. Only the place: what is in it keeps its size. Reduced motion leaves it there. */
export function slideFrom(el: HTMLElement, x: number): void {
  if (typeof el.animate !== "function" || motionLevel() !== "full" || document.visibilityState === "hidden") return;
  const cs = getComputedStyle(el);
  el.animate([{ transform: `translateX(${x}px)` }, { transform: "none" }], { duration: toMs(cs.getPropertyValue("--dur-settle"), 320), easing: cs.getPropertyValue("--ease-settle").trim() || "cubic-bezier(.22,1,.36,1)" });
}
