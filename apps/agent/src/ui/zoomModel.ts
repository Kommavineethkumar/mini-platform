// Labs: Pinch to shorten (app setting `labsZoom`, off by default; Settings › Labs). After a design post (omarships) where a
// pinch shrinks a long text in place: here a pinch on the chat shortens every finished reply with your model and folds the
// steps; a second pinch leaves one line per reply, and a spread brings it all back. Code in a reply stays word for word.
// The shortening is the host's `condense/text` (see docs/design/semantic-zoom.md): display only, the reply is never changed,
// and the agent gets no new power from it. This file is the pure part; the hook is in Zoom.tsx.
import { CONDENSE_LIMITS, type ZoomLevel } from "@mini/types";

export const zoomOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.labsZoom === true;

/** A private-use marker not present in the source, so prose cleanup cannot create or confuse its placeholders. */
function literalMarker(source: string): string | undefined {
  if (!source.includes("\ue000")) return "\ue000";
  const used = new Set(source.match(/[\ue001-\uf8ff]/g) ?? []);
  for (let i = 0xe001; i <= 0xf8ff; i++) {
    const marker = String.fromCharCode(i);
    if (!used.has(marker)) return marker;
  }
  return undefined;
}

/** The Markdown view also renders quoted fences and open fences at the end of a reply.
 * The flat extractor below cannot protect those, so leave the original reply on screen. */
function hasUntrackedFence(markdown: string): boolean {
  if (!markdown.includes("```")) return false;
  let open = false;
  for (const line of markdown.split("\n")) {
    if (line.startsWith("```")) { open = !open; continue; }
    if (open) continue;
    let nested = line;
    // Match Markdown's quote prefix and its four-level recursion limit.
    for (let depth = 0; depth < 4; depth++) {
      const prefix = /^\s{0,3}>\s?/.exec(nested)?.[0];
      if (!prefix) break;
      nested = nested.slice(prefix.length);
      if (nested.startsWith("```")) return true;
    }
  }
  return open;
}

/**
 * A reply's markdown as the plain words a model shortens, and the code in it that must survive (short blocks and spans).
 * `codeSafe` is false when some code is too long (or too much) to be kept word for word: such a reply is never shortened,
 * because "code stays word for word" cannot be promised for it.
 */
export function replyForZoom(markdown: string, level: ZoomLevel = "short"): { text: string; keep: string[]; codeSafe: boolean } {
  if (hasUntrackedFence(markdown)) return { text: markdown, keep: [], codeSafe: false };
  const marker = level === "short" ? literalMarker(markdown) : undefined;
  if (level === "short" && !marker) return { text: markdown, keep: [], codeSafe: false };
  const literals: string[] = [];
  const keep: string[] = [];
  let codeSafe = true;
  const add = (s: string) => {
    const t = s.trim();
    if (!t || keep.includes(t)) return;
    if (t.length <= CONDENSE_LIMITS.keepChars && keep.length < CONDENSE_LIMITS.keep) keep.push(t);
    else codeSafe = false;
  };
  const protect = (s: string) => {
    add(s);
    if (!marker) return s;
    return `${marker}${literals.push(s) - 1}${marker}`;
  };
  const prose = markdown
    // Fenced code: kept as its text (the fence and its language go), and short blocks are kept passages.
    .replace(/^ {0,3}(```|~~~)[^\n]*\n([\s\S]*?)^ {0,3}\1[^\n]*$/gm, (_m, _f, body: string) => protect(body.replace(marker ? /\r?\n$/ : /\n+$/, "")))
    // Inline code: kept passages too, without the backticks.
    .replace(/`([^`\n]+)`/g, (_m, code: string) => protect(code))
    // Pictures and links read as their words.
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    // Headings, quotes and list marks are layout, not words.
    .replace(/^ {0,3}#{1,6}\s+/gm, "")
    .replace(/^ {0,3}>\s?/gm, "")
    .replace(/^(\s*)(?:[-*+]|\d+[.)])\s+/gm, "$1")
    // Emphasis marks.
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?!\s)([^*\n]+?)\*(?!\w)/g, "$1$2")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const text = marker && literals.length
    ? prose.replace(new RegExp(`${marker}(\\d+)${marker}`, "g"), (token, i: string) => literals[Number(i)] ?? token)
    : prose;
  return { text, keep, codeSafe: codeSafe && (!marker || keep.every((passage) => text.includes(passage))) };
}
