// Markdown and code as plain blocks for the launcher's preview (palette/peekKinds.ts says what is shown, palette/Peek.tsx draws it).
// Every block holds words only: no HTML, no address to follow and no picture to fetch, so nothing in a note can act here.

/** A run of words with one look. */
export interface Span { t: string; bold?: true; slant?: true; code?: true; struck?: true }

export type PeekBlock =
  | { is: "text" | "quote"; spans: Span[] }
  | { is: "head"; level: 1 | 2 | 3; spans: Span[] }
  /** A list row. `done` is there only for a to-do. */
  | { is: "item"; depth: number; mark: string; done?: boolean; spans: Span[] }
  | { is: "table"; rows: Span[][][] }
  /** Lines as they are written. `from` is the number of the first one, when lines are numbered; `hit` the number of the matched one. */
  | { is: "code"; lines: string[]; from?: number; hit?: number }
  | { is: "facts"; rows: [name: string, value: string][] }
  | { is: "said"; who: string; blocks: PeekBlock[] }
  | { is: "rule" }
  /** Our own words about what is shown, never the thing's. */
  | { is: "about"; text: string };

/** A line longer than this is not something a person wrote by hand; the rest of it is left out. */
const LINE_MAX = 2_000;
/** A preview reads this many lines of a text at most. */
const LINES_MAX = 4_000;

const ADDRESS = String.raw`\((?:[^()\s]|\([^()\s]*\))*(?:[ \t]+"[^"]*")?\)`;
const INLINE = new RegExp([
  String.raw`\\(?<plain>[!-/:-@[-\x60{-~])`,
  String.raw`(?<ticks>\x60+)(?<code>.+?)\k<ticks>(?!\x60)`,
  String.raw`!\[(?<picture>[^\]\n]*)\]${ADDRESS}`,
  String.raw`!?\[\[(?<page>[^\]|\n]+)(?:\|(?<shown>[^\]\n]+))?\]\]`,
  String.raw`\[(?<link>[^\]\n]+)\](?<to>${ADDRESS})`,
  String.raw`<(?<bare>https?://[^>\s]+)>`,
  String.raw`\*\*(?<bold>[^\n]+?)\*\*(?!\*)`,
  String.raw`(?<![\w_])__(?<boldU>[^\n]+?)__(?!\.?\w)`,
  String.raw`~~(?<struck>[^~\n]+)~~`,
  String.raw`\*(?<slant>[^*\s](?:[^*\n]*[^*\s])?)\*`,
  String.raw`(?<![\w_])_(?<slantU>[^_\s](?:[^_\n]*[^_\s])?)_(?!\.?\w)`,
].join("|"), "g");

type Look = Omit<Span, "t">;

function push(out: Span[], t: string, look: Look): void {
  if (!t) return;
  const last = out[out.length - 1];
  if (last && last.bold === look.bold && last.slant === look.slant && last.code === look.code && last.struck === look.struck) last.t += t;
  else out.push({ t, ...look });
}

/** Given for words that somebody else's app wrote: a link then says where it goes as well, in the words this answers. */
type SayAddress = ((address: string) => string) | undefined;

function inline(text: string, look: Look, out: Span[], deep: number, addresses: SayAddress): Span[] {
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    const g = m.groups ?? {};
    push(out, text.slice(at, m.index), look);
    at = m.index + m[0].length;
    const inside = (t: string, more: Look = {}) => { if (deep > 4) push(out, t, { ...look, ...more }); else inline(t, { ...look, ...more }, out, deep + 1, addresses); };
    if (g.plain !== undefined) push(out, g.plain, look);
    else if (g.code !== undefined) push(out, g.code.trim() || g.code, { ...look, code: true });
    else if (g.picture !== undefined) push(out, g.picture.trim() ? `Picture: ${g.picture.trim()}` : "Picture", look);
    else if (g.page !== undefined) push(out, (g.shown ?? g.page).trim(), look);
    else if (g.link !== undefined) {
      inside(g.link);
      const to = addresses ? (g.to ?? "").slice(1, -1).trim().split(/\s/)[0] : "";
      if (to && to !== g.link.trim()) push(out, ` (${addresses?.(to)})`, look);
    }
    else if (g.bare !== undefined) push(out, g.bare, look);
    else if (g.bold !== undefined || g.boldU !== undefined) inside(g.bold ?? g.boldU ?? "", { bold: true });
    else if (g.struck !== undefined) inside(g.struck, { struck: true });
    else inside(g.slant ?? g.slantU ?? "", { slant: true });
  }
  push(out, text.slice(at), look);
  return out;
}

/** One line's words, with their looks and without the marks that made them. */
export const spansOf = (text: string, addresses?: SayAddress): Span[] => inline(text.slice(0, LINE_MAX), {}, [], 0, addresses);
/** One line's words alone. */
export const wordsOf = (text: string): string => spansOf(text).map((s) => s.t).join("");

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const HEADING = /^\s{0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const RULE = /^\s{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const UNDERLINE = /^\s{0,3}={3,}\s*$/;
const QUOTE = /^\s{0,3}>[ \t]?(.*)$/;
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
const TASK = /^\[([ xX])\](?:[ \t]+(.*))?$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

const cells = (line: string, addresses: SayAddress): Span[][] =>
  line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((c) => spansOf(c.trim(), addresses));

/** The settings some tools keep between two `---` lines at the top of a note. They are not its words. */
function withoutSettings(lines: string[]): string[] {
  if (lines[0]?.trim() !== "---") return lines;
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end < 2 || end > 40 || !/^[\w-]+:/.test(lines[1] ?? "")) return lines;
  return lines.slice(end + 1);
}

/** `text`, written in Markdown, as blocks a person can read. `addresses`: each link says where it goes, after its words. */
export function readable(text: string, addresses?: SayAddress): PeekBlock[] {
  // A pasted picture is kept in the note itself as one very long address: out before anything is cut to length.
  const lines = withoutSettings(text.replace(/\(data:[^)\s]*\)/g, "(data:)").replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/, LINES_MAX));
  const out: PeekBlock[] = [];
  let fence: { mark: string; lines: string[] } | null = null;
  /** Whether the line before was blank, so the next words start a block of their own. */
  let apart = true;
  const add = (b: PeekBlock) => { out.push(b); apart = false; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const f = FENCE.exec(line);
    if (fence) {
      if (f?.[1]?.[0] === fence.mark[0] && (f?.[1]?.length ?? 0) >= fence.mark.length && !f?.[2]?.trim()) { fence = null; apart = true; }
      else fence.lines.push(line.slice(0, LINE_MAX));
      continue;
    }
    if (f?.[1]) { fence = { mark: f[1], lines: [] }; add({ is: "code", lines: fence.lines }); continue; }
    if (!line.trim()) { apart = true; continue; }
    const last = apart ? undefined : out[out.length - 1];
    const h = HEADING.exec(line);
    if (h) { add({ is: "head", level: Math.min(3, h[1]?.length ?? 1) as 1 | 2 | 3, spans: spansOf(h[2] ?? "", addresses) }); apart = true; continue; }
    if (UNDERLINE.test(line) && last?.is === "text") { out[out.length - 1] = { is: "head", level: 1, spans: last.spans }; apart = true; continue; }
    if (RULE.test(line)) { add({ is: "rule" }); apart = true; continue; }
    const quote = QUOTE.exec(line);
    if (quote) {
      const words = spansOf((quote[1] ?? "").replace(/^(?:>[ \t]?)+/, "").replace(/^\[!\w+\][-+]?[ \t]*/, "").replace(/^#{1,6}[ \t]+/, ""), addresses);
      if (last?.is === "quote") last.spans.push({ t: "\n" }, ...words); else add({ is: "quote", spans: words });
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      const task = TASK.exec(item[3] ?? "");
      const depth = Math.min(4, Math.floor((item[1] ?? "").replace(/\t/g, "  ").length / 2));
      const mark = /\d/.test(item[2] ?? "") ? (item[2] ?? "").replace(")", ".") : "•";
      add({ is: "item", depth, mark, ...(task ? { done: task[1] !== " " } : {}), spans: spansOf(task ? task[2] ?? "" : item[3] ?? "", addresses) });
      continue;
    }
    if (line.includes("|") && TABLE_RULE.test(lines[i + 1] ?? "") && (lines[i + 1] ?? "").includes("-")) {
      const rows = [cells(line, addresses)];
      for (i += 2; i < lines.length && (lines[i] ?? "").includes("|"); i++) rows.push(cells(lines[i] ?? "", addresses));
      i--;
      add({ is: "table", rows });
      apart = true;
      continue;
    }
    const words = spansOf(line.trim(), addresses);
    if (last && (last.is === "text" || last.is === "quote" || last.is === "item")) last.spans.push({ t: "\n" }, ...words);
    else add({ is: "text", spans: words });
  }
  return out;
}

/** The words to mark, from what was typed: single letters only when nothing longer was typed. */
export function typedWords(query: string): string[] {
  const all = [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))];
  const long = all.filter((w) => w.length > 1);
  return (long.length ? long : all).slice(0, 12);
}

/** Up to this many letters stand in the middle of any word, and "do" is in every "To do". */
const SHORT = 2;
/** Longer words that say nothing by themselves, and are in every text. */
const LITTLE: ReadonlySet<string> = new Set(["the", "and", "for", "with", "from", "that", "this", "are", "was"]);
/** The typed words worth marking: what was typed for its own sake, so the little words of a longer query are left. */
export function markWords(query: string): string[] {
  const words = typedWords(query).filter((w) => /[\p{L}\p{N}]/u.test(w)), long = words.filter((w) => !LITTLE.has(w) && (w.length > SHORT || !/^\p{Script=Latin}+$/u.test(w)));
  return long.length ? long : words;
}
const quoted = (w: string): string => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A short word is marked only where a word starts with it. Some languages put no space between words, so theirs are marked anywhere. */
const asMark = (w: string): string => (w.length <= SHORT && /^\p{Script=Latin}+$/u.test(w) ? `(?<![\\p{L}\\p{N}])${quoted(w)}` : quoted(w));

/** `text` cut where the typed words stand in it, so they can be marked. */
export function markParts(text: string, words: readonly string[]): { t: string; hit: boolean }[] {
  if (!words.length || !text) return [{ t: text, hit: false }];
  const any = [...words].sort((a, b) => b.length - a.length).map(asMark).join("|");
  const out: { t: string; hit: boolean }[] = [];
  let at = 0;
  for (const m of text.matchAll(new RegExp(any, "giu"))) {
    if (m.index > at) out.push({ t: text.slice(at, m.index), hit: false });
    out.push({ t: m[0], hit: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ t: text.slice(at), hit: false });
  return out;
}

const saysAny = (text: string, words: readonly string[]) => { const t = text.toLowerCase(); return words.some((w) => t.includes(w)); };

/** A block's own words, to look for the typed ones in. */
export function blockWords(b: PeekBlock): string {
  switch (b.is) {
    case "text": case "quote": case "head": case "item": return b.spans.map((s) => s.t).join("");
    case "table": return b.rows.flat(2).map((s) => s.t).join(" ");
    case "code": return b.lines.join("\n");
    case "facts": return b.rows.map((r) => r[1]).join(" ");
    case "said": return b.blocks.map(blockWords).join("\n");
    default: return "";
  }
}

/** At most `most` blocks: the first ones, or, when the typed words first stand further down than that, the ones around them. */
export function fewBlocks(blocks: PeekBlock[], words: readonly string[], most: number): PeekBlock[] {
  if (blocks.length <= most) return blocks;
  const at = blocks.findIndex((b) => saysAny(blockWords(b), words));
  const from = at < most ? 0 : at - 2;
  const end = from + most;
  return [
    ...(from > 0 ? [{ is: "about" as const, text: "Starts further down, where your words are." }] : []),
    ...blocks.slice(from, end),
    ...(end < blocks.length ? [{ is: "about" as const, text: "There is more. Open it to read the rest." }] : []),
  ];
}

const BEFORE = 3;
/** A longer line is cut in a file's preview, around the typed words when it holds them. */
const WIDE = 240;

function cutLine(line: string, words: readonly string[]): string {
  if (line.length <= WIDE) return line;
  const lower = line.toLowerCase();
  const at = Math.min(...words.map((w) => lower.indexOf(w)).filter((n) => n >= 0), line.length);
  const from = at < line.length && at > WIDE - 40 ? at - 40 : 0;
  return `${from ? "…" : ""}${line.slice(from, from + WIDE)}${from + WIDE < line.length ? "…" : ""}`;
}

/**
 * The part of a file around its matched line (the first lines when there is none), numbered as the file numbers them. An
 * app that only says the file holds the words leaves the line to be found here.
 */
export function excerpt(text: string, o: { line?: number; query: string; most: number; before?: number }): PeekBlock[] {
  const lines = text.replace(/\r?\n$/, "").split(/\r?\n/);
  const words = typedWords(o.query);
  const whole = o.query.trim().toLowerCase();
  const find = (test: (l: string) => boolean) => lines.findIndex((l) => test(l.toLowerCase()));
  let hit = o.line && o.line <= lines.length ? o.line - 1 : -1;
  if (hit < 0 && whole) hit = find((l) => l.includes(whole));
  if (hit < 0 && words.length) hit = find((l) => words.every((w) => l.includes(w)));
  const from = Math.max(0, Math.min(hit - (o.before ?? BEFORE), lines.length - o.most));
  const shown = lines.slice(from, from + o.most).map((l) => cutLine(l, words));
  return [
    { is: "code", lines: shown, from: from + 1, ...(hit >= 0 ? { hit: hit + 1 } : {}) },
    ...(shown.length < lines.length ? [{ is: "about" as const, text: `Lines ${from + 1} to ${from + shown.length} of ${lines.length.toLocaleString("en-US")}.` }] : []),
  ];
}
