// An article as one Markdown file of the person's own: its title, site, author and address, then its text with its headings, lists,
// links and tables. Pictures are named by their address. Words stay as they were, whatever signs are in them. Pure.
import { literal } from "./highlightsFile";
import { address } from "./recipes";
import { fold } from "./text";
import type { Block, Span } from "./types";

export interface ArticleToFile { title: string; site?: string; byline?: string; url: string; blocks: readonly Block[] }

const NAME_MAX = 80;
/** A run of signs longer than any in the text, to go around it. */
const fence = (text: string, sign: string, least: number): string => sign.repeat(Math.max(least, 1 + Math.max(0, ...(text.match(/`+/g) ?? []).map((r) => r.length))));

function spanText({ text, b, i, code, a }: Span): string {
  // Spaces beside thick or slanted letters stand outside the signs: "** word**" is read as it is.
  const [, before = "", words = "", after = ""] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? [];
  if (!words) return text;
  const mark = `${b ? "**" : ""}${i ? "*" : ""}`, end = [...mark].reverse().join("");
  const pad = words.startsWith("`") || words.endsWith("`") ? " " : "", said = code ? `${fence(words, "`", 1)}${pad}${words.replace(/\s+/g, " ")}${pad}${fence(words, "`", 1)}` : words.split("\n").map(literal).join("  \n");
  return `${before.replace(/\n/g, " ")}${a ? `[${mark}${said}${end}](${address(a)})` : `${mark}${said}${end}`}${after.replace(/\n/g, " ")}`;
}
const inline = (spans: readonly Span[]): string => spans.map(spanText).join("").trim();
const cell = (s: string): string => literal(fold(s)).replace(/\|/g, "\\|");

function blockText(b: Block): string {
  switch (b.t) {
    case "h": return `${"#".repeat(b.level)} ${fold(inline(b.spans))}`;
    case "p": return inline(b.spans);
    case "quote": return inline(b.spans).split("\n").map((l) => `> ${l}`).join("\n");
    case "li": return `${"    ".repeat(b.depth)}${b.ordered ? `${b.n ?? 1}.` : "-"} ${inline(b.spans)}`;
    case "code": { const around = fence(b.text, "`", 3); return `${around}\n${b.text.replace(/\n$/, "")}\n${around}`; }
    case "table": {
      const wide = Math.max(...b.rows.map((r) => r.length)), row = (r: readonly string[]) => `| ${Array.from({ length: wide }, (_, n) => cell(r[n] ?? "")).join(" | ")} |`;
      const [head = [], ...rest] = b.head ? b.rows : [[], ...b.rows];
      return [row(head), `|${" --- |".repeat(wide)}`, ...rest.map(row)].join("\n");
    }
    case "img": return [`![${literal(b.alt)}](${address(b.src)})`, b.caption ? literal(b.caption) : ""].filter(Boolean).join("\n\n");
    case "rule": return "---";
  }
}

/** A name every computer takes, from the title. */
function nameOf(title: string): string {
  const clean = fold(title.replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")), short = [...clean].slice(0, NAME_MAX).join("").replace(/^[. ]+|[. ]+$/g, "");
  return `${short || "Article"}.md`;
}

export function articleFile({ title, site, byline, url, blocks }: ArticleToFile): { name: string; text: string } {
  const facts = [site, byline].map((s) => literal(fold(s ?? ""))).filter(Boolean).join(", ");
  let text = [`# ${literal(fold(title) || url)}`, facts, `<${address(url)}>`].filter(Boolean).join("\n\n"), last: Block["t"] | undefined;
  for (const b of blocks) {
    const one = blockText(b);
    if (!one.trim()) continue;
    // The rows of one list stand under each other, with no line between them.
    text += `${b.t === "li" && last === "li" ? "\n" : "\n\n"}${one}`;
    last = b.t;
  }
  return { name: nameOf(title), text: `${text}\n` };
}
