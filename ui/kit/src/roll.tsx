// A number that changes rolls to its new value, digit by digit, the way an odometer turns: only the characters that changed
// move, sliding in from below when the number went up and from above when it went down, so the eye follows the change
// without the whole figure jumping. Never on first paint, never while the window is hidden. Reduced motion dips the
// changed characters' opacity instead of moving them; motion off does nothing. The text is the number's own text, one
// span per character, so what is read, copied or tested is exactly the value; the animation holds nothing once played and leaves
// nothing behind. Idea from affectUI's Number Ticker pattern (ideas only).
import type { JSX } from "preact";
import { useLayoutEffect, useReducer, useRef } from "preact/hooks";
import { personActed } from "./acted";
import { motionLevel } from "./motion";

const FALLBACK_MS = 240;
/** How far, in ems, a changed character travels as it rolls in. */
export const ROLL_EM = 0.6;
/** The most it travels, in px: a figure in large type moves as little as a badge's, and stays inside its own line. */
export const ROLL_MAX_PX = 12;

function toMs(raw: string, fallback: number): number {
  const m = /^([\d.]+)(ms|s)$/.exec(raw.trim());
  if (!m) return fallback;
  const n = Number(m[1]) * (m[2] === "s" ? 1000 : 1);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * The number a figure says, however it is written: "1,250.50", "1.250,50", "1 250,50 €". The last mark is the decimal one when it is
 * there once and does not stand before exactly three digits; every other mark only groups. NaN when there is no number in it.
 */
export function figureValue(text: string): number {
  const m = /\d(?:[\d.,'’٫٬\s]*\d)?/.exec(text);
  if (!m) return Number.NaN;
  const digits = m[0], mark = /[.,٫](?=\d*$)/.exec(digits);
  const decimal = mark && digits.split(mark[0]).length === 2 && !/^\d{3}$/.test(digits.slice(mark.index + 1)) ? mark.index : digits.length;
  const n = Number(`${digits.slice(0, decimal).replace(/\D/g, "")}.${digits.slice(decimal).replace(/\D/g, "") || "0"}`);
  return /[-−(]\D*$/.test(text.slice(0, m.index)) ? -n : n;
}

/** Which way a change rolls: up when the number grew, down when it shrank, up when it cannot tell. */
export function rollWay(before: string, after: string): "up" | "down" {
  return figureValue(after) < figureValue(before) ? "down" : "up";
}

/** A figure longer than this that gains or loses a place rolls as one: half of an amount, read for a moment, is another amount. */
const SHORT = 3;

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
  const size = Number.parseFloat(cs.fontSize);
  const far = size * ROLL_EM > ROLL_MAX_PX ? `${way * ROLL_MAX_PX}px` : `${way * ROLL_EM}em`;
  const whole = before.length !== after.length && Math.max(before.length, after.length) > SHORT;
  const places = whole ? spans.map((_, i) => i) : changedFromRight(before, after);
  places.forEach((fromRight, k) => {
    const span = spans[spans.length - 1 - fromRight];
    if (!span || typeof span.animate !== "function") return;
    try {
      played.push(level === "reduced"
        ? span.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: toMs(token("--dur-base"), 90), easing: "linear" })
        : span.animate([{ transform: `translateY(${far})`, opacity: 0 }, { transform: "none", opacity: 1 }], {
          duration: toMs(token("--dur-slow"), FALLBACK_MS),
          // The higher places start a moment later, so the change ripples from the units up.
          delay: whole ? 0 : k * 30,
          easing: token("--ease") || "cubic-bezier(.2,.8,.2,1)",
          fill: "backwards",
        }));
    } catch { /* an element that cannot animate stays as it is */ }
  });
  return played;
}

/** One span per character. A space keeps its width: alone in an inline block it would collapse to nothing. */
const Glyphs = ({ text }: { text: string }) => <>{Array.from(text).map((ch, i) => <span key={text.length - i} style={{ display: "inline-block", whiteSpace: /\s/.test(ch) ? "pre" : undefined }}>{ch}</span>)}</>;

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
      <Glyphs text={text} />
    </span>
  );
}

/** How long a count stays in single characters after a change: past the end of its roll (--dur-slow and the ripple). */
const SPLIT_MS = 700;

/**
 * A count the kit draws inside a control (a Chip, a PageHead): it rolls like RollingNumber, but only as the answer to a
 * press (acted.ts), so a count that changes by itself, or while someone types in a search, is simply the new count. It is
 * plain text at rest and split into characters only while it rolls, so the control's name reads "12" and not "1 2".
 */
export function RollingTally({ value, ...rest }: { value: number | string } & Omit<JSX.HTMLAttributes<HTMLSpanElement>, "value">) {
  const text = String(value);
  const ref = useRef<HTMLSpanElement>(null);
  const last = useRef(text);
  const split = useRef(false);
  const [, whole] = useReducer((n: number) => n + 1, 0);
  if (last.current !== text) split.current = /\d/.test(text) && motionLevel() !== "off" && personActed();
  useLayoutEffect(() => {
    const before = last.current;
    last.current = text;
    if (!split.current || before === text || !ref.current) return;
    roll(ref.current, before, text);
    const timer = setTimeout(() => { split.current = false; whole(0); }, SPLIT_MS);
    return () => clearTimeout(timer);
  }, [text]);
  return <span {...rest} ref={ref}>{split.current ? <Glyphs text={text} /> : text}</span>;
}

/** The words of a sentence that hold a digit: an amount stays whole, with its sign and the spaces some languages write in it. */
const FIGURE = /([^ ]*\d[^ ]*)/;

/** A sentence whose figures roll, as a RollingTally does, when a press changed them: "About $1,077 still to come in December". */
export const RollingFigures = ({ text }: { text: string }) => <>{text.split(FIGURE).map((part, i) => (i % 2 ? <RollingTally key={i} value={part} style={{ whiteSpace: "nowrap" }} /> : part))}</>;
