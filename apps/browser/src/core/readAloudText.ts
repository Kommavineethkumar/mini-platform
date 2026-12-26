// What of an article is read aloud: its text as plain Markdown, which Voice shows and speaks. Pure. Pictures are left out, and so are
// the marks nobody wants to hear ("[3]", "[edit]"): an article read for typesetting already has its footnotes taken out of the text.
import { sendBlock } from "@mini/sdk/sendTo";
import type { Block } from "./reader";

const MARKS = /\s?\[(?:\d{1,3}|[a-z]|edit|citation needed|note \d{1,3})\]/gi;
const line = (s: string) => s.replace(MARKS, "").replace(/\s+/g, " ").trim();

export function readAloudText(blocks: readonly Block[]): string {
  const out: string[] = [];
  let n = 0, before = "";
  for (const b of blocks) {
    if (b.t === "figure") continue;
    const list = b.t === "li";
    if (b.t === "li") n = b.ordered && !b.listStart && before === "li" ? n + 1 : 1;
    const text = b.t === "code" ? b.text : line(b.text);
    if (!text.trim()) continue;
    const put = b.t === "h" ? `${"#".repeat(Math.min(6, Math.max(2, b.level)))} ${text}` : b.t === "quote" ? `> ${text}` : b.t === "code" ? sendBlock(text)
      : b.t === "li" ? `${b.ordered ? `${n}.` : "-"} ${text}` : b.t === "table" ? b.rows.map((r) => `| ${r.map((c) => line(c).replace(/\|/g, "/")).join(" | ")} |`).join("\n") : text;
    // The rows of a list stand together; everything else is a paragraph of its own.
    out.push(list && before === "li" ? `\n${put}` : `${out.length ? "\n\n" : ""}${put}`);
    before = b.t;
  }
  return out.join("");
}
