// Change code by saying so (Labs, `labsSayEdit`): what a model's answer is made of. It is asked for the new lines alone, and answers
// come with fences, a sentence around the code, the lines above again, or another indentation; here they are read into lines that fit
// the file, or refused in words. The same reading serves an answer that is still coming. Pure: no DOM, no SDK, no CodeMirror.
import { plainText } from "@mini/kit/src/askModel";
import type { Indent } from "../indent/detect";
import { indentUnitOf } from "../indent/detect";
import { leadOf } from "../indent/convert";

/** What it says when it cannot do it, and when the lines should simply go. */
export const CANNOT = "CANNOT:", REMOVE = "DELETE_LINES";

export type Answer =
  /** `lines`: the new text, line by line. `talk`: a sentence around it was left out. */
  | { kind: "code"; lines: string[]; talk: boolean }
  | { kind: "no"; why: string }
  /** Nothing to show yet, or nothing at all. */
  | { kind: "nothing" };

/** Turn the reading direction or take no room, so that code would not be what it looks like. The joiners that emoji and some scripts need stay. */
const TRICKS = /[\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb]|[\u{e0000}-\u{e007f}]/gu;
/** Every control character but the tab and the line break. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is taken out
const CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;
const clean = (t: string): string => t.replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(CONTROLS, "").replace(TRICKS, "");

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
/** "Here is the updated code:" and the like, before code that has no fence. */
const LEAD_IN = /^(?:sure|certainly|of course|okay|ok|here(?:'|’)?s|here (?:is|are)|below (?:is|are)|the (?:new|updated|changed|revised|modified|refactored)|updated|this is)\b[^{}();=<>]{0,160}:\s*$/i;

/**
 * Read an answer. `done`: it is all there; before that only whole lines count, and a fence that has not closed is waited for.
 * `prose`: the file itself is text (Markdown), where a fence may be part of what was written.
 */
export function readAnswer(raw: string, o: { done: boolean; prose?: boolean }): Answer {
  let text = clean(raw);
  // Some local models think aloud first.
  const thinks = /^\s*<think(?:ing)?>/.exec(text);
  if (thinks) {
    const end = /<\/think(?:ing)?>/.exec(text);
    if (!end) return { kind: "nothing" };
    text = text.slice(end.index + end[0].length);
  }
  // The start may still turn out to be one of the two words.
  const start = text.trimStart();
  if (!o.done && (CANNOT.startsWith(start.slice(0, CANNOT.length)) || REMOVE.startsWith(start.trimEnd()))) return { kind: "nothing" };
  if (start.startsWith(CANNOT)) return o.done ? { kind: "no", why: plainText(start.slice(CANNOT.length), 300) || "It gave no reason." } : { kind: "nothing" };
  let lines = text.split("\n");
  if (!o.done) lines.pop(); // a line still being written
  while (lines.length && !lines[0]?.trim()) lines.shift();
  if (!lines.length) return { kind: "nothing" };

  let talk = false;
  const first = lines[0] ?? "", opens = (l: string | undefined) => FENCE.exec(l ?? "");
  const at = o.prose ? (opens(first) ? 0 : -1) : lines.findIndex((l) => !!opens(l));
  const mark = at >= 0 ? opens(lines[at])?.[1] ?? "" : "";
  if (mark) {
    const closes = (l: string) => { const t = l.trim(); return t.length >= mark.length && t === (mark[0] ?? "").repeat(t.length); };
    let end = -1;
    // In Markdown the fence around the whole answer closes on its last line; one that closes earlier is a part of the text.
    if (o.prose) { let last = lines.length - 1; while (last > 0 && !lines[last]?.trim()) last--; end = o.done && last > 0 && closes(lines[last] ?? "") ? last : -1; }
    else end = lines.findIndex((l, i) => i > at && closes(l));
    const wraps = !o.prose || (end > 0 && /^(?:markdown|md|mdx|text|txt)?$/i.test(opens(first)?.[2] ?? "") && balanced(lines.slice(1, end)));
    if (wraps) {
      const after = end < 0 ? [] : lines.slice(end + 1);
      if (!o.prose && after.some((l) => opens(l))) return o.done ? { kind: "no", why: "It answered with several pieces of code, so it is not clear which one to use. Say it differently." } : { kind: "nothing" };
      talk = lines.slice(0, at).some((l) => l.trim()) || after.some((l) => l.trim());
      lines = lines.slice(at + 1, end < 0 ? undefined : end);
    }
  } else if (!o.prose && lines.length > 1 && LEAD_IN.test(first)) {
    talk = true;
    lines.shift();
    while (lines.length && !lines[0]?.trim()) lines.shift();
  }
  while (lines.length && !lines[lines.length - 1]?.trim()) lines.pop();
  if (lines.length === 1 && lines[0]?.trim() === REMOVE) return { kind: "code", lines: [], talk };
  return lines.length ? { kind: "code", lines, talk } : { kind: "nothing" };
}
/** Every fence opened in these lines is closed in them. */
function balanced(lines: readonly string[]): boolean {
  let open = "";
  for (const l of lines) { const m = FENCE.exec(l); if (!m) continue; if (!open) open = m[1] ?? ""; else if (l.trim().startsWith(open) && !m[2]) open = ""; }
  return !open;
}

// ------------------------------------------------------------------ made to fit the file

const lead = (l: string): string => /^[ \t]*/.exec(l)?.[0] ?? "";
const firstLine = (lines: readonly string[]): string | undefined => lines.find((l) => l.trim());

/**
 * The new lines indented as the file is: tabs or spaces as it has them, and as far in as the lines they replace. A model often
 * gives code back from the left edge; then every line moves by what the first one lacks, which can be told from the first line on,
 * so nothing jumps while the rest is still coming. `own`: how far in the old lines (or the place that is written to) are.
 */
export function fitIndent(lines: readonly string[], own: string, file: Indent): string[] {
  const inner = lines.filter((l) => l.trim()).map(lead);
  let out = [...lines];
  if (file.tabs && !inner.some((l) => l.includes("\t")) && inner.some((l) => l.length > 1)) {
    const steps = inner.filter((l) => l.length > 1).map((l) => l.length), size = steps.every((n) => n % 4 === 0) ? 4 : steps.every((n) => n % 2 === 0) ? 2 : 0;
    if (size) out = out.map((l) => { const n = lead(l).length; return "\t".repeat(Math.floor(n / size)) + " ".repeat(n % size) + l.slice(n); });
  } else if (!file.tabs && inner.some((l) => l.startsWith("\t"))) {
    out = out.map((l) => { const { cols, chars } = leadOf(l, file.size); return lead(l).includes("\t") ? " ".repeat(cols) + l.slice(chars) : l; });
  }
  const now = lead(firstLine(out) ?? ""), size = file.size, lacks = leadOf(own, size).cols - leadOf(now, size).cols;
  if (lacks <= 0) return out;
  const more = own.startsWith(now) ? own.slice(now.length) : indentUnitOf(file).repeat(Math.floor(lacks / size)) + " ".repeat(lacks % size);
  return out.map((l) => (l.trim() ? (own.startsWith(now) && l.startsWith(now) ? now + more + l.slice(now.length) : more + l) : l));
}

/** Lines that say something: a bracket alone is on every page. */
const telling = (l: string): boolean => (l.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 3;

/**
 * Lines from above or below that came back with the answer, word for word at its edges, are taken off again: they are in the
 * file already. `old`: the lines that were asked about; what they begin or end with themselves stays.
 */
export function withoutEcho(lines: readonly string[], old: readonly string[], above: readonly string[], below: readonly string[], done = true): string[] {
  let from = 0, to = lines.length;
  for (let k = Math.min(above.length, lines.length); k > 0; k--) {
    const last = above.slice(-k);
    if (!last.some(telling) || !last.every((l, i) => l === lines[i]) || last.every((l, i) => l === old[i])) continue;
    from = k; break;
  }
  if (done) for (let k = Math.min(below.length, to - from); k > 0; k--) {
    const next = below.slice(0, k), tail = lines.slice(to - k, to), was = old.slice(-k);
    if (!next.some(telling) || !next.every((l, i) => l === tail[i]) || (was.length === k && next.every((l, i) => l === was[i]))) continue;
    to -= k; break;
  }
  return lines.slice(from, to);
}

/** How many lines in a row, that are above or below already and not among the old ones, an answer has again. Two or more is worth a word. */
export function repeats(lines: readonly string[], old: readonly string[], around: readonly string[]): number {
  const had = new Set(old.map((l) => l.trim())), near = new Map<string, number[]>();
  around.forEach((l, i) => { const t = l.trim(); if (telling(t) && !had.has(t)) near.set(t, [...(near.get(t) ?? []), i]); });
  let most = 0;
  lines.forEach((l, i) => {
    for (const at of near.get(l.trim()) ?? []) {
      let n = 0, told = 0;
      while (i + n < lines.length && at + n < around.length && lines[i + n]?.trim() === around[at + n]?.trim()) { if (telling(lines[i + n] ?? "") && !had.has(lines[i + n]?.trim() ?? "")) told++; n++; }
      most = Math.max(most, told);
    }
  });
  return most;
}
