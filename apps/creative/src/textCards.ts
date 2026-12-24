// The cards a text makes when another app sends one ("Send to…", `share.text`): a list is a card an item, prose a card a paragraph.
// The marks a note writes its formatting with are taken off, because a card shows its words as they are: a heading keeps its words,
// a link its words and not its address. A "Source:" line (docs/design/sources.md, "In Notes") that names a page is where the words
// above it came from, not a card. Pure.
import { parseSource, type SourceRef } from "@mini/sdk";
import { listItems, withoutMarks } from "./listMarks";
import { LIMITS } from "./model";

/** At most this many cards come from one send, and this much of a text is read. */
export const TEXT_LIMITS = { cards: 40, read: 200_000 } as const;

export interface TextCard { text: string; from?: SourceRef }
/** `left`: how many cards were past the limit; `shortened`: how many were longer than a card holds. */
export interface TextCards { cards: TextCard[]; left: number; shortened: number }

const HEADING = /^#{1,6}\s+/;
const RULE = /^(?:[-*_]\s*){3,}$/;
const FENCE = /^(?:```|~~~)/;
const TABLE_RULE = /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?$/;
const QUOTE = /^(?:>\s?)+/;
const SOURCE = /^(?:[\u2014\u2013-]\s*)?Source:\s*(.+)$/i;
const LINKED = /^\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/i;
const ADDRESS = /^<?(https?:\/\/[^\s>]+)>?/i;

/** Words as a person reads them: Markdown's marks inside a line taken off, and nothing else. */
export function plainWords(line: string): string {
  return line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, name: string, shown?: string) => shown ?? name)
    .replace(/\[([^\]]+)\]\([^)\s]*(?:\s+"[^"]*")?\)/g, "$1")
    .replace(/<(https?:\/\/[^\s>]+)>/gi, "$1")
    .replace(/(`+)(.+?)\1/g, "$2")
    // Only marks that hug words on both sides: "2 * 3 * 4" and snake_case_names are words.
    .replace(/(\*\*|~~|==)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    // __init__ is a name in code, not a word in bold.
    .replace(/(^|[^\w])__(?=\S)([^_]+?)(?<=\S)__(?!\w)/g, (all, before: string, words: string) => (/^[a-z0-9]+$/.test(words) ? all : `${before}${words}`))
    .replace(/(^|[^\w*\\])\*(?=[^\s*])([^*]+?)(?<=[^\s*])\*(?![\w*])/g, "$1$2")
    .replace(/(^|[^\w_\\])_(?=[^\s_])([^_]+?)(?<=[^\s_])_(?![\w_])/g, "$1$2")
    .replace(/\\([\\`*_{}[\]()#+\-.!~>|])/g, "$1");
}

/** The page a "Source:" line names, or null when it names none. */
function pageOf(words: string): SourceRef | null {
  const link = LINKED.exec(words), url = link?.[2] ?? ADDRESS.exec(words)?.[1];
  return url ? parseSource({ kind: "page", url, title: link ? plainWords(link[1] ?? "") : "" }) : null;
}

/** Cut to what a card holds with an ellipsis, never in the middle of an emoji. */
export function fitCard(text: string, max: number = LIMITS.text): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 2);
  return `${text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 2 : max - 1).trimEnd()}…`;
}

export function cardsFromText(text: string, title = ""): TextCards {
  const lines = text.slice(0, TEXT_LIMITS.read).split(/\r\n|\r|\n/).map((l) => l.trim().replace(QUOTE, "").trim());
  const items = listItems(lines), bare = withoutMarks(lines);
  const all: TextCard[] = [];
  const say = (words: string) => { open = [...(open ?? []), words]; };
  // Cards since the last source line: that line is about them.
  let since = 0, sources = 0, last: SourceRef | null = null, open: string[] | null = null, between = "\n", code = false;
  const close = () => {
    const words = open?.join(between).trim();
    between = "\n";
    open = null;
    // A heading that says the title again would be the title on a card.
    if (words && !(all.length === 0 && words.toLowerCase() === title.trim().toLowerCase() && title)) all.push({ text: words });
  };
  lines.forEach((line, i) => {
    if (FENCE.test(line)) { code = !code; return; }
    if (code) { if (line) say(line); else close(); return; }
    if (!line || RULE.test(line) || TABLE_RULE.test(line)) { close(); return; }
    const page = SOURCE.exec(line);
    const from = page && pageOf(page[1] ?? "");
    if (from) {
      close();
      for (const c of all.slice(since)) c.from = from;
      since = all.length;
      last = from;
      sources++;
      return;
    }
    if (HEADING.test(line)) { close(); open = [plainWords(line.replace(HEADING, "").replace(/\s+#+$/, ""))]; close(); return; }
    if (items[i]) { close(); open = [plainWords(bare[i] ?? "")]; between = " "; return; }
    const words = line.startsWith("|") && line.endsWith("|") && line.length > 2 ? line.slice(1, -1).split("|").map((c) => c.trim()).filter(Boolean).join(" · ") : line;
    say(plainWords(words));
  });
  close();
  // One source for the whole text, wherever it stands: every card is from there.
  if (last && sources === 1) for (const c of all) c.from = last;
  const kept = all.slice(0, TEXT_LIMITS.cards);
  return {
    cards: kept.map((c) => ({ ...c, text: fitCard(c.text) })),
    left: all.length - kept.length, shortened: kept.filter((c) => c.text.length > LIMITS.text).length,
  };
}
