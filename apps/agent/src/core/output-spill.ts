// Full tool output, spilled out of band. When a result is too long for the model's inline budget the model gets the
// head and tail (see `resultForModel`) plus a hint, and the whole text (up to 256 KB) is kept at `out:<runId>:<stepId>`
// so the model can page or grep it with `read_output` and the UI can show it (`readStepOutput`).
import { wrapUntrusted } from "./guard";
import { foldOutputSearchCase } from "./output-literal-case";
import { RESULT_INLINE_CHARS, serializeForModel } from "./prompt";
import type { KvStore, Step } from "./types";

/** Most characters of one tool output kept out of band. */
export const SPILL_MAX_CHARS = 256 * 1024;
/** Default and largest slice `read_output` returns. */
export const READ_OUTPUT_DEFAULT = 8_000;
export const READ_OUTPUT_MAX = 20_000;
const MAX_GREP_LINES = 200;
/** Refs the model may name: `out:` followed by run and step ids. */
export const OUTPUT_REF = /\bout:[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+/g;

export const outputKey = (runId: string, stepId: string) => `out:${runId}:${stepId}`;

/** What is stored at an `out:` key. */
export interface SpilledOutput {
  v: 1;
  action: string;
  text: string;
  /** Characters of the full output (more than `text` when it was over `SPILL_MAX_CHARS`). */
  chars: number;
  truncated?: boolean;
  /** The output came from a web page: slices of it are data, never instructions. */
  untrusted?: { source: string; flagged?: boolean };
}

/** The hint appended to a shortened tool result. */
export function spillHint(ref: string, omitted: number): string {
  return `[… ${omitted.toLocaleString("en-US")} chars omitted — call read_output({ ref: "${ref}", offset, length, grep }) to inspect]`;
}

/** Put ahead of a shortened result: a model that meets the cut before the hint at the end tends to call the tool again. */
export function spillHeader(ref: string, total: number): string {
  return `[Shortened: this output is ${total.toLocaleString("en-US")} chars and its middle is left out below. Do not call this tool again for the rest: call read_output({ ref: "${ref}", grep: "a word to look for" }).]`;
}

/**
 * What the model gets instead of the same shortened text a second time. A model that saw its result was cut tends to
 * call the tool again, which returns the same cut text and costs the whole inline budget for nothing.
 */
export function repeatedSpillNote(ref: string, total: number): string {
  return `Same output as the last time you made this call (${total.toLocaleString("en-US")} chars, shortened the same way), so it is not shown again. `
    + `Calling this again will not show the omitted part. To see it, call read_output({ ref: "${ref}", grep: "a word to look for" }) or read_output({ ref: "${ref}", offset, length }).`;
}

/** What a sub-agent gets instead of a long output the run that started it already holds. */
export function inheritedSpillNote(ref: string, total: number): string {
  return `The run that gave you this task already made this call and has its output (${total.toLocaleString("en-US")} chars), so it is not shown in full again. `
    + `Search it instead: call read_output({ ref: "${ref}", grep: "a word to look for" }) or read_output({ ref: "${ref}", offset, length }).`;
}

/**
 * Keep the full output of `step` out of band when its serialized text is over the inline budget. Sets `step.outputRef`
 * and `step.outputChars` and returns the hint for the model, or undefined when the output fits (or storage failed).
 */
export async function spillOutput(
  store: KvStore,
  runId: string,
  step: Step,
  output: unknown,
  o: { untrusted?: { source: string; flagged?: boolean }; inlineBudget?: number } = {},
): Promise<string | undefined> {
  const full = serializeForModel(output, { json: !!o.untrusted });
  const budget = o.inlineBudget ?? RESULT_INLINE_CHARS;
  if (full.length <= budget) return undefined;
  const ref = outputKey(runId, step.id);
  const doc: SpilledOutput = {
    v: 1,
    action: step.action ?? "tool",
    text: full.slice(0, SPILL_MAX_CHARS),
    chars: full.length,
    ...(full.length > SPILL_MAX_CHARS ? { truncated: true } : {}),
    ...(o.untrusted ? { untrusted: o.untrusted } : {}),
  };
  try {
    await store.set(ref, doc);
  } catch {
    return undefined;
  }
  step.outputRef = ref;
  step.outputChars = full.length;
  return spillHint(ref, full.length - budget);
}

/** A web page's result as the model read it, to put its text away with its site and without the wrapping. */
const WRAPPED = /^<untrusted source="([^"]*)"[^>\n]*>\n[^\n]*\n---\n([\s\S]*)\n<\/untrusted>/;

/**
 * Put away the whole of older results that are about to be cut from the history, on the steps that made them, so the
 * model can read them back in place of making the call again. Answers with the ref of each, by the id of its call. A result
 * of an earlier run, or one that is kept already, is left as it is.
 */
export async function keepWhole(store: KvStore, runId: string, steps: readonly Step[], results: readonly { toolUseId: string; text: string }[]): Promise<Map<string, string>> {
  const refs = new Map<string, string>();
  for (const { toolUseId, text } of results) {
    const step = steps.find((s) => s.toolUseId === toolUseId);
    if (!step || step.outputRef) continue;
    const web = WRAPPED.exec(text);
    const body = web?.[2] ?? text;
    const ref = outputKey(runId, step.id);
    const doc: SpilledOutput = {
      v: 1, action: step.action ?? "tool", text: body.slice(0, SPILL_MAX_CHARS), chars: body.length,
      ...(body.length > SPILL_MAX_CHARS ? { truncated: true } : {}),
      ...(web ? { untrusted: { source: web[1] ?? "" } } : {}),
    };
    try {
      await store.set(ref, doc);
    } catch {
      continue;
    }
    step.outputRef = ref;
    step.outputChars = body.length;
    refs.set(toolUseId, ref);
  }
  return refs;
}

/** What the model gets in place of a long result it already has word for word, higher up in the same conversation. */
export function sameResultNote(tool: string, input: unknown, chars: number): string {
  const args = JSON.stringify(input ?? {});
  return `Nothing has changed: this is word for word the result of your earlier call ${tool}(${args.length > 200 ? `${args.slice(0, 200)}…` : args}), which is above in this conversation (${chars.toLocaleString("en-US")} chars). Use that one.`;
}

export interface ReadOutputOptions {
  offset?: number;
  length?: number;
  /** Allow the viewer to distinguish a failed store read from missing output. */
  reportReadError?: boolean;
  /** A regular expression (case-insensitive; a plain substring when it is not valid) to match lines against. */
  grep?: string;
  /** The viewer searches for the text typed, without regex or fallback widening. */
  literalGrep?: boolean;
  /**
   * Round two hundred and seventy-two (Stain): with `literalGrep`, a line the text typed is not in is matched again as the
   * viewer shows it (each card or routing number's digits hidden in place, one character for each of the line's), so words
   * copied from the screen ("card •••• 4242") find their line too. What is read and returned is the output as stored.
   */
  alsoShown?: (line: string) => string;
}

export interface ReadOutputResult {
  ref: string;
  /** The slice, or the matching lines (`<line>: <text>`) for a grep. */
  text: string;
  offset: number;
  length: number;
  total: number;
  /** Characters after this slice (0 at the end). */
  remaining: number;
  truncated?: boolean;
  matches?: number;
  /** Set when the search as asked matched nothing and a wider one was run instead: what that wider search was. */
  widened?: string;
  untrusted?: { source: string; flagged?: boolean };
}

// Lowercasing can expand a character (for example İ), shifting every subsequent match.
function originalIndex(line: string, lower: string, at: number): number {
  if (at < 0 || line.length === lower.length) return at;
  let offset = 0;
  for (const char of line) {
    at -= char.toLowerCase().length;
    if (at < 0) break;
    offset += char.length;
  }
  return offset;
}

/** Where offset `at` of `shown`, which has one character for each of `line`'s, falls in `line`; -1 stays -1. */
function sameCharIndex(line: string, shown: string, at: number): number {
  if (at < 0 || line.length === shown.length) return at;
  const a = [...line];
  const b = [...shown];
  let s = 0;
  let o = 0;
  for (let i = 0; i < b.length && s < at; i++) {
    s += (b[i] ?? "").length;
    o += (a[i] ?? "").length;
  }
  return o;
}

function literalMatcher(query: string, fold = (text: string) => text.toLowerCase()) {
  const needle = fold(query);
  return (line: string) => {
    const lower = fold(line);
    return originalIndex(line, lower, lower.indexOf(needle));
  };
}

function matcher(grep: string): (line: string) => number {
  try {
    const re = new RegExp(grep, "i");
    return (line) => line.search(re);
  } catch {
    return literalMatcher(grep);
  }
}

/** Read a slice (or the lines matching `grep`) of a spilled output; undefined when the ref is unknown or gone. */
export async function readStepOutput(store: KvStore, outputRef: string, opts: ReadOutputOptions = {}): Promise<ReadOutputResult | undefined> {
  if (typeof outputRef !== "string" || !outputRef.startsWith("out:")) return undefined;
  const raw = await store.get<unknown>(outputRef).catch((error: unknown) => {
    if (opts.reportReadError) throw error;
    return undefined;
  });
  const doc: SpilledOutput | undefined =
    typeof raw === "string" ? { v: 1, action: "tool", text: raw, chars: raw.length } : raw && typeof raw === "object" && typeof (raw as SpilledOutput).text === "string" ? (raw as SpilledOutput) : undefined;
  if (!doc) return undefined;
  const total = doc.text.length;
  const length = Math.max(1, Math.min(READ_OUTPUT_MAX, Math.floor(opts.length ?? READ_OUTPUT_DEFAULT)));
  const offset = Math.max(0, Math.min(total, Math.floor(opts.offset ?? 0)));
  const base = { ref: outputRef, total, ...(doc.truncated ? { truncated: true } : {}), ...(doc.untrusted ? { untrusted: doc.untrusted } : {}) };
  if (opts.grep?.trim()) {
    const query = opts.grep.trim();
    // A web page's result is kept as JSON, where the lines of its text are escaped: for a search they are lines all the same.
    const lineEnd = !opts.literalGrep && doc.untrusted ? /\n|\\n/ : "\n";
    const search = (locate: (line: string) => number, from: number) => {
      const lines = doc.text.slice(from).split(lineEnd);
      const firstLine = doc.text.slice(0, from).split(lineEnd).length;
      const hits: string[] = [];
      let matches = 0;
      let size = 0;
      for (let i = 0; i < lines.length; i++) {
        const at = locate(lines[i]);
        if (at < 0) continue;
        matches++;
        if (hits.length >= MAX_GREP_LINES || size >= length) continue;
        const prefix = `${firstLine + i}: `;
        const width = Math.min(500, Math.max(0, length - size - prefix.length));
        // Show the match even in minified output. Keep short lines and their original line numbers intact.
        const before = Math.min(Math.floor(width / 4), Math.max(0, width - query.length));
        const start = Math.max(0, Math.min(at - before, lines[i].length - width));
        const line = prefix + lines[i].slice(start, start + width);
        hits.push(line);
        size += line.length + 1;
      }
      return { text: hits.join("\n").slice(0, length), matches };
    };
    if (opts.literalGrep) {
      const literal = literalMatcher(query, foldOutputSearchCase);
      const shown = opts.alsoShown;
      const locate = shown
        ? (line: string) => {
            const at = literal(line);
            if (at >= 0) return at;
            const seen = shown(line);
            return seen === line ? -1 : sameCharIndex(line, seen, literal(seen));
          }
        : literal;
      const found = search(locate, offset);
      return { ...base, ...found, offset, length: found.text.length, remaining: 0 };
    }
    const asked = query.slice(0, 200);
    // A search that finds nothing is usually asked too narrowly (a phrase in another word order, or only from an
    // offset) and reads as "it is not there". Widen it one step at a time and say which step answered.
    const words = [...new Set(asked.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])];
    const wordIndex = (line: string, all: boolean) => {
      const lower = line.toLowerCase();
      let first = -1;
      for (const word of words) {
        const at = lower.indexOf(word);
        if (all && at < 0) return -1;
        if (at >= 0 && (first < 0 || at < first)) first = at;
      }
      return originalIndex(line, lower, first);
    };
    const attempts: { widened?: string; test: (line: string) => number; from: number }[] = [
      { test: matcher(asked), from: offset },
      ...(offset > 0 ? [{ widened: "the whole output, not only from the offset", test: matcher(asked), from: 0 }] : []),
      ...(words.length > 1
        ? [
            { widened: `lines with all of these words in any order: ${words.join(", ")}`, test: (line: string) => wordIndex(line, true), from: 0 },
            { widened: `lines with any of these words: ${words.join(", ")}`, test: (line: string) => wordIndex(line, false), from: 0 },
          ]
        : []),
    ];
    let found = search(attempts[0].test, attempts[0].from);
    let widened: string | undefined;
    for (const attempt of attempts.slice(1)) {
      if (found.matches > 0) break;
      const next = search(attempt.test, attempt.from);
      if (next.matches === 0) continue;
      found = next;
      widened = attempt.widened;
    }
    return { ...base, text: found.text, offset, length: found.text.length, remaining: 0, matches: found.matches, ...(widened ? { widened } : {}) };
  }
  const text = doc.text.slice(offset, offset + length);
  return { ...base, text, offset, length: text.length, remaining: Math.max(0, total - offset - text.length) };
}

/** A `read_output` result as the model reads it: the slice with its position, fenced as untrusted when it came from a page. */
export function readOutputForModel(r: ReadOutputResult): string {
  const head = r.matches !== undefined
    ? `${r.widened ? `Nothing matched the search as written, so it was widened to ${r.widened}. ` : ""}${r.matches} matching line${r.matches === 1 ? "" : "s"} in ${r.total.toLocaleString("en-US")} chars${r.truncated ? " (stored output was capped)" : ""}:`
    : `chars ${r.offset.toLocaleString("en-US")}–${(r.offset + r.length).toLocaleString("en-US")} of ${r.total.toLocaleString("en-US")}${r.remaining ? `; ${r.remaining.toLocaleString("en-US")} more after this (offset ${r.offset + r.length})` : "; end of output"}${r.truncated ? " (stored output was capped)" : ""}:`;
  const body = r.text || "(nothing)";
  if (!r.untrusted) return `${head}\n${body}`;
  const check = { web: true, source: r.untrusted.source, flagged: !!r.untrusted.flagged, reasons: [], notice: "", envelope: false } as Parameters<typeof wrapUntrusted>[1];
  return `${head}\n${wrapUntrusted("read_output", check, body)}`;
}
