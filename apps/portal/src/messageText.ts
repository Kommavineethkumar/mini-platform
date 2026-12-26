// What a message is made of besides words: code someone pasted between ``` lines or `marks`, and where a long one is cut. Pure.

export type Part = { text: string } | { code: string; block: boolean };

const BLOCK = /(^|\n)```[ \t]*([\w+#.-]*)[ \t]*\n([\s\S]*?)\n?```[ \t]*(?=\n|$)/g;
const INLINE = /`([^`\n]+)`/g;

function inline(text: string): Part[] {
  const out: Part[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ code: m[1] ?? "", block: false });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** The words and the code of a message, in order. Marks that are not closed are words like any other. */
export function partsOf(body: string): Part[] {
  const out: Part[] = [];
  let at = 0;
  for (const m of body.matchAll(BLOCK)) {
    const before = body.slice(at, m.index);
    if (before.trim()) out.push(...inline(before));
    out.push({ code: m[3] ?? "", block: true });
    at = m.index + m[0].length;
    if (body[at] === "\n") at++;
  }
  const rest = body.slice(at);
  if (rest.trim() || !out.length) out.push(...inline(rest));
  return out;
}

/** A message longer than this folds to its start with "Show more". */
export const LONG_CHARS = 1600, LONG_LINES = 20;
const START_CHARS = 700, START_LINES = 10;

/** The start of a long message, or nothing when the message is short enough to stand whole. Code that is cut is still code. */
export function startOfLong(body: string): string | undefined {
  const lines = body.split("\n");
  if (body.length <= LONG_CHARS && lines.length <= LONG_LINES) return undefined;
  let cut = lines.slice(0, START_LINES).join("\n");
  if (cut.length > START_CHARS) {
    cut = cut.slice(0, START_CHARS);
    const space = cut.search(/\s\S*$/);
    if (space > START_CHARS * 0.7) cut = cut.slice(0, space);
  }
  cut = `${cut.trimEnd()}…`;
  return (cut.match(/(^|\n)```/g)?.length ?? 0) % 2 ? `${cut}\n\`\`\`` : cut;
}
