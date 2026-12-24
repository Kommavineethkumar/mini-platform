// The keys of a hand-made radio group: a row of `<button role="radio" aria-checked>` that `Segmented kind="choice"` cannot draw
// (colour dots, letters on a tile, pills). `role="radiogroup"` promises one Tab stop and arrow keys; this keeps the promise.
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

const RADIO = '[role="radio"]:not(input)';
const own = (group: HTMLElement) => [...group.querySelectorAll<HTMLElement>(RADIO)].filter((r) => r.closest('[role="radiogroup"]') === group && !(r as HTMLButtonElement).disabled);
const chosen = (list: HTMLElement[]) => list.find((r) => r.getAttribute("aria-checked") === "true") ?? list[0];

/** Where a key moves in a group of `count`: Right and Down on, Left and Up back, round at the ends; Home and End to them. */
export function radioStep(key: string, at: number, count: number, rtl = false): number | null {
  if (count <= 0) return null;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  const by = key === "ArrowDown" || key === (rtl ? "ArrowLeft" : "ArrowRight") ? 1 : key === "ArrowUp" || key === (rtl ? "ArrowRight" : "ArrowLeft") ? -1 : 0;
  return by ? (at + by + count) % count : null;
}

/**
 * The group's element. Its children are `role="radio"` buttons that carry `aria-checked`: the chosen one (the first while none is)
 * is the one Tab stop, and an arrow key presses the next one, so their own `onClick`s do the choosing.
 */
export function RadioGroup({ label, labelledBy, class: cls, children }: { label?: string; labelledBy?: string; class?: string; children?: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  // After every draw: the choice may have moved.
  useLayoutEffect(() => {
    if (!ref.current) return;
    const list = own(ref.current), stop = chosen(list);
    for (const r of list) r.tabIndex = r === stop ? 0 : -1;
  });
  return <div ref={ref} role="radiogroup" class={cls} aria-label={label} aria-labelledby={labelledBy} onKeyDown={onRadioKey}>{children}</div>;
}

function onRadioKey(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const group = e.currentTarget as HTMLElement;
  const list = own(group), at = list.findIndex((r) => r.contains(e.target as Node));
  const to = at < 0 ? null : radioStep(e.key, at, list.length, getComputedStyle(group).direction === "rtl");
  const next = to === null ? undefined : list[to];
  if (!next) return;
  e.preventDefault();
  e.stopPropagation();
  next.focus();
  if (to !== at) next.click();
}
