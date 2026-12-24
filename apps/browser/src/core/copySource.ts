// Copy with source, and a link to the passage: the pure part (docs/design/sources.md). Words copied out of a page used to
// leave their page behind, so a quote pasted somewhere could not be opened again. A copied quote now ends with the page's title
// and address, in the line Notes already reads as a source (`> — Source: [Title](url)`), and a link can point at the words
// themselves with the web's text fragment (`#:~:text=`), which most browsers scroll to and light.
//
// The address is the shared rule's (`sourceUrl` in @mini/sdk): never a user name, a password or a field that can carry a session.
// No DOM, no clipboard, no `mini`: ../clipboardRich.ts copies, ../copyPassage.ts runs it from the menus.
import { sourceUrl } from "@mini/sdk";

export interface CopySource { url: string; title?: string }
/** What goes on the clipboard: Markdown as the plain text, and the same as rich text. */
export interface RichText { text: string; html: string }

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
export const escapeHtml = (s: string): string => s.replace(/[&<>"]/g, (c) => ESC[c] ?? c);
const oneLine = (s: string | undefined): string => (s ?? "").replace(/\s+/g, " ").trim();
const hostOf = (url: string): string => url.replace(/^https?:\/\/(www\.)?/i, "").split(/[/?#]/)[0] ?? "";

function named(src: CopySource): { url: string; title: string } | null {
  const url = sourceUrl(src.url);
  return url ? { url, title: oneLine(src.title).slice(0, 300) || hostOf(url) } : null;
}

/** The source as a line of Markdown Notes reads as a source; empty for a page that is not on the web. */
export function sourceMarkdown(src: CopySource): string {
  const s = named(src);
  // Square brackets would end the link's words early, round ones its address.
  return s ? `> — Source: [${s.title.replace(/\[/g, "(").replace(/\]/g, ")")}](${s.url.replace(/\(/g, "%28").replace(/\)/g, "%29")})` : "";
}

/** The source as rich text; empty for a page that is not on the web. */
export function sourceHtml(src: CopySource): string {
  const s = named(src);
  return s ? `<p>Source: <a href="${escapeHtml(s.url)}">${escapeHtml(s.title)}</a></p>` : "";
}

/** Markdown that is already written (a page's highlights) with its source under it. */
export const markdownWithSource = (markdown: string, src: CopySource): string => [markdown.trim(), sourceMarkdown(src)].filter(Boolean).join("\n\n");

const lines = (text: string): string[] => text.replace(/\r\n?/g, "\n").trim().split("\n");
/** Words as a quote in rich text: a paragraph per run of lines, their own line breaks kept. */
export const quoteHtml = (text: string): string =>
  `<blockquote>${text.replace(/\r\n?/g, "\n").trim().split(/\n{2,}/).map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`).join("")}</blockquote>`;

/** Selected words as a quote with the page they are from under it. */
export function quoteWithSource(text: string, src: CopySource): RichText {
  const quote = lines(text).map((l) => (l.trim() ? `> ${l.trim()}` : ">")).join("\n");
  return { text: markdownWithSource(quote, src), html: `${quoteHtml(text)}${sourceHtml(src)}` };
}

// ---------------------------------------------------------------- a link to the passage

/** A quote up to this long, in one block, is named whole; a longer one by its first and last words. */
const WHOLE_MAX = 100;
const EDGE_WORDS = 5;
const EDGE_CHARS = 60;

/** One text directive value: percent-encoded, with the characters the directive gives a meaning (`,` `&` `-`) encoded too. */
const part = (s: string): string => encodeURIComponent(s).replace(/[-!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The first (or last) few words of a line, whole words only; a language written without spaces gives its first characters. */
function edge(line: string, last: boolean): string {
  const words = line.split(" ");
  const out: string[] = [];
  let len = 0;
  for (const w of last ? [...words].reverse() : words) {
    if (out.length >= EDGE_WORDS || (out.length && len + w.length > EDGE_CHARS)) break;
    out.push(w);
    len += w.length + 1;
  }
  const s = (last ? out.reverse() : out).join(" ");
  const chars = Array.from(s);
  return chars.length <= EDGE_CHARS ? s : (last ? chars.slice(-20) : chars.slice(0, 20)).join("");
}

/** The words as a text directive's value: `whole` or `first words,last words`. Null when there is nothing to point at. */
export function textDirective(text: string): string | null {
  // Half of a surrogate pair cannot be encoded: a cut selection may start or end with one.
  const sound = text.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "");
  const blocks = sound.split(/[\r\n\t]+/).map(oneLine).filter(Boolean);
  const first = blocks[0], last = blocks[blocks.length - 1];
  if (!first || !last) return null;
  // A whole match cannot cross from one block to the next, so words over several blocks always go by their ends.
  if (blocks.length === 1 && first.length <= WHOLE_MAX) return part(first);
  const start = edge(first, false), end = edge(last, true);
  if (blocks.length === 1 && start.length + end.length >= first.length) return part(first);
  return `${part(start)},${part(end)}`;
}

/** The page's address at the passage, or null when the page is not on the web or no words are given. */
export function passageLink(url: string, text: string): string | null {
  // The link goes to the words, so a moment of the page's video in the address gives way to them.
  const base = sourceUrl(url)?.split("#")[0], at = textDirective(text);
  if (!base || !at) return null;
  // A site that keeps its page after the `#` (`#/guide`) needs that part to open the right page; any other fragment goes.
  let route = "";
  try { route = /^#!?\/[^?&=]*/.exec(new URL(url).hash.replace(/:~:.*$/, ""))?.[0].slice(1) ?? ""; } catch { /* `base` is an address already */ }
  return `${base}#${route}:~:text=${at}`;
}
