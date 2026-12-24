// The Markdown behind words selected on screen (`@mini/sdk/sendTo`): a rendered answer or note gives its words without their marks, so a
// picked checklist would lose its boxes. Pure.

/** One Markdown line as it reads on screen: no marks at its start or around its words; a link keeps its words. */
const words = (line: string): string => line
  .replace(/^ {0,3}#{1,6}\s+/, "").replace(/^ {0,3}>\s?/, "").replace(/^\s*(?:[-*+•]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "")
  .replace(/!?\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/(\*\*|__|~~)(.+?)\1/g, "$2")
  .replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, "$1$2").replace(/`([^`\n]+)`/g, "$1").replace(/\s+/g, " ").trim();
const MARKER = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/;

/**
 * The Markdown behind the words a person selected in what a page shows, so a picked checklist stays one: the screen gives its words
 * without their marks. A line that was only partly selected keeps its list mark and the part. The words as they are when
 * they cannot be told apart there (a table, a selection over code).
 */
export function selectedMarkdown(md: string, picked: string): string {
  const want = picked.split("\n").map(words).filter(Boolean);
  const first = want[0], last = want.at(-1);
  const lines = md.split("\n").flatMap((raw, at) => { const w = /^\s*(?:```|~~~)/.test(raw) ? "" : words(raw); return w ? [{ raw, at, w }] : []; });
  if (!first || !last) return picked;
  const n = want.length;
  const fits = (i: number) => (n === 1 ? !!lines[i]?.w.includes(first)
    : !!lines[i]?.w.endsWith(first) && !!lines[i + n - 1]?.w.startsWith(last) && want.slice(1, -1).every((w, j) => lines[i + 1 + j]?.w === w));
  const from = lines.findIndex((_, i) => fits(i));
  const a = lines[from], b = lines[from + n - 1];
  if (!a || !b) return picked;
  const part = (l: { raw: string; w: string }, w: string) => (l.w === w ? l.raw : `${n > 1 ? MARKER.exec(l.raw)?.[0] ?? "" : ""}${w}`);
  if (n === 1) return part(a, first);
  return [part(a, first), ...md.split("\n").slice(a.at + 1, b.at), part(b, last)].join("\n");
}
