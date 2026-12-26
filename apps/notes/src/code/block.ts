// A piece of code kept in a note, from the Editor (docs/design/sources.md): how it is written, read back, and changed for the
// version the file holds now. Pure. It is readable Markdown and nothing else, a quote holding a block of code and its source:
//
//   > ```ts
//   > export function priceOf(stall: Stall): number {
//   > }
//   > ```
//   >
//   > — Source: priceOf · src/prices.ts, lines 12–18 · via Editor
//
// One written by hand in this form is the same thing. Anything beside those lines in the quote makes it an ordinary quote.
import { codePlace, isCodeSource, type CodeSource } from "@mini/sdk";
import type { Edit } from "../insert/rules";
import { lineStart } from "../placeView";
import { citesOf } from "../sources/parse";

/** Lines are numbered from 0, both ends included, as the preview numbers them. */
export interface CodeBlock { from: number; to: number; code: string; lang: string; source: CodeSource; via?: string }
/** What the file holds in its place now. */
export interface NewCode { line: number; to: number; text: string }

const QUOTED = /^\s{0,3}>\s?(.*)$/;
const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const LANG = /^[\w+#.-]{1,20}$/;
/** The lines a source line names, right before who sent it or at its end. */
const LINES = /, (?:line \d+|lines \d+[–-]\d+)(?=(?: · via [^·]*)?\s*$)/;

/** `code` as the lines of a quoted block. The fence is longer than any run of backquotes in it, so the code cannot close it early. */
function fenced(code: string, lang: string): string[] {
  const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map((run) => run.length)), mark = "`".repeat(longest + 1);
  return [`${mark}${LANG.test(lang) ? lang : ""}`, ...code.split("\n"), mark].map((l) => `> ${l}`.trimEnd());
}

/** The whole piece as Markdown. */
export function codeMarkdown({ code, lang = "", source, via }: { code: string; lang?: string; source: CodeSource; via?: string }): string {
  const title = (source.title ?? "").replace(/\[/g, "(").replace(/\]/g, ")");
  return [...fenced(code, lang), ">", `> — Source: ${[title, codePlace(source), via ? `via ${via}` : ""].filter(Boolean).join(" · ")}`].join("\n");
}

/** Every piece of code kept in a note, in the order they stand. */
export function codeBlocks(text: string): CodeBlock[] {
  const cites = citesOf(text).filter((c) => c.form === "source" && isCodeSource(c.place));
  if (!cites.length) return [];
  const lines = text.split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l)), quoted = (n: number) => QUOTED.exec(lines[n] ?? "")?.[1];
  return cites.flatMap(({ line, place, via }) => {
    let from = line;
    while (quoted(from - 1) !== undefined) from--;
    // The source is the quote's last line, and the block of code all there is before it.
    if (quoted(line + 1) !== undefined || !isCodeSource(place)) return [];
    const inner = Array.from({ length: line - from }, (_, n) => quoted(from + n) ?? "");
    while (inner.length && !inner.at(-1)?.trim()) inner.pop();
    const open = FENCE.exec(inner[0] ?? ""), mark = open?.[1] ?? "", close = FENCE.exec(inner.at(-1) ?? ""), body = inner.slice(1, -1);
    const closes = (m: RegExpExecArray | null) => m?.[1]?.[0] === mark[0] && (m?.[1]?.length ?? 0) >= mark.length && !m?.[2]?.trim();
    if (!mark || inner.length < 3 || !closes(close) || body.some((l) => closes(FENCE.exec(l))) || !body.some((l) => l.trim())) return [];
    return [{ from, to: line, code: body.join("\n"), lang: open?.[2]?.trim().split(/\s+/)[0] ?? "", source: place, ...(via ? { via } : {}) }];
  });
}

/** The same piece whatever moved around it in the note: where it is from and what it says. */
export const blockKey = ({ source: { path, line, to }, code }: CodeBlock): string => JSON.stringify([path, line, to ?? line, code]);

/** The piece with the file's own version in it: the code and its line numbers change, every other word of the note stays. */
export function takeEdit(text: string, block: CodeBlock, now: NewCode): Edit {
  const from = lineStart(text, block.from), last = lineStart(text, block.to), end = text.indexOf("\n", last), stop = end < 0 ? text.length : end;
  const eol = text.slice(from, stop).includes("\r\n") ? "\r\n" : "\n", place = codePlace({ path: "", line: now.line, to: now.to });
  const insert = [...fenced(now.text, block.lang), ">", text.slice(last, stop).replace(LINES, place)].join(eol);
  return { from, to: stop, insert, selFrom: from, selTo: from };
}
