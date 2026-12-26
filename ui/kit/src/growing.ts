// A text box as tall as what is written in it, and what it says near its limit (TextArea). It used to stay four lines tall however
// much was typed, so a longer text was read through a slot. It opens at its own number of rows, grows line by line with the words, and
// scrolls once it is a good part of the window (controls.css, `textarea.inp:where([data-grows])`).
import type { RefObject } from "preact";
import { useLayoutEffect } from "preact/hooks";

let grows: boolean | undefined;
/** The engine sizes a field by its content itself (Safari 26.2, WebKitGTK 2.50, Chromium 123). */
const byItself = (): boolean => (grows ??= typeof CSS === "undefined" || typeof CSS.supports !== "function" || CSS.supports("field-sizing", "content"));

/** Where the engine does not, the height is written after each change. The least and most stay with the stylesheet. */
export function useGrowing(ref: RefObject<HTMLTextAreaElement | null>, value: string, on = true): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el || byItself()) return;
    el.style.height = "auto";
    if (el.scrollHeight) el.style.height = `${el.scrollHeight}px`;
  }, [value, on]);
}

export const NO_ROOM = "No room left";

/** What to say beside a box that takes `max` characters and holds `value`: nothing until the last tenth (10 to 100 characters). */
export function lettersLeft(value: string, max: number | undefined): string {
  if (max === undefined || !(max > 0)) return "";
  const left = max - value.length;
  if (left <= 0) return NO_ROOM;
  return left <= Math.min(100, Math.max(10, Math.round(max / 10))) ? `${left} ${left === 1 ? "character" : "characters"} left` : "";
}
