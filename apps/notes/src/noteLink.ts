// A link from one note to another, `[[Title]]`: the one to paste in another note, and the one under a press where a note is written.
import { WIKI_LINK } from "./core";
import { inFence } from "./insert/rules";

/** What links to a note with this title, or null when its title cannot stand in a link. */
export function linkTo(title: string): string | null {
  const t = title.trim();
  return t && !/[[\]|\n]/.test(t) ? `[[${t}]]` : null;
}

/** The title of the note the link at `offset` points to. Nothing in code, which is not a link. */
export function noteLinkAt(text: string, offset: number): string | undefined {
  const start = text.lastIndexOf("\n", offset - 1) + 1, nl = text.indexOf("\n", offset);
  const line = text.slice(start, nl < 0 ? text.length : nl).replace(/(`+)[\s\S]*?\1/g, (code) => " ".repeat(code.length));
  if (!line.includes("[[") || inFence(text, offset)) return undefined;
  for (const m of line.matchAll(new RegExp(WIKI_LINK, "g"))) {
    const at = offset - start - m.index;
    if (at >= 0 && at <= m[0].length) return m[1]?.trim() || undefined;
  }
  return undefined;
}

/** Put a few words on the clipboard; false when the browser allows neither way. */
export async function copyWords(words: string): Promise<boolean> {
  try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(words); return true; } } catch { /* not allowed in this frame: the older way may be */ }
  let put = false;
  const onCopy = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    e.clipboardData.setData("text/plain", words);
    e.preventDefault();
    e.stopImmediatePropagation();
    put = true;
  };
  document.addEventListener("copy", onCopy, true);
  try { return document.execCommand("copy") && put; } catch { return false; } finally { document.removeEventListener("copy", onCopy, true); }
}

/** Where the words of a note's title start and end, after a heading's or a list's mark. */
export function titleSpan(text: string): [from: number, to: number] {
  const start = Math.max(0, text.search(/\S/)), end = text.indexOf("\n", start);
  const line = text.slice(start, end < 0 ? text.length : end);
  const mark = /^(?:#{1,6}\s+|[-*+]\s+|>\s+|\d+\.\s+)/.exec(line)?.[0].length ?? 0;
  return [start + mark, start + line.trimEnd().length];
}
