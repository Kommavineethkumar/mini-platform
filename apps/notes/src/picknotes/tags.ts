// Pick several notes (Labs): putting a #tag on a note and taking one off, by changing the note's own text, which is the only
// place a tag lives (core.ts `extractTags`). Pure. Every other word, line ending and blank line stays as it was written.
import { MAX_TEXT, TAG_BODY, extractTags, titleSpan } from "../core";

export interface TagChange { add: readonly string[]; off: readonly string[] }
/** The note's new text, or why it cannot be changed. */
export type Changed = { text: string } | { why: string };

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const TOKEN = new RegExp(`(^|[^\\w&/#])#(${TAG_BODY})`, "g");
/** What stands before the words of a line without being one: a list's marker, a to-do's box, a quote's or a heading's mark. */
const MARKER = /^\s*(?:(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s*)?|>\s?|#{1,6}\s+)*$/;
const ONLY_TAGS = new RegExp(`^\\s*#${TAG_BODY}(?:\\s+#${TAG_BODY})*\\s*$`);
const named = (body: string) => body.replace(/[/-]+$/, "").toLowerCase();

/** What someone typed as a tag, as Notes reads one: no "#", spaces as "-", small letters. "" when it cannot be a tag. */
export function cleanTag(typed: string): string {
  const tag = named(typed.trim().replace(/^#+/, "").trim().replace(/\s+/g, "-"));
  return tag.length <= 80 && new RegExp(`^${TAG_BODY}$`).test(tag) ? tag : "";
}

type Line = { text: string; code: boolean };
/** The lines with their endings, and whether each is in (or marks) a block of code, where nothing is a tag. */
function linesOf(text: string): Line[] {
  const out: Line[] = [];
  let fence: string | null = null;
  for (const raw of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const mark = raw.replace(/\r?\n$/, "").match(FENCE);
    const code = fence !== null || !!mark;
    if (fence) { if (mark?.[1]?.[0] === fence[0] && (mark[1]?.length ?? 0) >= fence.length && !mark[2]?.trim()) fence = null; }
    else if (mark?.[1]) fence = mark[1];
    out.push({ text: raw, code });
  }
  return out;
}

const blank = (line: Line | undefined) => !!line && !line.text.trim();

/** One line without `tag`: null when the line was that tag alone and goes with it. */
function offLine(raw: string, tag: string): string | null {
  const ending = raw.match(/\r?\n$/)?.[0] ?? "";
  let line = raw.slice(0, raw.length - ending.length);
  // Code in backquotes is looked past, its place kept, so what is found stands where it stands in the line.
  const masked = line.replace(/(`+)[\s\S]*?\1/g, (code) => " ".repeat(code.length));
  const found = [...masked.matchAll(TOKEN)].map((m) => { const at = m.index + (m[1]?.length ?? 0); return { at, end: at + 1 + (m[2]?.length ?? 0), tag: named(m[2] ?? "") }; });
  for (const hit of found.filter((f) => f.tag === tag).reverse()) {
    const before = line.slice(0, hit.at), after = line.slice(hit.end);
    const label = !after.trim() || ONLY_TAGS.test(after), alone = !before.trim() || ONLY_TAGS.test(before);
    if (label && (alone || !MARKER.test(before))) {
      // A label at the end of the line, or in a line of tags: it goes, with the space that set it apart.
      if (alone && !before.trim() && !after.trim()) return null;
      line = before.trim() ? before.trimEnd() + (after.trim() ? after : "") : before + after.trimStart();
    } else line = before + line.slice(hit.at + 1); // A word of a sentence: the word stays and only its "#" goes.
  }
  return line + ending;
}

/** `text` without `tag`. Tags that label a line go; one that is a word of a sentence stays there as that word. */
export function takeTagOff(text: string, tag: string): Changed {
  if (!extractTags(text).includes(tag)) return { text };
  const lines = linesOf(text), out: Line[] = [];
  for (const [i, line] of lines.entries()) {
    if (line.code || !line.text.includes("#")) { out.push(line); continue; }
    const next = offLine(line.text, tag);
    if (next !== null) { out.push({ ...line, text: next }); continue; }
    // The line goes, and one of the two gaps that stood around it.
    const last = out[out.length - 1];
    if (blank(last) && (i === lines.length - 1 || blank(lines[i + 1]))) out.pop();
    // Text that ended without a line ending still does.
    const end = out[out.length - 1];
    if (i === lines.length - 1 && end && !/\n$/.test(line.text)) end.text = end.text.replace(/\r?\n$/, "");
  }
  const next = out.map((line) => line.text).join("");
  return titleSpan(next) ? { text: next } : { why: "That tag is all this note says, so it stays." };
}

/** `text` with `tag`: beside the tags at its end, or on a line of its own there. */
export function putTagOn(text: string, tag: string): Changed {
  if (extractTags(text).includes(tag)) return { text };
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const body = text.trimEnd(), rest = text.slice(body.length);
  const last = body.slice(body.lastIndexOf("\n") + 1);
  const next = body ? `${body}${ONLY_TAGS.test(last) && body !== last ? " " : `${eol}${eol}`}#${tag}${rest}` : `#${tag}`;
  if (!extractTags(next).includes(tag)) return { why: "It ends in a block of code that is still open, so a tag there would not count." };
  if (next.length > MAX_TEXT) return { why: "It is as long as a note can be, so a tag does not fit." };
  return { text: next };
}

export function changeTags(text: string, { add, off }: TagChange): Changed {
  let next = text;
  for (const tag of off) { const done = takeTagOff(next, tag); if ("why" in done) return done; next = done.text; }
  for (const tag of add) { const done = putTagOn(next, tag); if ("why" in done) return done; next = done.text; }
  return { text: next };
}

/** How many of the picked notes have each tag. */
export function heldTags(texts: readonly string[]): Map<string, number> {
  const held = new Map<string, number>();
  for (const text of texts) for (const tag of extractTags(text)) held.set(tag, (held.get(tag) ?? 0) + 1);
  return held;
}

/** Whether `change` says anything new to a note with this text. */
export const changesTags = (text: string, { add, off }: TagChange): boolean => {
  const has = extractTags(text);
  return add.some((tag) => !has.includes(tag)) || off.some((tag) => has.includes(tag));
};
