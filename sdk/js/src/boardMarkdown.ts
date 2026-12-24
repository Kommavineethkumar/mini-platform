// Markdown taken apart for a board (boardHandoff.ts): a note or an answer becomes a group for each heading and a note for each
// quote, list item, table row and paragraph, as plain words. Notes and the Agent say where each came from. Pure.
import { BOARD_PUT_LIMITS, cutWords } from "./boardHandoff";

export interface BoardPiece {
  kind: "quote" | "item" | "row" | "text" | "code";
  /** Its words, without Markdown. */
  text: string;
  /** The lines it stands on, counted from 0, both included. */
  from: number;
  to: number;
  /** The web links in it, in order. */
  links: { url: string; words: string }[];
}
export interface BoardSection { title: string; items: BoardPiece[] }

const FENCE = /^\s*(`{3,}|~{3,})/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])\s*(?:\1\s*){2,}$/;
const QUOTED = /^\s{0,3}>\s?(.*)$/;
const ITEM = /^(\s*)(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/;
const ROW = /^\s*\|.*\|\s*$/;
const DIVIDER = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const LINK = /\[((?:\\.|[^\\\]])*)\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)/gi;

/** One line of Markdown as plain words: a link keeps its words, a [[note]] its name. */
export function plainWords(md: string): string {
  return md
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[((?:\\.|[^\\\]])+)\]\([^)\s]*(?:\s+"[^"]*")?\)/g, "$1")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, name: string, shown?: string) => shown ?? name)
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, "$1$2")
    .replace(/(^|[^_\w])_(?!\s)([^_\n]+?)_(?!\w)/g, "$1$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, "$1")
    .trim();
}

const linksIn = (md: string): BoardPiece["links"] => [...md.matchAll(LINK)].map((m) => ({ url: m[2] ?? "", words: plainWords(m[1] ?? "") }));

/** Long words as several notes, each ending at a sentence when one ends near, so nothing a person wrote is cut away. */
function parts(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const ends = [...head.matchAll(/[.!?…。！？]["”’)]*\s|\n/g)], last = ends[ends.length - 1];
    let at = last && last.index > max * 0.4 ? last.index + last[0].length : head.lastIndexOf(" ");
    if (at <= max * 0.4) at = max - (/[\ud800-\udbff]$/.test(head) ? 1 : 0);
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  return rest ? [...out, rest] : out;
}

interface Part { level: number; title: string; line: number; items: BoardPiece[] }

/** Sections of `md`, at most eight: when there are more headings, the deepest ones become notes in the section above them. */
export function boardSections(md: string): BoardSection[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const found: Part[] = [{ level: 0, title: "", line: 0, items: [] }];
  const add = (kind: BoardPiece["kind"], from: number, to: number, text: string, raw = text) => {
    const links = linksIn(raw);
    // A quote is one passage of its source: it stays one note, cut by whoever says where it is from.
    for (const t of kind === "quote" ? [text.trim()] : parts(text, BOARD_PUT_LIMITS.item)) if (/[\p{L}\p{N}]/u.test(t)) found[found.length - 1]?.items.push({ kind, text: t, from, to, links });
  };
  for (let i = 0; i < lines.length; ) {
    const line = lines[i] ?? "", start = i, fence = FENCE.exec(line)?.[1];
    if (fence) {
      const inner: string[] = [];
      for (i++; i < lines.length; i++) {
        const end = FENCE.exec(lines[i] ?? "")?.[1];
        if (end?.[0] === fence[0] && end && end.length >= fence.length) break;
        inner.push(lines[i] ?? "");
      }
      add("code", start, Math.min(i, lines.length - 1), inner.join("\n"), "");
      i++;
      continue;
    }
    const head = HEADING.exec(line);
    if (head) { found.push({ level: head[1]?.length ?? 1, title: plainWords(head[2] ?? ""), line: i, items: [] }); i++; continue; }
    if (!line.trim() || RULE.test(line)) { i++; continue; }
    if (QUOTED.test(line)) {
      const inner: string[] = [];
      for (let m = QUOTED.exec(line); m; m = QUOTED.exec(lines[++i] ?? "")) inner.push(m[1] ?? "");
      add("quote", start, i - 1, inner.map((l) => plainWords(l.replace(/^\s*[-*+]\s+/, "• "))).join("\n").replace(/\n{3,}/g, "\n\n"), inner.join("\n"));
      continue;
    }
    if (ROW.test(line) && DIVIDER.test(lines[i + 1] ?? "")) {
      const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(plainWords);
      const names = cells(line);
      for (i += 2; i < lines.length && ROW.test(lines[i] ?? ""); i++) {
        const row = cells(lines[i] ?? "");
        add("row", i, i, row.map((c, k) => (c && k && names[k] ? `${names[k]}: ${c}` : c)).filter(Boolean).join("\n"), lines[i]);
      }
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      // An item keeps what hangs under it: its own next lines, and smaller items as lines of their own.
      const depth = item[1]?.length ?? 0;
      let from = i, raw = item[2] ?? "", text = plainWords(raw);
      for (i++; i < lines.length; i++) {
        const next = lines[i] ?? "", under = ITEM.exec(next);
        if (!next.trim() || (under ? (under[1]?.length ?? 0) <= depth : !/^\s{2,}\S/.test(next)) || FENCE.test(next)) break;
        const more = under ? `\n• ${plainWords(under[2] ?? "")}` : ` ${plainWords(next)}`;
        if (text.length + more.length > BOARD_PUT_LIMITS.item) { add("item", from, i - 1, text, raw); from = i; raw = next; text = plainWords(under?.[2] ?? next); }
        else { text += more; raw += `\n${next}`; }
      }
      add("item", from, i - 1, text, raw);
      continue;
    }
    const para: string[] = [];
    for (; i < lines.length; i++) {
      const next = lines[i] ?? "";
      if (!next.trim() || (i > start && (HEADING.test(next) || QUOTED.test(next) || ITEM.test(next) || FENCE.test(next) || RULE.test(next) || (ROW.test(next) && DIVIDER.test(lines[i + 1] ?? ""))))) break;
      para.push(next);
    }
    add("text", start, i - 1, para.map(plainWords).join("\n"), para.join("\n"));
  }
  return fold(found).map((p) => ({ title: p.title, items: p.items })).filter((s) => s.items.length > 0);
}

/** Fewer sections, from the deepest headings up, until a board has a group for each. */
function fold(all: Part[]): Part[] {
  const full = (ps: readonly Part[]) => ps.filter((p) => p.items.length > 0).length;
  let out = all;
  for (let level = 6; level > 1 && full(out) > BOARD_PUT_LIMITS.groups; level--) {
    const next: Part[] = [];
    for (const p of out) {
      const above = next[next.length - 1];
      if (p.level < level || !above || !above.level) { next.push(p); continue; }
      const name: BoardPiece[] = p.title && p.items.length ? [{ kind: "text", text: cutWords(p.title, BOARD_PUT_LIMITS.item), from: p.line, to: p.line, links: [] }] : [];
      next[next.length - 1] = { ...above, items: [...above.items, ...name, ...p.items] };
    }
    out = next;
  }
  return out;
}
