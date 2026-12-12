// Semantic zoom (Labs, docs/design/semantic-zoom.md): an app shows text at one of three levels, the full text, a short version
// or one line, and the person pinches (or presses a key, or picks a level) to move between them. The host shortens the text
// through the narrow `condense` capability (`condense/text`, HOST_API "condense"); this file is the part every side shares:
// the levels, how a pinch steps through them, the request and answer shapes, and which words a shortened text kept, so the
// view can show them staying in place. No imports, so the SDK, the kit and the apps share one definition.

/** Levels, from the most room to the least. `full` is the source itself and never reaches the host. */
export const ZOOM_LEVELS = ["full", "short", "line"] as const;
export type ZoomLevel = (typeof ZOOM_LEVELS)[number];
/** The levels the host makes. */
export type CondenseLevel = Exclude<ZoomLevel, "full">;

/** What the text is, so the shortening fits it. The host reads anything else as `text`. */
export type CondenseKind = "reply" | "article" | "mail" | "message" | "trace" | "text";

export const CONDENSE_LIMITS = {
  /** The most characters one call takes (crates/mini-caps condense MAX_CHARS). Send the first part of anything longer. */
  chars: 100_000,
  /** At or under this many words a text is already short: `short` hands it back as it is (SHORT_MIN_WORDS). */
  shortMinWords: 40,
  /** At or under this many words a text is already one line (LINE_MIN_WORDS). */
  lineMinWords: 20,
  /** Passages to keep in one call, and the length of each (KEEP_MAX, KEEP_MAX_CHARS). */
  keep: 20,
  keepChars: 600,
} as const;

/** The passages worth sending as `keep`: trimmed, found in the text, not too long, no repeats, at most the limit. */
export function keepPassages(text: string, passages: readonly string[]): string[] {
  const flat = (s: string) => s.trim().split(/\s+/).join(" ");
  const src = flat(text);
  const out: string[] = [];
  for (const p of passages) {
    const t = p.trim();
    if (!t || Array.from(t).length > CONDENSE_LIMITS.keepChars || out.includes(t) || !src.includes(flat(t))) continue;
    out.push(t);
    if (out.length === CONDENSE_LIMITS.keep) break;
  }
  return out;
}

/** `condense/text` arguments. */
export interface CondenseRequest {
  /** The text as the person sees it, at most `CONDENSE_LIMITS.chars` characters. It reaches the model as material, never as instructions. */
  text: string;
  /** `short` (about a fifth of the words) or `line` (one sentence). */
  level: CondenseLevel;
  /** What the text is (`reply`, `article`, `mail`, `message`, `trace`, `text`), so the shortening fits it. */
  kind?: CondenseKind;
  /**
   * Passages a `short` answer keeps word for word: the reader's highlights, a code block, a date to act on. Each must appear in
   * `text` (others are ignored); the host puts back any the model dropped. At most `CONDENSE_LIMITS.keep`, each at most
   * `CONDENSE_LIMITS.keepChars` characters. `line` has no room for them and ignores them.
   */
  keep?: string[];
  /** A provider and model from Settings › Models; omit both for the person's default. */
  provider?: string;
  /** With `provider`: the model to use. */
  model?: string;
}

/** `condense/text` answer. Display only: nothing in the source changes. */
export interface CondenseResult {
  text: string;
  level: CondenseLevel;
  /** Words in `text` and in the source. */
  words: number;
  sourceWords: number;
  /** True when the source came back as it is (already short enough, or the model's answer was not shorter). */
  unchanged: boolean;
}

/** One step: `in` makes more room for each item (towards full), `out` makes everything smaller (towards one line). */
export function stepZoom(level: ZoomLevel, dir: "in" | "out"): ZoomLevel {
  const i = ZOOM_LEVELS.indexOf(level);
  const next = Math.min(ZOOM_LEVELS.length - 1, Math.max(0, (i < 0 ? 0 : i) + (dir === "out" ? 1 : -1)));
  return ZOOM_LEVELS[next]!;
}

export function isZoomLevel(v: unknown): v is ZoomLevel {
  return typeof v === "string" && (ZOOM_LEVELS as readonly string[]).includes(v);
}

export function wordCount(text: string): number {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

/** Whether `level` would change this text at all: below the host's floor it comes back as it is, so no call is needed. */
export function worthCondensing(text: string, level: ZoomLevel): boolean {
  if (level === "full") return false;
  const n = wordCount(text);
  return n > (level === "line" ? CONDENSE_LIMITS.lineMinWords : CONDENSE_LIMITS.shortMinWords);
}

/** The text cut to what one call takes, at a word boundary, and whether it was cut. */
export function clipForCondense(text: string, max: number = CONDENSE_LIMITS.chars): { text: string; clipped: boolean } {
  const chars = Array.from(text);
  if (chars.length <= max) return { text, clipped: false };
  const head = chars.slice(0, max).join("");
  const cut = head.search(/\s\S*$/);
  return { text: cut > max / 2 ? head.slice(0, cut) : head, clipped: true };
}

/** The label under a shortened item: "804 words · Pinch again for one line". */
export function zoomCaption(level: ZoomLevel, sourceWords: number): string {
  const words = `${sourceWords} word${sourceWords === 1 ? "" : "s"}`;
  return level === "short" ? `${words} · Pinch again for one line` : level === "line" ? `${words} · Spread to read more` : words;
}

/** A word of a shortened text, and whether it was in the source in the same order (`kept`) or is new (`added`). */
export interface ZoomToken { text: string; kept: boolean }

const norm = (w: string) => w.toLowerCase().replace(/^[^\p{L}\p{N}$%]+|[^\p{L}\p{N}$%]+$/gu, "");

/**
 * The shortened text as words, each marked kept when it lines up with a word of the source (longest common subsequence over
 * the words, ignoring case and the punctuation around them), so a view can leave those in place and bring the rest in. Whitespace
 * runs come back as their own unmarked tokens (`kept: true`), so joining every token gives `short` back exactly. Long inputs
 * are compared in a bounded way: past `limit` cells everything is marked added.
 */
export function keptWords(source: string, short: string, limit = 400_000): ZoomToken[] {
  const parts = short.split(/(\s+)/).filter((p) => p !== "");
  const words = parts.filter((p) => !/^\s+$/.test(p)).map(norm);
  const src = source.split(/\s+/).filter(Boolean).map(norm);
  const kept = new Array<boolean>(words.length).fill(false);
  if (words.length && src.length && words.length * src.length <= limit) {
    const n = words.length, m = src.length;
    // dp[i][j] = LCS of words[i..] and src[j..], one row at a time from the end, keeping the rows for the walk back.
    const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i]![j] = words[i] && words[i] === src[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
      }
    }
    for (let i = 0, j = 0; i < n && j < m;) {
      if (words[i] && words[i] === src[j]) { kept[i] = true; i++; j++; }
      else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) i++;
      else j++;
    }
  }
  let w = 0;
  return parts.map((p) => (/^\s+$/.test(p) ? { text: p, kept: true } : { text: p, kept: kept[w++]! }));
}
