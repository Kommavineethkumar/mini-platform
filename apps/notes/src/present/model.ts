// A note as slides (present/): where it is cut, how each slide is laid out, and which words are for the speaker only. Pure: text in,
// slides out, each still in the note's own Markdown so that it is drawn by the same hand as Preview (markdown.tsx). Saving a
// PowerPoint file is another reader of the same text (@mini/deck/flow): that one draws boxes for another program.
//
// A new slide begins at each large heading and at each rule (---). What does not fit goes on to the next slide under the same title.
import { isDiagram } from "../rich/diagram";
import { boxAt } from "../rich/read";

export type Layout = "diagram" | "title" | "section" | "statement" | "text" | "list" | "quote" | "picture" | "side" | "table" | "code" | "columns";
export interface Slide {
  layout: Layout;
  /** The words of its heading, in Markdown; "" for one that has none. */
  title: string;
  /** Under the title of the first slide. */
  sub?: string;
  /** Markdown: one part, the columns side by side, or, for "side", the picture and the words beside it. */
  parts: string[];
  /** For the speaker only. */
  notes: string;
  /** The 0-based line of the note it starts on. */
  line: number;
  /** It goes on from the slide before, under the same title. */
  more?: true;
  /** How full it is, 1 for a slide's worth: a slide with little on it is set larger. */
  full: number;
}

type Kind = "heading" | "para" | "list" | "quote" | "table" | "code" | "picture" | "rule" | "note" | "box" | "diagram";
interface Block { kind: Kind; lines: string[]; line: number; level?: number; words?: string; /** A note's last line. */ to?: number }

/** A longer first line is text, not a title: as in the list and in Preview (markdown.tsx). */
const TITLE_MAX = 80;
const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const PICTURES = /^\s*(?:!\[[^\]\n]*\]\([^)\s]+\)\s*)+$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
/** "Speaker notes: …", also in bold or as a quote: what comes after it on this slide is for the speaker. */
const SPEAKER = /^\s*(?:>\s*)?(?:\*\*|__|\*|_)?\s*speaker(?:['’]s)? notes?\s*(?::\s*(?:\*\*|__|\*|_)?|(?:\*\*|__|\*|_)\s*:)\s*(.*)$/i;
const FOOT = /^\s{0,3}\[\^([^\]\s]+)\]:\s/;

/** The text's blocks, one after the other. Comments (<!-- -->) are the speaker's. */
export function blocksOf(text: string): Block[] {
  const rows = text.replace(/\r\n?/g, "\n").split("\n"), out: Block[] = [];
  let i = 0;
  // Settings some tools write at the very top.
  if (rows[0] === "---") { const end = rows.indexOf("---", 1); if (end > 0 && rows.slice(1, end).every((r) => !r.trim() || /^[\w-]+\s*:|^\s*-\s|^\s{2,}/.test(r))) i = end + 1; }
  const marks = new Set(rows.flatMap((r) => { const m = FOOT.exec(r); return m?.[1] ? [m[1]] : []; }));
  const clean = (row: string) => (marks.size ? row.replace(/\[\^([^\]\s]+)\]/g, (all, name: string) => (marks.has(name) ? "" : all)) : row);
  const starts = (at: number): boolean => { const r = rows[at] ?? ""; return FENCE.test(r) || HEADING.test(r) || RULE.test(r) || QUOTE.test(r) || ITEM.test(r) || PICTURES.test(r) || SPEAKER.test(r) || FOOT.test(r) || r.trimStart().startsWith("<!--") || tableAt(at); };
  const tableAt = (at: number): boolean => { const r = rows[at] ?? "", next = rows[at + 1] ?? ""; return r.includes("|") && next.includes("|") && TABLE_RULE.test(next); };
  while (i < rows.length) {
    const row = rows[i] ?? "", line = i;
    if (!row.trim()) { i++; continue; }
    const fence = FENCE.exec(row);
    if (fence?.[1]) {
      const own = fence[1], lines = [row];
      for (i++; i < rows.length; i++) { lines.push(rows[i] ?? ""); const close = FENCE.exec(rows[i] ?? ""); if (close?.[1] && close[1][0] === own[0] && close[1].length >= own.length && !close[2]?.trim()) { i++; break; } }
      out.push({ kind: isDiagram(fence[2]?.trim().split(/\s+/)[0]) ? "diagram" : "code", lines, line });
      continue;
    }
    if (row.trimStart().startsWith("<!--")) {
      const lines = [row];
      while (!(lines[lines.length - 1] ?? "").includes("-->") && i + 1 < rows.length) lines.push(rows[++i] ?? "");
      i++;
      out.push({ kind: "note", lines: [lines.join("\n").replace(/^\s*<!--+/, "").replace(/--+>[\s\S]*$/, "").trim()], line, to: i - 1 });
      continue;
    }
    if (FOOT.test(row)) { i++; while (i < rows.length && /^\s{2,}\S/.test(rows[i] ?? "")) i++; continue; }
    const speaker = SPEAKER.exec(row);
    if (speaker) {
      // Up to the next slide: whatever is under the words belongs to them.
      const lines = [speaker[1] ?? ""];
      for (i++; i < rows.length && !RULE.test(rows[i] ?? "") && !HEADING.test(rows[i] ?? ""); i++) lines.push((rows[i] ?? "").replace(/^\s*>\s?/, ""));
      out.push({ kind: "note", lines: [lines.join("\n").replace(/^\*\*\s*/, "").trim()], line, to: i - 1 });
      continue;
    }
    const heading = HEADING.exec(row);
    if (heading) { out.push({ kind: "heading", lines: [clean(row)], line, level: heading[1]?.length ?? 1, words: clean(heading[2] ?? "") }); i++; continue; }
    if (RULE.test(row)) { out.push({ kind: "rule", lines: [row], line }); i++; continue; }
    if (tableAt(i)) { const lines: string[] = []; while (i < rows.length && (rows[i] ?? "").trim() && (rows[i] ?? "").includes("|")) lines.push(clean(rows[i++] ?? "")); out.push({ kind: "table", lines, line }); continue; }
    if (PICTURES.test(row)) { const lines: string[] = []; while (i < rows.length && PICTURES.test(rows[i] ?? "")) lines.push(rows[i++] ?? ""); out.push({ kind: "picture", lines, line }); continue; }
    // A box (rich/), whole: its first line gives its kind and name.
    const box = QUOTE.test(row) ? boxAt((n) => rows[n], i) : null;
    if (box) { out.push({ kind: "box", lines: rows.slice(i, box.to).map(clean), line }); i = box.to; continue; }
    if (QUOTE.test(row)) { const lines: string[] = []; while (i < rows.length && QUOTE.test(rows[i] ?? "") && !SPEAKER.test(rows[i] ?? "")) lines.push(clean(rows[i++] ?? "")); out.push({ kind: "quote", lines, line }); continue; }
    if (ITEM.test(row)) {
      const lines: string[] = [];
      while (i < rows.length) {
        const r = rows[i] ?? "";
        if (ITEM.test(r) && !SPEAKER.test(r)) lines.push(clean(r));
        // The rest of an item written over several lines goes on in it.
        else if (r.trim() && /^\s+/.test(r) && !starts(i) && lines.length) lines[lines.length - 1] += ` ${clean(r).trim()}`;
        // An empty line between two items does not end the list.
        else if (!r.trim() && ITEM.test(rows[i + 1] ?? "")) { /* on to the next */ } else break;
        i++;
      }
      out.push({ kind: "list", lines, line });
      continue;
    }
    const lines = [clean(row)];
    for (i++; i < rows.length && (rows[i] ?? "").trim() && !starts(i); i++) lines.push(clean(rows[i] ?? ""));
    out.push({ kind: "para", lines, line });
  }
  return out;
}

const bare = (item: string) => item.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "");
const plain = (s: string) => s.replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1").replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/[*_`~]/g, "").trim();
/** Lines a slide has room for under its title. */
const ROOM = 11;
const over = (words: string, across: number) => Math.max(1, Math.ceil(plain(words).length / across));
const cellsOf = (row: string) => row.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/);
/** Lines a block takes, about. */
function tall(b: Block): number {
  switch (b.kind) {
    case "heading": return 1.6;
    case "list": return b.lines.reduce((n, l) => n + over(bare(l), 72) + 0.3, 0);
    case "quote": return b.lines.reduce((n, l) => n + over(l, 54), 1);
    case "table": { const cols = Math.max(1, cellsOf(b.lines[0] ?? "").length); return b.lines.reduce((n, l, i) => (i === 1 ? n : n + 0.45 + Math.max(...cellsOf(l).map((c) => over(c, 88 / cols)))), 0) * 0.9; }
    case "code": return (b.lines.length - 1) * 0.72 + 1;
    case "box": return b.lines.reduce((n, l) => n + over(l, 62), 1.2);
    case "picture": case "diagram": return 7;
    default: return b.lines.reduce((n, l) => n + over(l, 66), 0) + 0.5;
  }
}
const heavy = (all: readonly Block[]) => all.reduce((n, b) => n + tall(b), 0);

/** A block too long for one slide, in pieces that each fit; none is cut inside a line, an item or a row. */
function pieces(b: Block): Block[] {
  if (tall(b) <= ROOM) return [b];
  // Shared out evenly: five slides of six lines, not four full ones and one with a single line.
  const share = Math.min(ROOM, (tall(b) / Math.ceil(tall(b) / ROOM)) * 1.06);
  const cut = (lines: readonly string[], make: (part: string[]) => string[], whole: (l: string) => boolean = () => true): Block[] => {
    const out: Block[] = [];
    let part: string[] = [], from = 0;
    lines.forEach((l, i) => {
      if (part.length && whole(l) && tall({ ...b, lines: make([...part, l]) }) > share) { out.push({ ...b, lines: make(part), line: b.line + from }); part = []; from = i; }
      part.push(l);
    });
    if (part.length) out.push({ ...b, lines: make(part), line: b.line + from });
    return out;
  };
  if (b.kind === "table") { const [head = "", rule = ""] = b.lines; return cut(b.lines.slice(2), (p) => [head, rule, ...p]); }
  if (b.kind === "code") { const open = b.lines[0] ?? "```", last = b.lines[b.lines.length - 1] ?? "", closed = b.lines.length > 1 && FENCE.test(last); return cut(b.lines.slice(1, closed ? -1 : undefined), (p) => [open, ...p, closed ? last : FENCE.exec(open)?.[1] ?? "```"]); }
  if (b.kind === "list") { const least = Math.min(...b.lines.map((l) => /^\s*/.exec(l)?.[0].length ?? 0)); const parts = cut(b.lines, (p) => p, (l) => (/^\s*/.exec(l)?.[0].length ?? 0) <= least); return parts.length > 1 ? parts : cut(b.lines, (p) => p); }
  if (b.kind === "para") { const sentences = b.lines.join("\n").split(/(?<=[.!?…。！？]["'”’)]*)\s+/); return cut(sentences, (p) => [p.join(" ")]); }
  return [b];
}

interface Draft { title: string; line: number; level: number; blocks: Block[]; notes: string[] }
const md = (all: readonly Block[]) => all.map((b) => b.lines.join("\n")).join("\n\n");

/** One slide's words as a layout, or null when they have to be told over several. `pictures`: they can be drawn. */
function layOut(d: Draft, pictures: boolean): Omit<Slide, "title" | "notes" | "line"> | null {
  const { blocks } = d, only = blocks.length === 1 ? blocks[0] : undefined, w = heavy(blocks), full = w / ROOM;
  if (!blocks.length) return { layout: "section", parts: [], full: 0 };
  const pics = blocks.filter((b) => b.kind === "picture"), rest = blocks.filter((b) => b.kind !== "picture");
  if (pictures && pics.length) {
    if (!rest.length) return pics.length === 1 ? { layout: "picture", parts: [md(pics)], full: 1 } : null;
    if (pics.length === 1 && !rest.some((b) => b.kind === "table" || b.kind === "code" || b.kind === "diagram") && heavy(rest) * 1.7 <= ROOM * 1.3) return { layout: "side", parts: [md(pics), md(rest)], full: heavy(rest) * 1.7 / ROOM };
    return null;
  }
  // Two or three smaller headings, each with little under it, stand side by side.
  const heads = blocks.flatMap((b, i) => (b.kind === "heading" ? [i] : []));
  if (heads[0] === 0 && (heads.length === 2 || heads.length === 3) && new Set(heads.map((i) => blocks[i]?.level)).size === 1 && !blocks.some((b) => b.kind === "table" || b.kind === "code" || b.kind === "diagram")) {
    const parts = heads.map((from, k) => blocks.slice(from, heads[k + 1])), most = Math.max(...parts.map(heavy)) * (heads.length === 2 ? 1.6 : 2.2);
    if (parts.every((p) => p.length > 1) && most <= ROOM * 1.25) return { layout: "columns", parts: parts.map(md), full: most / ROOM };
  }
  if (only?.kind === "diagram") return { layout: "diagram", parts: [md(blocks)], full: 1 };
  if (only?.kind === "quote") return { layout: "quote", parts: [md(blocks)], full };
  if (blocks.length === 2 && blocks[0]?.kind === "quote" && blocks[1]?.kind === "para" && /^\s*(?:[-–—]|--)\s*\S/.test(blocks[1].lines[0] ?? "")) return { layout: "quote", parts: [md([blocks[0]]), blocks[1].lines.join(" ").replace(/^\s*[-–—]+\s*/, "")], full };
  if (only?.kind === "para" && plain(only.lines.join(" ")).length <= 140 && only.lines.length <= 2) return { layout: "statement", parts: [md(blocks)], full };
  if (only?.kind === "list") {
    const flat = only.lines.every((l) => /^\S/.test(l)), short = only.lines.every((l) => plain(l).length <= 44), half = Math.ceil(only.lines.length / 2);
    if (flat && short && only.lines.length >= 8 && only.lines.length <= 18) return { layout: "columns", parts: [only.lines.slice(0, half).join("\n"), only.lines.slice(half).join("\n")], full: heavy([{ ...only, lines: only.lines.slice(0, half) }]) / ROOM };
  }
  if (w > ROOM) return null;
  if (only?.kind === "list") return { layout: "list", parts: [md(blocks)], full };
  const main = blocks.filter((b) => b.kind !== "para");
  if (main.length === 1 && blocks.length <= 2 && (main[0]?.kind === "table" || main[0]?.kind === "code")) return { layout: main[0].kind, parts: [md(blocks)], full };
  return { layout: "text", parts: [md(blocks)], full };
}

/** At most this many, so a note of any length still opens. */
export const MAX_SLIDES = 300;

export function slidesOf(text: string, { pictures = true }: { pictures?: boolean } = {}): Slide[] {
  // A picture that cannot be drawn here is its words, as in Preview.
  const all = blocksOf(text).map((b): Block => (b.kind === "picture" && !pictures ? { ...b, kind: "para" } : b)), out: Slide[] = [];
  // The title is the note's first line with words, as everywhere in Notes. A line of rules or a picture may stand over it.
  const at = all.findIndex((b) => b.kind !== "picture" && b.kind !== "rule" && b.kind !== "note"), first = all[at];
  const named = first && ((first.kind === "heading") || (first.kind === "para" && plain(first.lines[0] ?? "").length <= TITLE_MAX)) ? first : undefined;
  const drafts: Draft[] = [];
  let here: Draft | null = null;
  const begin = (title: string, line: number, level: number): Draft => { here = { title, line, level, blocks: [], notes: [] }; drafts.push(here); return here; };
  const levels = all.filter((b) => b.kind === "heading" && b !== named).map((b) => b.level ?? 1), split = Math.max(2, levels.length ? Math.min(...levels) : 2);
  let sub: string | undefined, titled: Draft | null = null;
  for (const b of all) {
    const now = here as Draft | null;
    if (b === named) {
      const above = drafts.splice(0);
      titled = begin(b.kind === "heading" ? b.words ?? "" : (b.lines[0] ?? "").trim(), b.line, 0);
      for (const d of above) { titled.notes.push(...d.notes); if (d.blocks.length) { drafts.push({ ...d, title: "" }); } }
      const under = b.kind === "para" ? b.lines.slice(1) : [];
      if (under.length) titled.blocks.push({ kind: "para", lines: under, line: b.line + 1 });
    } else if (b.kind === "note") (now ?? begin("", b.line, 9)).notes.push(b.lines[0] ?? "");
    else if (b.kind === "rule") { if (now && (now.title || now.blocks.length || now.notes.length)) begin("", b.line, 9); }
    else if (b.kind === "heading" && (b.level ?? 1) <= split) { if (now && !now.title && !now.blocks.length) { now.title = b.words ?? ""; now.line = b.line; now.level = b.level ?? 1; } else begin(b.words ?? "", b.line, b.level ?? 1); }
    else { const d = now ?? begin("", b.line, 9); if (!d.title && !d.blocks.length) d.line = b.line; d.blocks.push(b); }
  }
  // Under the note's title, a line or two is its subtitle; more than that is a slide of its own.
  if (titled) {
    const lead = titled.blocks[0];
    if (lead?.kind === "para" && plain(lead.lines.join(" ")).length <= 160) { sub = lead.lines.join("\n"); titled.blocks.shift(); }
    if (titled.blocks.length) { drafts.splice(drafts.indexOf(titled) + 1, 0, { title: "", line: titled.blocks[0]?.line ?? titled.line, level: 9, blocks: titled.blocks, notes: [] }); titled.blocks = []; }
  }
  for (const d of drafts) {
    if (out.length >= MAX_SLIDES) break;
    const notes = d.notes.filter(Boolean).join("\n\n"), base = { title: d.title, notes, line: d.line };
    if (d === titled) { out.push({ ...base, layout: "title", parts: [], full: 0, ...(sub ? { sub } : {}) }); continue; }
    if (!d.title && !d.blocks.length) { const last = out[out.length - 1]; if (last && notes) last.notes = [last.notes, notes].filter(Boolean).join("\n\n"); continue; }
    const whole = layOut(d, pictures);
    if (whole) { out.push({ ...base, ...whole }); continue; }
    // Over several slides, each laid out for what it holds.
    const pages: Block[][] = [[]];
    for (const b of d.blocks.flatMap(pieces)) {
      const page = pages[pages.length - 1] as Block[], pic = b.kind === "picture" && pictures;
      const alone = pic && page.some((x) => x.kind !== "heading"), after = pictures && page.some((x) => x.kind === "picture");
      if (page.length && (alone || after || heavy([...page, b]) > ROOM)) {
        const next: Block[] = [];
        // A small heading goes on with what is under it.
        while (page.length > 1 && page[page.length - 1]?.kind === "heading") next.unshift(page.pop() as Block);
        next.push(b);
        pages.push(next);
      } else page.push(b);
    }
    pages.filter((p) => p.length).forEach((p, i) => {
      if (out.length >= MAX_SLIDES) return;
      const one = layOut({ ...d, blocks: p }, pictures) ?? { layout: "text" as const, parts: [md(p)], full: heavy(p) / ROOM };
      out.push({ ...base, ...one, line: p[0]?.line ?? d.line, ...(i ? { more: true as const } : {}) });
    });
  }
  return out.length ? out : [{ layout: "title", title: "", parts: [], notes: "", line: 0, full: 0 }];
}

/** For a file of slides (@mini/deck): the text without the speaker's words, and those words by the heading they stand under ("" before the first). */
export function forFile(text: string): { text: string; notes: { title: string; words: string }[] } {
  const all = blocksOf(text), rows = text.replace(/\r\n?/g, "\n").split("\n"), notes: { title: string; words: string }[] = [];
  let title = "";
  for (const b of all) {
    if (b.kind === "heading" && (b.level ?? 1) <= 2) title = plain(b.words ?? "");
    if (b.kind !== "note") continue;
    for (let i = b.line; i <= (b.to ?? b.line); i++) rows[i] = "";
    const words = b.lines[0] ?? "", had = notes.find((n) => n.title === title);
    if (!words) continue;
    if (had) had.words += `\n\n${words}`; else notes.push({ title, words });
  }
  return { text: notes.length || all.some((b) => b.kind === "note") ? rows.join("\n") : text, notes };
}

/** What a slide is called where only words fit: its title, or the first words on it. */
export function nameOf(s: Slide): string {
  const words = plain(s.title) || plain((s.parts[s.layout === "side" ? 1 : 0] ?? "").split("\n").map((l) => l.replace(/^\s*(?:[-*+>]|(?:\d+[.)])|#+|```.*|~~~.*)\s*(?:\[[ xX]\]\s)?/, "")).find((l) => l.trim()) ?? "");
  return (words.length > 80 ? `${words.slice(0, 79).trimEnd()}…` : words) || (s.layout === "picture" ? "Picture" : "Untitled");
}

/** "1:05", or "1:02:09" past an hour. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000)), two = (n: number) => String(n).padStart(2, "0"), h = Math.floor(s / 3600);
  return h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}
