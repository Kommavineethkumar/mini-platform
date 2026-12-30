// Edit protocol for the html app engine (build plan §1.3). `parseBlocks` in format.ts reads the
// SEARCH/REPLACE blocks; this module finds each SEARCH in the current file and applies the
// blocks in order. Matching is tolerant in four tiers (exact, trailing whitespace, indentation, any
// whitespace), and the whole edit is atomic: one failed block means nothing is committed.
// Pure: no DOM, no Preact.
import { type EditBlock, withoutBlocks } from "./format";

/** A source line offered as "did you mean". `line` is 1-based. */
export interface NearLine {
  line: number;
  text: string;
}

/** Why one block could not be applied. `block` is the 0-based index into the blocks list. */
export type EditFailure =
  | { block: number; code: "not-found"; search: string; nearest: NearLine[] }
  | { block: number; code: "ambiguous"; search: string; lines: number[] };

export type EditResult =
  | { ok: true; html: string; applied: number }
  /** `partial` is the source with only the blocks that matched applied, for the repair turn. */
  | { ok: false; failures: EditFailure[]; partial: string };

/** A reply that carries both edits and a whole document is taken as the document up to this size. */
export const FULL_DOCUMENT_WINS_BYTES = 24 * 1024;

const NEAREST_COUNT = 3;
/** Levenshtein is quadratic; long minified lines are compared by their start only. */
const NEAREST_COMPARE_CHARS = 200;

type Match = { kind: "one"; apply: (replace: string) => string } | { kind: "many"; lines: number[] } | { kind: "none" };

export function applyEdits(source: string, blocks: readonly EditBlock[]): EditResult {
  let text = lf(source);
  const failures: EditFailure[] = [];
  let applied = 0;
  blocks.forEach((block, index) => {
    const search = lf(block.search);
    const replace = lf(block.replace);
    if (search.trim() === "") {
      // An empty SEARCH means "write the whole file", which is only safe when there is no file yet.
      if (text.trim() === "") {
        text = replace;
        applied++;
      } else {
        failures.push({ block: index, code: "not-found", search, nearest: [] });
      }
      return;
    }
    const match = findMatch(text, search);
    if (match.kind === "one") {
      text = match.apply(replace);
      applied++;
    } else if (match.kind === "many") {
      failures.push({ block: index, code: "ambiguous", search, lines: match.lines });
    } else {
      failures.push({ block: index, code: "not-found", search, nearest: nearestLines(text, search) });
    }
  });
  return failures.length === 0 ? { ok: true, html: text, applied } : { ok: false, failures, partial: text };
}

/**
 * §1.3: when a reply has both edit blocks and a complete document, the document wins as long as
 * the current source is at most 24 KB. Returns the reply with the blocks removed (ready for
 * `parseReply`), or null when the blocks should be applied instead.
 */
export function preferFullDocument(source: string, reply: string): string | null {
  if (new TextEncoder().encode(source).length > FULL_DOCUMENT_WINS_BYTES) return null;
  const rest = withoutBlocks(reply);
  const lower = rest.toLowerCase();
  const start = lower.search(/<!doctype|<html[\s>]/);
  if (start < 0 || lower.lastIndexOf("</html>") < start) return null;
  return rest;
}

function findMatch(text: string, search: string): Match {
  const exact = exactMatch(text, search);
  if (exact.kind !== "none") return exact;
  const lines = text.split("\n");
  const wanted = search.split("\n");
  const trailing = lineMatch(lines, wanted, (line) => line.trimEnd(), false);
  if (trailing.kind !== "none") return trailing;
  const shifted = lineMatch(lines, wanted, (line) => line.trim(), true);
  return shifted.kind !== "none" ? shifted : looseMatch(text, search);
}

/** So few signs are found by chance. */
const LOOSE_MIN = 16;
/** Tier 4: the same signs in the same order, with a space or a line break more or less somewhere, in one place only. */
function looseMatch(text: string, search: string): Match {
  const want = search.replace(/\s+/g, "");
  if (want.length < LOOSE_MIN) return { kind: "none" };
  const at: number[] = [];
  let bare = "";
  for (let i = 0; i < text.length; i++) if (!/\s/.test(text[i])) { at.push(i); bare += text[i]; }
  const first = bare.indexOf(want);
  if (first < 0) return { kind: "none" };
  if (bare.indexOf(want, first + 1) >= 0) return { kind: "none" };
  const from = at[first], to = at[first + want.length - 1] + 1;
  // What stands around the words in SEARCH and REPLACE is the model's own; the file keeps its.
  return { kind: "one", apply: (replace) => text.slice(0, from) + replace.trim() + text.slice(to) };
}

/** Tier 1: the SEARCH text appears verbatim, exactly once. */
function exactMatch(text: string, search: string): Match {
  const starts: number[] = [];
  for (let at = text.indexOf(search); at >= 0; at = text.indexOf(search, at + 1)) starts.push(at);
  if (starts.length === 0) return { kind: "none" };
  if (starts.length > 1) return { kind: "many", lines: starts.map((at) => lineNumberAt(text, at)) };
  const at = starts[0];
  return { kind: "one", apply: (replace) => text.slice(0, at) + replace + text.slice(at + search.length) };
}

/**
 * Tiers 2 and 3: whole lines compared after `norm`. With `reindent`, the replacement takes the
 * source file's indentation instead of the indentation the model wrote in SEARCH.
 */
function lineMatch(lines: string[], wanted: string[], norm: (line: string) => string, reindent: boolean): Match {
  const want = wanted.map(norm);
  const starts: number[] = [];
  for (let i = 0; i + want.length <= lines.length; i++) {
    if (want.every((w, k) => norm(lines[i + k]) === w)) starts.push(i);
  }
  if (starts.length === 0) return { kind: "none" };
  if (starts.length > 1) return { kind: "many", lines: starts.map((i) => i + 1) };
  const start = starts[0];
  return {
    kind: "one",
    apply: (replace) => {
      let replacement = replace.split("\n");
      if (reindent) replacement = reindented(replacement, wanted, lines.slice(start, start + wanted.length));
      return [...lines.slice(0, start), ...replacement, ...lines.slice(start + wanted.length)].join("\n");
    },
  };
}

/**
 * Shift the replacement by the indentation difference between what the model wrote and what the
 * file has, measured on the first non-blank SEARCH line.
 */
function reindented(replacement: string[], wanted: string[], found: string[]): string[] {
  const first = wanted.findIndex((line) => line.trim() !== "");
  if (first < 0) return replacement;
  const modelIndent = leading(wanted[first]);
  const fileIndent = leading(found[first]);
  if (modelIndent === fileIndent) return replacement;
  return replacement.map((line) => {
    if (line.trim() === "") return line;
    const own = leading(line);
    const strip = Math.min(own.length, modelIndent.length);
    return fileIndent + line.slice(strip);
  });
}

/** The source lines closest (by Levenshtein distance) to the first non-blank SEARCH line. */
function nearestLines(text: string, search: string): NearLine[] {
  const target = (search.split("\n").find((line) => line.trim() !== "") ?? "").trim().slice(0, NEAREST_COMPARE_CHARS);
  return text
    .split("\n")
    .map((line, i) => ({ line: i + 1, text: line, distance: levenshtein(target, line.trim().slice(0, NEAREST_COMPARE_CHARS)) }))
    .filter((candidate) => candidate.text.trim() !== "")
    .sort((a, b) => a.distance - b.distance || a.line - b.line)
    .slice(0, NEAREST_COUNT)
    .map(({ line, text: lineText }) => ({ line, text: lineText }));
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const substitution = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
      current.push(Math.min(previous[j] + 1, current[j - 1] + 1, substitution));
    }
    previous = current;
  }
  return previous[b.length];
}

function lineNumberAt(text: string, offset: number): number {
  let line = 1;
  for (let at = text.indexOf("\n"); at >= 0 && at < offset; at = text.indexOf("\n", at + 1)) line++;
  return line;
}

function leading(line: string): string {
  return /^[ \t]*/.exec(line)?.[0] ?? "";
}

function lf(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}
