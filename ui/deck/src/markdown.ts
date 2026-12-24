// The Markdown people and agents write, as blocks for slides (flow.ts): headings, paragraphs, lists, quotes, code and
// tables. It is a reader, not a renderer: what has no place on a slide (HTML, pictures, link addresses) is left out or kept
// as its words. `page: true` reads the same text for a page on screen (the Portal's organisation pages): links keep their
// address, quotes say so, and a line ends where the person ended it. Pure.
import type { Block } from "./flow";
import type { Paragraph, TextRun } from "./index";

const INLINE = /`([^`\n]+)`|\*\*([^\n]+?)\*\*(?!\*)|__([^\n]+?)__|\*([^*\s][^*\n]*?)\*|(?<![\w])_([^_\s][^_\n]*?)_(?![\w])|~~([^\n]+?)~~|!\[([^\]\n]*)\]\([^)\n]*\)|\[([^\]\n]+)\]\(([^)\n]*)\)|\\([\\`*_{}[\]()#+\-.!|~>])/g;

export interface Reading { /** For a page on screen rather than a slide. */ page?: boolean }
/** An address a link on a page may open: the web or mail, nothing else. */
const safeHref = (raw: string): string | undefined => { const u = raw.trim().split(/\s/)[0] ?? ""; return u.length <= 2000 && /^(https?:\/\/[^/?#]+|mailto:[^@]+@[^@]+)/i.test(u) && !/[<>"`\\]/.test(u) ? u : undefined; };
/** The words of a line with their bold, italic and code; a link keeps its words (and on a page its address), a picture its description. */
export function runsOf(line: string, look: Omit<TextRun, "text"> = {}, how: Reading = {}): TextRun[] {
  const out: TextRun[] = [];
  const say = (text: string, more: Omit<TextRun, "text"> = {}) => { if (text) out.push({ text, ...look, ...more }); };
  let at = 0;
  for (const m of line.matchAll(INLINE)) {
    say(line.slice(at, m.index));
    at = m.index + m[0].length;
    const bold = m[2] ?? m[3], italic = m[4] ?? m[5], inner = m[6] ?? m[7] ?? m[8], href = how.page && m[9] !== undefined ? safeHref(m[9]) : undefined;
    if (m[1] !== undefined) say(m[1], { mono: true });
    else if (bold !== undefined) out.push(...runsOf(bold, { ...look, bold: true }, how));
    else if (italic !== undefined) out.push(...runsOf(italic, { ...look, italic: true }, how));
    else if (inner !== undefined) out.push(...runsOf(inner, href ? { ...look, href } : look, how));
    else say(m[10] ?? "");
  }
  say(line.slice(at));
  return out;
}
const wordsOf = (line: string): string => runsOf(line).map((r) => r.text).join("");

const cells = (row: string): string[] => row.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).map((c) => wordsOf(c.trim().replace(/\\\|/g, "|")));
const RULER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

export function markdownBlocks(md: string, how: Reading = {}): Block[] {
  const out: Block[] = [], rows = md.replace(/\r\n?/g, "\n").replace(/^---\n[\s\S]*?\n---(\n|$)/, "").split("\n");
  let para: string[] = [];
  const text = (...paragraphs: Paragraph[]) => {
    const last = out[out.length - 1];
    if (last?.kind === "text" && !last.quiet) last.paragraphs.push(...paragraphs); else out.push({ kind: "text", paragraphs });
  };
  const flush = () => { if (para.length) text({ runs: how.page ? para.flatMap((line, i) => runsOf(i ? `\n${line}` : line, {}, how)) : runsOf(para.join(" ")) }); para = []; };
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] as string, next = rows[i + 1] ?? "";
    const fence = /^\s*(```+|~~~+)/.exec(row)?.[1];
    if (fence) {
      flush();
      const code: string[] = [];
      while (++i < rows.length && !(rows[i] as string).trim().startsWith(fence)) code.push(rows[i] as string);
      if (code.length) out.push({ kind: "text", quiet: true, paragraphs: code.map((c) => ({ runs: [{ text: c || " ", mono: true }] })) });
      continue;
    }
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(row);
    if (heading) { flush(); const words = wordsOf(heading[2] as string); if (words) out.push({ kind: "heading", level: (heading[1] as string).length, text: words }); continue; }
    if (row.includes("|") && next.includes("-") && RULER.test(next) && next.includes("|")) {
      flush();
      const head = cells(row), align = next.trim().replace(/^\||\|$/g, "").split("|").map((c) => { const t = c.trim(), l = t.startsWith(":"), r = t.endsWith(":"); return l && r ? "center" as const : r ? "right" as const : undefined; }), body: string[][] = [];
      i++;
      while (i + 1 < rows.length && (rows[i + 1] as string).includes("|")) body.push(cells(rows[++i] as string));
      out.push({ kind: "table", head, rows: body, align });
      continue;
    }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(row)) { flush(); out.push({ kind: "rule" }); continue; }
    const item = /^(\s*)(?:[-*+]|(\d{1,9})[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(row);
    if (item) {
      flush();
      let words = item[4] as string;
      // The rest of an item written over several lines.
      while (i + 1 < rows.length && /^\s+\S/.test(rows[i + 1] as string) && !/^\s*(?:[-*+]|\d{1,9}[.)])\s/.test(rows[i + 1] as string)) words += ` ${(rows[++i] as string).trim()}`;
      const level = Math.min(4, Math.floor((item[1] as string).replace(/\t/g, "    ").length / 2)), box = item[3] === undefined ? "" : item[3] === " " ? "☐ " : "☑ ";
      text({ bullet: item[2] ? Number(item[2]) : true, ...(level ? { level } : {}), runs: [...(box ? [{ text: box }] : []), ...runsOf(words, {}, how)] });
      continue;
    }
    const quote = /^\s{0,3}>\s?(.*)$/.exec(row);
    if (quote) { flush(); if ((quote[1] as string).trim()) text(how.page ? { quote: true, runs: runsOf(quote[1] as string, {}, how) } : { runs: runsOf(quote[1] as string, { italic: true }) }); continue; }
    if (!row.trim()) { flush(); continue; }
    if (/^\s*<!--.*-->\s*$/.test(row) || /^\s*<\/?[a-z][^>]*>\s*$/i.test(row)) { flush(); continue; }
    para.push(row.trim());
  }
  flush();
  return out;
}

/** Is there something here worth a deck: two or more sections, or a table? One paragraph is better sent as it is. */
export function deckWorthy(md: string): boolean {
  const blocks = markdownBlocks(md);
  return blocks.some((b) => b.kind === "table") || blocks.filter((b) => b.kind === "heading" && b.level <= 2).length > 1 || blocks.filter((b) => b.kind === "heading").length > 2;
}
