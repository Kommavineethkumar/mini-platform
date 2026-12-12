// Stain in the Editor (Labs, off by default; round seventy-nine, marks shown inside a file the Agent wrote values into). The
// Agent keeps each value from a web page that it wrote into a file through the Editor (an address, a link, an amount, an
// account or phone number), with the page's site. The switch and those values are the Agent's, which the Editor cannot
// read, so the shell tells every Editor frame with a `labs.stain {on, values}` command (ui/shell/src/frame/stainNotes.ts),
// as it tells Notes frames.
//
// With it on, the Markdown Preview gives each whole copy of such a value a quiet underline whose tooltip says where it came
// from ("From harbourferries.example: the Agent wrote this here from a web page."), and the code view shows one small line
// above the text. It only shows: the file and its text never change, nothing is written, and a value the person typed
// themselves is marked only because it is the same value. Off, or before the shell says so, nothing is marked.
//
// The matching is Notes' (apps/notes/src/stainMarks.ts), kept as a small copy: the two apps share no package for text
// helpers, and both must read a value as the Agent's `holdsValue` does. A change to one belongs in the other.

import { amountSpans } from "./stainAmount";

/** The command the shell sends (the same name as `STAIN_COMMAND` in ui/shell/src/frame/stainNotes.ts). */
export const STAIN_COMMAND = "labs.stain";
/** At most this many values are kept from the shell's word. */
export const MAX_STAINS = 300;
/** The most text the code view's line looks through (a longer file is read only this far for the line). */
export const MAX_LINE_SCAN = 2_000_000;

export interface StainMark {
  /** The value as the Agent wrote it into the file. */
  value: string;
  /** The site of the page it came from. */
  origin: string;
}

const ORIGIN = /^[a-z0-9.-]{1,253}$/;
/** A character below space, or DEL: never part of a value worth marking. */
const hasControl = (s: string): boolean => { for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c < 32 || c === 127) return true; } return false; };
const NONE: readonly StainMark[] = Object.freeze([]);

/** The well-formed values of the shell's word, once each, at most MAX_STAINS. Pure. */
export function cleanStains(raw: unknown): readonly StainMark[] {
  if (!Array.isArray(raw)) return NONE;
  const out: StainMark[] = [];
  const seen = new Set<string>();
  for (const e of raw) {
    if (out.length >= MAX_STAINS) break;
    if (!e || typeof e !== "object") continue;
    const { value, origin } = e as { value?: unknown; origin?: unknown };
    if (typeof value !== "string" || typeof origin !== "string") continue;
    const v = value.trim();
    if (v.length < 2 || v.length > 200 || hasControl(v) || !ORIGIN.test(origin)) continue;
    const key = `${v.includes("@") ? v.toLowerCase() : v}\n${origin}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ value: v, origin });
  }
  return out.length ? out : NONE;
}

let marks: readonly StainMark[] = NONE;
const subs = new Set<(marks: readonly StainMark[]) => void>();
const sameList = (a: readonly StainMark[], b: readonly StainMark[]) => a.length === b.length && a.every((m, i) => m.value === b[i]?.value && m.origin === b[i]?.origin);

/** The values the shell said came from web pages; none while the lab is off. */
export const stainLab = {
  get marks(): readonly StainMark[] { return marks; },
  set(next: readonly StainMark[]): void {
    if (sameList(next, marks)) return;
    marks = next;
    for (const fn of [...subs]) fn(marks);
  },
  subscribe(fn: (marks: readonly StainMark[]) => void): () => void { subs.add(fn); return () => { subs.delete(fn); }; },
};

/** Follow the shell's `labs.stain` command; returns a function that stops it. Safe to call before the handshake. */
export function watchStain(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== STAIN_COMMAND) return;
    const a = cmd.args as { on?: unknown; values?: unknown } | undefined;
    stainLab.set(a?.on === true ? cleanStains(a.values) : NONE);
  });
}

const WORD = /[\p{L}\p{N}]/u;
const ADDRESS_PART = /[\p{L}\p{N}._%+-]/u;

/**
 * Where `value` stands in `text` as a whole word (an address case-blind, an amount however it is written: "22 €" for the
 * Agent's "€22", round eighty-five), as the Agent's `holdsValue` reads it. Pure.
 */
function spansOf(text: string, value: string): [number, number][] {
  const money = amountSpans(text, value);
  if (!money.length) return textSpansOf(text, value);
  const out = [...money];
  for (const [f, t] of textSpansOf(text, value)) if (!out.some(([a, b]) => a === f && b === t)) out.push([f, t]);
  return out.sort((x, y) => x[0] - y[0]);
}

/** Where `value` stands in `text` as written: a whole word, an address case-blind. */
function textSpansOf(text: string, value: string): [number, number][] {
  const blind = value.includes("@");
  let hay = blind ? text.toLowerCase() : text;
  let want = blind ? value.toLowerCase() : value;
  // Lower-casing can change a string's length; then only an exact-case copy counts.
  if (blind && (hay.length !== text.length || want.length !== value.length)) { hay = text; want = value; }
  const startsWord = WORD.test(want[0] ?? "");
  const endsWord = WORD.test(want[want.length - 1] ?? "");
  const out: [number, number][] = [];
  for (let at = hay.indexOf(want); at >= 0; at = hay.indexOf(want, at + 1)) {
    const before = hay[at - 1] ?? "";
    const after = hay[at + want.length] ?? "";
    if (startsWord && (blind ? ADDRESS_PART.test(before) : WORD.test(before))) continue;
    if (endsWord && WORD.test(after)) continue;
    out.push([at, at + want.length]);
  }
  return out;
}

/** A plain run, or a whole copy of a marked value: the text as it stands, the value it is a copy of, and its site. */
export type StainPart = string | { text: string; value: string; origin: string };

/**
 * `text` cut into plain runs and the whole copies of the marked values it holds, in order. A longer value wins where two
 * overlap (a link that holds an address); the text itself is never changed: the parts join back to `text`. Pure.
 */
export function stainParts(text: string, list: readonly StainMark[]): StainPart[] {
  if (!list.length || !text) return [text];
  const hits: { from: number; to: number; value: string; origin: string }[] = [];
  for (const m of [...list].sort((a, b) => b.value.length - a.value.length)) {
    for (const [from, to] of spansOf(text, m.value)) {
      if (hits.some((h) => from < h.to && to > h.from)) continue;
      hits.push({ from, to, value: m.value, origin: m.origin });
    }
  }
  if (!hits.length) return [text];
  hits.sort((a, b) => a.from - b.from);
  const out: StainPart[] = [];
  let at = 0;
  for (const h of hits) {
    if (h.from > at) out.push(text.slice(at, h.from));
    out.push({ text: text.slice(h.from, h.to), value: h.value, origin: h.origin });
    at = h.to;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/** The marked values a file's text holds, once each, in the order of the list. Pure. */
export function stainsIn(text: string, list: readonly StainMark[]): StainMark[] {
  return list.filter((m) => spansOf(text, m.value).length > 0);
}

/** A mark's tooltip and accessible description. */
export const stainWords = (origin: string): string => `From ${origin}: the Agent wrote this here from a web page.`;

/** The words of a mark that can be pressed (round eighty): where it came from, and what a press does. */
export const stainPressWords = (origin: string): string => `${stainWords(origin)} Press to see what Stain kept.`;

/** The message a press on a mark posts (ui/shell/src/state/bridgeMsg.ts `stain.show`). */
export const STAIN_SHOW = "stain.show";

type Post = (msg: Record<string, unknown>) => void;
const postToShell: Post = (msg) => { try { window.parent?.postMessage({ mini: 1, ...msg }, "*"); } catch { /* the shell is gone */ } };

/**
 * A press on a mark (round eighty): ask Mini's window to show what Stain kept, focused on this value. Only for a value the
 * shell told this frame (the window checks again); the press itself forgets nothing. Answers whether it asked.
 */
export function showStain(value: string, origin: string, post: Post = postToShell): boolean {
  if (!stainLab.marks.some((m) => m.value === value && m.origin === origin)) return false;
  post({ type: STAIN_SHOW, value, origin });
  return true;
}

/** The code view's one line, or undefined when the file holds no marked value. */
export function stainLine(found: readonly StainMark[]): string | undefined {
  if (!found.length) return undefined;
  const sites = [...new Set(found.map((m) => m.origin))];
  const shown = sites.length > 2 ? `${sites.slice(0, 2).join(", ")} and ${sites.length - 2} more` : sites.join(" and ");
  return found.length === 1 ? `1 value here came from a web page: ${shown}` : `${found.length} values here came from web pages: ${shown}`;
}

/** The code view's line for a file's text, looking through at most `MAX_LINE_SCAN` characters. Pure. */
export function stainLineOf(text: string, list: readonly StainMark[]): string | undefined {
  if (!list.length || !text) return undefined;
  return stainLine(stainsIn(text.length > MAX_LINE_SCAN ? text.slice(0, MAX_LINE_SCAN) : text, list));
}
