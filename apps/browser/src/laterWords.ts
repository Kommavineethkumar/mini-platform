// The words of a page nobody has open, for the worker: the page's HTML as Read later keeps it (core/laterCopy.ts). The worker has no DOM,
// so the page is read with the Articles app's own reader over its small document (apps/articles/src/core/pageDom.ts), as copies there are.
import { articleFromDocument } from "../../articles/src/core/extract";
import { pageDocument } from "../../articles/src/core/pageDom";
import type { Block as ArticleBlock, Span } from "../../articles/src/core/types";
import { laterCopyOf, type LaterCopy } from "./core/laterCopy";
import type { Block } from "./core/reader";
import type { TextLink } from "./core/readerLinks";

const HTML_MAX = 1_500_000;
/** The least that makes an article, as Reader has it (core/reader.ts `isReadable`). */
const WORDS_MIN = 80, PARAGRAPHS_MIN = 2;

function lineOf(spans: readonly Span[]): { text: string; links?: TextLink[] } {
  let text = "";
  const links: TextLink[] = [];
  for (const s of spans) { if (s.a && s.text.trim()) links.push({ start: text.length, end: text.length + s.text.length, url: s.a }); text += s.text; }
  return { text, ...(links.length ? { links } : {}) };
}

export function readerBlocks(blocks: readonly ArticleBlock[]): Block[] {
  return blocks.flatMap((b, i): Block[] => {
    switch (b.t) {
      case "h": return [{ t: "h", level: b.level, ...lineOf(b.spans) }];
      case "p": case "quote": return [{ t: b.t, ...lineOf(b.spans) }];
      case "li": return [{ t: "li", ordered: b.ordered, ...(blocks[i - 1]?.t === "li" ? {} : { listStart: true as const }), ...lineOf(b.spans) }];
      case "code": return [{ t: "code", text: b.text }];
      case "table": return [{ t: "table", head: b.head, rows: b.rows, text: b.rows.map((r) => r.join("\t")).join("\n") }];
      default: return []; // a picture is the page's, and a rule says nothing
    }
  });
}

/** The page's article to keep, with about how long it takes; null when there is none on it. */
export function copyOfHtml(html: string, url: string, at: string, now: number): { copy: LaterCopy; minutes: number } | null {
  const page = articleFromDocument(pageDocument(html.slice(0, HTML_MAX)), at), blocks = readerBlocks(page.blocks);
  const words = blocks.reduce((n, b) => n + (b.text ? b.text.split(/\s+/).filter(Boolean).length : 0), 0);
  if (words < WORDS_MIN || blocks.filter((b) => b.t === "p").length < PARAGRAPHS_MIN) return null;
  const copy = laterCopyOf({ title: page.title, byline: page.byline ?? "", siteName: page.site ?? "", blocks }, url, now);
  return copy && { copy, minutes: Math.max(1, Math.round(words / 230)) };
}
