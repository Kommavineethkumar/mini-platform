// Ask this folder (Labs): a file's text in passages, each with its lines. Pure: it only borrows Files' own table reader.
import { parseDelimited, separatorOf } from "../core";

export interface Unit {
  /** First and last line in the file, from 1. */
  from: number;
  to: number;
  text: string;
  /** The heading it stands under. */
  head?: string;
  /** Every heading above it. */
  trail?: string;
  /** What to look for in the open file, when that is not simply the lines of `text`. */
  probe?: string[];
}
export type Shape = "text" | "table" | "data";
export interface Split { shape: Shape; units: Unit[]; lines: number }

/** About a paragraph. Short ones under one heading go together, a long one is cut at its lines or sentences. */
export const SIZE = { join: 600, most: 900 };
const MAX_ROWS = 5000, MAX_RECORDS = 5000;

interface Line { text: string; n: number }
const linesOf = (text: string): Line[] => text.split(/\r\n|\r|\n/).map((line, i) => ({ text: line, n: i + 1 }));

/** A line longer than a passage, in pieces that end where a sentence or a word does. */
function pieces(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > SIZE.most) {
    const room = rest.slice(0, SIZE.most);
    const stop = Math.max(room.lastIndexOf(". "), room.lastIndexOf("? "), room.lastIndexOf("! "), room.lastIndexOf("。"));
    const cut = stop > SIZE.most / 3 ? stop + 1 : room.lastIndexOf(" ") > SIZE.most / 3 ? room.lastIndexOf(" ") : SIZE.most;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  return rest ? [...out, rest] : out;
}

function byParagraph(lines: readonly Line[], headingOf: (line: string) => { level: number; text: string } | undefined): Unit[] {
  const out: Unit[] = [], trail: { level: number; text: string }[] = [];
  let part: Line[] = [], size = 0, gap = false, fence = "", bare: Line | undefined;
  const flush = () => {
    while (part.length && !part[0]?.text.trim()) part.shift();
    while (part.length && !part[part.length - 1]?.text.trim()) part.pop();
    const first = part[0], last = part[part.length - 1];
    if (first && last) {
      const above = trail.map((h) => h.text), head = above[above.length - 1];
      out.push({ from: first.n, to: last.n, text: part.map((l) => l.text.trimEnd()).join("\n"), ...(head ? { head, trail: above.join(" ") } : {}) });
      bare = undefined;
    }
    part = []; size = 0; gap = false;
  };
  for (const line of lines) {
    const mark = /^\s*(```+|~~~+)/.exec(line.text)?.[1];
    if (mark) fence = fence ? (mark.startsWith(fence) ? "" : fence) : mark;
    const heading = fence || mark ? undefined : headingOf(line.text);
    if (heading) {
      flush();
      // A heading with nothing under it is still something the file says.
      if (bare && heading.level <= (trail[trail.length - 1]?.level ?? 0)) out.push({ from: bare.n, to: bare.n, text: trail[trail.length - 1]?.text ?? "" });
      while ((trail[trail.length - 1]?.level ?? 0) >= heading.level) trail.pop();
      trail.push(heading);
      bare = line;
      continue;
    }
    if (!line.text.trim()) { gap = part.length > 0; if (part.length) part.push(line); continue; }
    if (part.length && ((gap && size + line.text.length > SIZE.join) || size + line.text.length > SIZE.most)) flush();
    if (line.text.length > SIZE.most) { flush(); for (const text of pieces(line.text.trim())) { part = [{ text, n: line.n }]; flush(); } continue; }
    part.push(line); size += line.text.length; gap = false;
  }
  flush();
  if (bare) out.push({ from: bare.n, to: bare.n, text: trail[trail.length - 1]?.text ?? "" });
  return out;
}

const inlineMarks = (text: string) => text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`~]{1,3}/g, "").replace(/\s+#+\s*$/, "").trim();
const markdownHeading = (line: string) => { const m = /^ {0,3}(#{1,6})\s+(.+)$/.exec(line); return m?.[1] && m[2] ? { level: m[1].length, text: inlineMarks(m[2]) } : undefined; };

/** The text of a web page, line by line, so that a passage still knows where it is in the file. */
function htmlLines(source: string): { lines: Line[]; heads: Map<string, number> } {
  const blank = (s: string) => s.replace(/[^\n]+/g, " ");
  const heads = new Map<string, number>();
  // Two private signs mark where a block and a heading begin; the page's own are taken out first.
  const text = source.replace(/[\uE000\uE001]/g, "").replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/<(script|style|noscript|template|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, blank)
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi, (_, level: string, inner: string) => `\uE001\uE000${level}${inner.replace(/\n/g, " ")}\uE001${"\n".repeat((inner.match(/\n/g) ?? []).length)}`)
    .replace(/<\/?(p|div|section|article|li|ul|ol|tr|table|br|hr|blockquote|header|footer|main|dd|dt|dl|title|figure|pre)\b[^>]*>/gi, (tag) => `\uE001${tag.replace(/[^\n]+/g, "")}`)
    .replace(/<\/(td|th)\s*>/gi, " · ").replace(/<[^>]*>/g, blank)
    .replace(/&nbsp;|&#160;/gi, " ").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&amp;/gi, "&");
  const lines = linesOf(text).flatMap(({ text: line, n }) => line.split("\uE001").map((part) => {
    const h = /^\uE000(\d)(.*)$/.exec(part.trim()), clean = (h?.[2] ?? part).replace(/\s+/g, " ").replace(/^[\s·]+|[\s·]+$/g, "");
    if (h && clean) heads.set(clean, Number(h[1]));
    return { text: clean, n };
  }));
  return { lines, heads };
}

const cellWords = (names: readonly string[], cells: readonly string[]) => cells.map((cell, i) => cell.trim() ? `${names[i]?.trim() ? `${names[i]?.trim()}: ` : ""}${cell.trim()}` : "").filter(Boolean).join(" · ");

/** Each row with the heading of each cell, so that a row says what it is without the rest of the table. */
function tableUnits(text: string, delimiter: string): Unit[] {
  const rows = parseDelimited(text, delimiter, MAX_ROWS), names = rows[0] ?? [];
  let line = 1;
  return rows.flatMap((cells, i) => {
    const from = line, to = from + cells.reduce((n, cell) => n + (cell.match(/\r\n|\r|\n/g)?.length ?? 0), 0);
    line = to + 1;
    const said = cellWords(names, cells);
    return i === 0 || !said ? [] : [{ from, to, text: said, trail: names.join(" "), probe: [cells.join(" ")] }];
  });
}

/** The records of a JSON file: every group of plain values, named by where it stands. Nothing when it is not JSON. */
function dataUnits(source: string): Unit[] | undefined {
  let root: unknown;
  try { root = JSON.parse(source); } catch { return undefined; }
  const out: Unit[] = [], ends: number[] = [];
  for (let i = source.indexOf("\n"); i >= 0; i = source.indexOf("\n", i + 1)) ends.push(i);
  let cursor = 0, line = 1;
  /** Values are met in the order they are written, so each is looked for after the one before it. */
  const lineOf = (value: string) => {
    const at = source.indexOf(value, cursor);
    if (at >= 0) { cursor = at + value.length; while (line <= ends.length && (ends[line - 1] ?? 0) < at) line++; }
    return line;
  };
  const plain = (v: unknown): v is string | number | boolean => typeof v === "string" || typeof v === "number" || typeof v === "boolean";
  const visit = (value: unknown, path: readonly string[]) => {
    if (out.length >= MAX_RECORDS || path.length > 12 || typeof value !== "object" || value === null) return;
    let said: string[] = [], probe: string[] = [], from = 0, to = 0, size = 0;
    const flush = () => {
      if (said.length) out.push({ from, to, text: said.join(" · "), probe, ...(path.length ? { head: path.filter((p) => !/^\d+$/.test(p)).slice(-2).join(", ") || undefined, trail: path.join(" ") } : {}) });
      said = []; probe = []; from = 0; size = 0;
    };
    const list = Array.isArray(value);
    for (const [key, item] of Object.entries(value)) {
      if (plain(item) && item !== "") {
        const words = list ? String(item) : `${key}: ${item}`;
        if (size + words.length > SIZE.most) flush();
        if (!list) lineOf(JSON.stringify(key));
        to = lineOf(typeof item === "string" ? JSON.stringify(item).slice(1, -1) : String(item));
        if (!from) from = to;
        said.push(words.slice(0, SIZE.most)); probe.push(words); size += words.length;
      } else if (item && typeof item === "object") { flush(); visit(item, [...path, key]); }
    }
    flush();
  };
  visit(root, []);
  return out;
}

const extensionOf = (path: string) => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";

export function split(path: string, text: string): Split {
  const extension = extensionOf(path), source = text.replace(/^\uFEFF/, ""), lines = linesOf(source), total = lines.length;
  if (extension === "csv" || extension === "tsv") return { shape: "table", units: tableUnits(source, separatorOf(path, source)), lines: total };
  if (extension === "json") { const units = dataUnits(source); if (units) return { shape: "data", units, lines: total }; }
  if (extension === "html" || extension === "htm") {
    const page = htmlLines(source);
    return { shape: "text", units: byParagraph(page.lines, (line) => { const level = page.heads.get(line); return level ? { level, text: line } : undefined; }), lines: total };
  }
  const markdown = extension === "md" || extension === "markdown";
  return { shape: "text", units: byParagraph(lines, markdown ? markdownHeading : () => undefined), lines: total };
}

/** A passage as a person reads it: without Markdown's signs, on one line. */
export function plainText(text: string): string {
  return text.split("\n").map((line) => {
    if (/^\s*\|?[\s:|-]+\|?\s*$/.test(line) || /^\s*(```|~~~)/.test(line)) return "";
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(line), row = /^\s*\|(.*)\|\s*$/.exec(line);
    const said = inlineMarks((item?.[1] ?? row?.[1]?.replace(/\s*\|\s*/g, " · ") ?? line.replace(/^\s*>+\s?/, "").replace(/^\s*#{1,6}\s+/, "")));
    return said && (item || row) ? `\uE000${said}` : said;
  }).filter(Boolean).join(" ").replace(/\s+/g, " ").replace(/ ?\uE000/g, " · ").replace(/^[\s·]+/, "").trim();
}
