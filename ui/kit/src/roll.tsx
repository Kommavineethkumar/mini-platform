// A number that changes rolls to its new value, digit by digit, the way an odometer turns: only the characters that changed
// move, sliding in from below when the number went up and from above when it went down, so the eye follows the change
// without the whole figure jumping. Never on first paint, never while the window is hidden. Reduced motion dips the
// changed characters' opacity instead of moving them; motion off does nothing. The text is the number's own text, one
// span per character, so what is read, copied or tested is exactly the value; the animation holds nothing once played and leaves
// nothing behind. Idea from affectUI's Number Ticker pattern (ideas only).
import type { JSX } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { motionLevel } from "./motion";

const FALLBACK_MS = 240;
/** How far, in ems, a changed character travels as it rolls in. */
export const ROLL_EM = 0.6;

function toMs(raw: string, fallback: number): number {
  const m = /^([\d.]+)(ms|s)$/.exec(raw.trim());
  if (!m) return fallback;
  const n = Number(m[1]) * (m[2] === "s" ? 1000 : 1);
  return Number.isFinite(n) ? n : fallback;
}

/** Which way a change rolls: up when the number grew, down when it shrank, up when it cannot tell. */
export function rollWay(before: string, after: string): "up" | "down" {
  const a = Number(before.replace(/[^\d.-]/g, "")), b = Number(after.replace(/[^\d.-]/g, ""));
  return Number.isFinite(a) && Number.isFinite(b) && b < a ? "down" : "up";
}

/**
 * The positions, counted from the right so the units line up, whose character differs between `before` and `after`.
 * A number that gained or lost a digit changes at the new place too.
 */
export function changedFromRight(before: string, after: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < after.length; i++) {
    const a = after[after.length - 1 - i], b = before[before.length - 1 - i];
    if (a !== b) out.push(i);
  }
  return out;
}

/** Roll the changed characters of `el` (its child spans, one per character). Returns the animations played. */
export function roll(el: HTMLElement, before: string, after: string): Animation[] {
  if (typeof document === "undefined" || !el.isConnected) return [];
  const level = motionLevel();
  if (level === "off" || document.visibilityState === "hidden") return [];
  const spans = Array.from(el.children) as HTMLElement[];
  let cs: CSSStyleDeclaration;
  try { cs = getComputedStyle(el); } catch { return []; }
  const token = (name: string) => cs.getPropertyValue(name).trim();
  const way = rollWay(before, after) === "up" ? 1 : -1;
  const played: Animation[] = [];
  changedFromRight(before, after).forEach((fromRight, k) => {
    const span = spans[spans.length - 1 - fromRight];
    if (!span || typeof span.animate !== "function") return;
    try {
      played.push(level === "reduced"
        ? span.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: toMs(token("--dur-base"), 90), easing: "linear" })
        : span.animate([{ transform: `translateY(${way * ROLL_EM}em)`, opacity: 0 }, { transform: "none", opacity: 1 }], {
          duration: toMs(token("--dur-slow"), FALLBACK_MS),
          // The higher places start a moment later, so the change ripples from the units up.
          delay: k * 30,
          easing: token("--ease") || "cubic-bezier(.2,.8,.2,1)",
          fill: "backwards",
        }));
    } catch { /* an element that cannot animate stays as it is */ }
  });
  return played;
}

/** A number (or short figure such as "99+") whose changes roll in. `class` and other attributes go on the outer span. */
export function RollingNumber({ value, ...rest }: { value: number | string } & Omit<JSX.HTMLAttributes<HTMLSpanElement>, "value">) {
  const text = String(value);
  const ref = useRef<HTMLSpanElement>(null);
  const last = useRef(text);
  useLayoutEffect(() => {
    const before = last.current;
    if (before === text) return;
    last.current = text;
    if (ref.current) roll(ref.current, before, text);
  }, [text]);
  return (
    <span {...rest} ref={ref}>
      {Array.from(text).map((ch, i) => <span key={text.length - i} style={{ display: "inline-block" }}>{ch}</span>)}
    </span>
  );
}
