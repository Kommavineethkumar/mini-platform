// Split: the pane that is scrolled takes the other one along, so what is read in the preview is what is written beside it. The pane
// the person is at leads (the pointer over it, or the keyboard in it) and only the other one moves, so typing never moves the text.
import { useEffect, useRef } from "preact/hooks";
import { blockTops, lineTops } from "../placeView";
import type { Ref } from "./types";

/** The same places in two panes, `a` and `b`, from the top of each, both going up. */
export interface Places { a: number[]; b: number[] }

/** The place in the other pane that `at` stands for: between two known places it is as far along in both. */
export function across(from: readonly number[], to: readonly number[], at: number): number {
  let low = 0, high = from.length - 1;
  while (high - low > 1) { const mid = (low + high) >> 1; if ((from[mid] ?? 0) <= at) low = mid; else high = mid; }
  const a0 = from[low] ?? 0, a1 = from[high] ?? a0, b0 = to[low] ?? 0, b1 = to[high] ?? b0;
  return a1 > a0 ? b0 + ((b1 - b0) * (at - a0)) / (a1 - a0) : b0;
}

interface Pane { top: number; seen: number; high: number }
/**
 * How far down the other pane goes. The panes meet on a line that is at the top edge at the start of the note and at the bottom edge at
 * its end, so both reach their ends together, however much longer one of them is.
 */
export function followTop(led: Pane, other: Pick<Pane, "seen" | "high">, from: readonly number[], to: readonly number[]): number {
  const most = led.high - led.seen, room = other.high - other.seen;
  if (most <= 0 || room <= 0) return 0;
  const y = led.top + (led.top / most) * led.seen;
  return Math.max(0, Math.min(room, (across(from, to, y) * room) / other.high));
}

const paneOf = (el: HTMLElement): Pane => ({ top: el.scrollTop, seen: el.clientHeight, high: el.scrollHeight });

function measure(ta: HTMLTextAreaElement, preview: HTMLElement): Places {
  const a = [0], b = [0], blocks = blockTops(preview), tops = lineTops(ta, blocks.map((x) => x.line));
  blocks.forEach((x, i) => {
    const y = tops[i] ?? 0;
    if (y > (a[a.length - 1] ?? 0) && x.top > (b[b.length - 1] ?? 0) && y < ta.scrollHeight && x.top < preview.scrollHeight) { a.push(y); b.push(x.top); }
  });
  a.push(ta.scrollHeight);
  b.push(preview.scrollHeight);
  return { a, b };
}

/** `on`: both panes show. `note`: which one. `text` is what the preview draws, which follows the text box a moment later. */
export function useSplitScroll({ on, note, text, taRef, previewRef }: { on: boolean; note: string; text: string; taRef: Ref<HTMLTextAreaElement | null>; previewRef: Ref<HTMLElement | null> }): void {
  const now = useRef({ text });
  now.current.text = text;
  const follow = useRef<() => void>(() => {});
  useEffect(() => {
    const ta = taRef.current, preview = previewRef.current;
    if (!on || !ta || !preview) return;
    let lead: HTMLElement | null = null, frame = 0;
    let kept: { is: string; places: Places } | null = null;
    const places = (): Places => {
      // Measured once for a text and a size: a picture that comes, a fold or a wider pane measures again.
      const is = `${ta.clientWidth} ${ta.scrollHeight} ${preview.clientWidth} ${preview.scrollHeight}`;
      if (!kept || kept.is !== is || drawn !== now.current.text) { kept = { is, places: measure(ta, preview) }; drawn = now.current.text; }
      return kept.places;
    };
    let drawn = "";
    const go = () => {
      frame = 0;
      if (!lead || ta.value !== now.current.text) return;
      const { a, b } = places(), text = lead === ta;
      const to = text ? followTop(paneOf(ta), paneOf(preview), a, b) : followTop(paneOf(preview), paneOf(ta), b, a);
      const other = text ? preview : ta;
      if (Math.abs(other.scrollTop - to) >= 1) other.scrollTop = to;
    };
    follow.current = () => { if (lead === ta && !frame) frame = requestAnimationFrame(go); };
    const scrolled = (e: Event) => { if (e.target === lead && !frame) frame = requestAnimationFrame(go); };
    const at = (e: Event) => { lead = e.currentTarget as HTMLElement; };
    const panes = [ta, preview], ways = ["pointermove", "pointerdown", "wheel", "touchstart", "keydown"] as const;
    for (const el of panes) { el.addEventListener("scroll", scrolled, { passive: true }); for (const w of ways) el.addEventListener(w, at, { passive: true }); }
    return () => {
      if (frame) cancelAnimationFrame(frame);
      follow.current = () => {};
      for (const el of panes) { el.removeEventListener("scroll", scrolled); for (const w of ways) el.removeEventListener(w, at); }
    };
  }, [on, note]);
  // What is typed at the end moves the text up: the preview goes along once it has drawn it.
  useEffect(() => follow.current(), [text]);
}
