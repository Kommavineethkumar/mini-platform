// The page's own colour in the card's top strip (design brief D3). A Browser publishes the colour its page paints itself
// (`toolbar.state.color`); this module treats it as untrusted text: it is parsed with `parseColor`, turned away unless opaque,
// and only a colour this file re-serialised from numbers is ever written to the shell root. It also picks the strip's ink
// (dark or light, by contrast against the colour, >= TEXT_RATIO) and a muted ink that holds the same ratio. Where
// neither ink reaches it on the raw colour (a mid grey), the strip colour is nudged until one does.
import { TOOLBAR_LIMITS } from "@mini/types/toolbar";
import { effect, type ReadonlySignal } from "@preact/signals";
import { contrastRatio, parseColor, type Rgb } from "@mini/kit";
import { TEXT_RATIO } from "./materials";

/** What the shell root carries while a Browser is hosted: all three are `rgb(r, g, b)` this file wrote itself. */
export interface CardInk { strip: string; ink: string; muted: string }

/** The inks: near-black and near-white, the shell's own light and dark text. */
const DARK: Rgb = [0.1, 0.1, 0.11];
const LIGHT: Rgb = [0.98, 0.98, 0.99];
/** How far the muted ink may travel from the ink toward the strip, and how finely the search steps. */
const MUTE_MAX = 0.4;
const MUTE_STEP = 0.02;
/** How far the strip moves toward the far end per nudge. */
const NUDGE_STEP = 0.02;
/** Characters a colour can be made of at all: no `;`, `{`, `}`, quotes, `@` or backslash ever get as far as the parser (which turns away `url(` and `var(` itself). */
const PLAIN = /^[#0-9a-z.,%\s/()+-]+$/i;

const byte = (c: number) => Math.round(Math.min(1, Math.max(0, c)) * 255);
/** What the colour is once painted: whole 0..255 channels, so every ratio below is measured on what is written. */
const snap = (c: Rgb): Rgb => [byte(c[0]) / 255, byte(c[1]) / 255, byte(c[2]) / 255];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const css = (c: Rgb) => `rgb(${byte(c[0])}, ${byte(c[1])}, ${byte(c[2])})`; // style-ok: writes a measured colour, not a literal
const ratio = (fg: Rgb, bg: Rgb) => contrastRatio(snap(fg), snap(bg));

/**
 * The opaque colour in untrusted text, or null: anything but a hex or rgb() colour, anything see-through, anything long. A colour
 * with alpha is not what the page looks like (a 5% black over white is near white, not black), and the shell cannot know what is
 * under it, so the Browser sends it already painted (`pageColorScript`) and one that still carries alpha is turned away.
 */
export function readPageColor(raw: unknown): Rgb | null {
  if (typeof raw !== "string" || raw.length > TOOLBAR_LIMITS.color) return null;
  const text = raw.trim();
  if (!text || !PLAIN.test(text)) return null;
  const parsed = parseColor(text);
  if (!parsed || !(parsed.alpha >= 1)) return null;
  const rgb = parsed.rgb;
  if (!rgb.every((c) => Number.isFinite(c))) return null;
  return snap(rgb);
}

/** The ink for a strip colour, with the colour itself nudged only when neither ink reads on it. */
export function inkFor(color: Rgb): CardInk {
  let strip = snap(color);
  const darkOn = (bg: Rgb) => ratio(DARK, bg), lightOn = (bg: Rgb) => ratio(LIGHT, bg);
  // The ink that reads better is the one kept; the strip moves away from it if it still falls short.
  const useDark = darkOn(strip) >= lightOn(strip);
  const ink = snap(useDark ? DARK : LIGHT);
  const target: Rgb = useDark ? [1, 1, 1] : [0, 0, 0];
  for (let t = NUDGE_STEP; ratio(ink, strip) < TEXT_RATIO && t <= 1 + NUDGE_STEP; t += NUDGE_STEP) strip = snap(mix(color, target, Math.min(1, t)));
  // The loop reaches white or black, where the chosen ink reads at well over 4.5; the check keeps a future change honest.
  let muted = ink;
  for (let t = MUTE_MAX; t > 0; t -= MUTE_STEP) {
    const m = snap(mix(ink, strip, t));
    if (ratio(m, strip) >= TEXT_RATIO) { muted = m; break; }
  }
  return { strip: css(strip), ink: css(ink), muted: css(muted) };
}

/** From the published colour to what the shell carries, or null when there is none worth showing. */
export function cardInk(raw: unknown): CardInk | null {
  const color = readPageColor(raw);
  return color ? inkFor(color) : null;
}

/** The colour the band's view published, when that view is a Browser; otherwise nothing. Still untrusted: `cardInk` reads it. */
export function hostedColor(view: { appId: string; state: { color?: string } } | null, browserApp: string): string | null {
  return view && view.appId === browserApp ? view.state.color ?? null : null;
}

// ---------------------------------------------------------------- writing

const VARS = ["--card-strip", "--card-ink", "--card-ink-muted"] as const;
/** The colour glide: between the brief's 120 and 200ms. */
export const GLIDE_MS = 160;

type Triple = readonly [Rgb, Rgb, Rgb];
const triple = (c: CardInk): Triple => [c.strip, c.ink, c.muted].map((s) => (parseColor(s)?.rgb ?? [0, 0, 0])) as unknown as Triple;

interface Env { matchMedia?: (q: string) => { matches: boolean; addEventListener?: (t: "change", f: () => void) => void; removeEventListener?: (t: "change", f: () => void) => void } }

/** Forced colours and high contrast belong to the person, not the page. */
export function pageColorIgnored(root: HTMLElement, env: Env = globalThis): boolean {
  const q = (s: string) => !!env.matchMedia?.(s).matches;
  return q("(forced-colors: active)") || q("(prefers-contrast: more)") || root.getAttribute("data-contrast") === "more";
}

/** No glide under reduced motion (the same rule as styles.css: the setting wins, then the system's). */
export function motionReduced(root: HTMLElement, env: Env = globalThis): boolean {
  const mode = root.getAttribute("data-motion");
  if (mode === "reduced") return true;
  if (mode === "full") return false;
  return !!env.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Keeps `--card-strip`, `--card-ink` and `--card-ink-muted` on `on` equal to `source`, glided over GLIDE_MS (at once under reduced motion),
 * and removes them whenever the source is null or the person's own colours are in force. Returns the stop, which also clears them.
 * `root` carries the person's settings. In a window `on` is the shell below it: written on the root, each step of the glide drew
 * the whole window again (restyleCost.test.ts).
 */
export function wireCardInk(root: HTMLElement, source: ReadonlySignal<CardInk | null>, env: Env = globalThis, on: HTMLElement = root): () => void {
  let shown: Triple | null = null;
  let frame = 0;
  const raf = (f: (t: number) => void) =>
    typeof requestAnimationFrame === "function" ? requestAnimationFrame(f) : (setTimeout(() => f(performance.now()), 16) as unknown as number);
  const caf = (h: number) => (typeof cancelAnimationFrame === "function" ? cancelAnimationFrame(h) : clearTimeout(h));
  const set = (t: Triple) => {
    shown = t;
    for (const [i, v] of VARS.entries()) on.style.setProperty(v, css(t[i] ?? t[0]));
  };
  const clear = () => {
    caf(frame);
    frame = 0;
    shown = null;
    for (const v of VARS) on.style.removeProperty(v);
  };
  const sameRgb = (a: Rgb, b: Rgb) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  const paint = (ink: CardInk | null) => {
    caf(frame);
    frame = 0;
    if (!ink || pageColorIgnored(root, env)) { clear(); return; }
    const to = triple(ink), from = shown;
    // Only the strip glides, and only while the ink stays the same: a mid-glide strip never meets the other side's ink.
    if (!from || motionReduced(root, env) || !sameRgb(from[1], to[1])) { set(to); return; }
    let start = -1;
    const step = (now: number) => {
      if (start < 0) start = now;
      const k = Math.min(1, Math.max(0, (now - start) / GLIDE_MS));
      // Two readable endpoints can still cross an unreadable hue. Finish immediately in that case.
      const strip = mix(from[0], to[0], k), muted = mix(from[2], to[2], k);
      if (ratio(to[1], strip) < TEXT_RATIO || ratio(muted, strip) < TEXT_RATIO) { set(to); frame = 0; return; }
      set([strip, to[1], muted]);
      frame = k < 1 ? raf(step) : 0;
    };
    frame = raf(step);
  };
  const again = () => paint(source.peek());
  const queries = ["(forced-colors: active)", "(prefers-contrast: more)"].flatMap((q) => {
    const m = env.matchMedia?.(q);
    return m ? [m] : [];
  });
  for (const m of queries) m.addEventListener?.("change", again);
  const contrast = typeof MutationObserver === "undefined" ? null : new MutationObserver(again);
  contrast?.observe(root, { attributeFilter: ["data-contrast"] });
  const stop = effect(() => paint(source.value));
  return () => {
    stop();
    contrast?.disconnect();
    for (const m of queries) m.removeEventListener?.("change", again);
    clear();
  };
}
