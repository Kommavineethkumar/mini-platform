// What is different on a watched page, in a few of its own words (`browser.page.compare.v1`). Whole lines only: a page's text
// is what the person reads there, a line at a time. The words are the page's, so they go in quotes, on one line, and short. Pure.

/** Lines the page has now and did not have, and lines it had and has no more: at most `KEEP` of each. */
export interface PageChanges { added: string[]; gone: string[] }

interface PageText { title: string; text: string }

const KEEP = 10;
const LINE = 200;
const QUOTE = 80;

const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…` : s);
/** One line of a page as plain words: no control or direction characters. */
const line = (s: string): string => s.replace(/[\p{Cc}\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/gu, " ").replace(/\s+/g, " ").trim();
const linesOf = (text: string): string[] => text.split("\n").map(line).filter(Boolean);

function without(lines: readonly string[], others: readonly string[]): string[] {
  const left = new Map<string, number>();
  for (const l of others) left.set(l, (left.get(l) ?? 0) + 1);
  return lines.filter((l) => { const n = left.get(l) ?? 0; if (n) left.set(l, n - 1); return !n; });
}

export function pageChanges(before: PageText, now: PageText): PageChanges {
  const a = linesOf(before.text), b = linesOf(now.text);
  const kept = (list: string[]) => list.slice(0, KEEP).map((l) => cut(l, LINE));
  return { added: kept(without(b, a)), gone: kept(without(a, b)) };
}

const quote = (s: string): string => `“${cut(s.replace(/[“”]/g, '"'), QUOTE)}”`;

/** After "example.com/news changed": `. New: “Sold out”. Gone: “4 left”`. Empty when the lines are the same ones. */
export function changeWords({ added, gone }: PageChanges): string {
  const part = (word: string, list: readonly string[]) => (list[0] ? `. ${word}: ${quote(list[0])}${list.length > 1 ? ` and ${list.length > KEEP - 1 ? "more" : `${list.length - 1} more`}` : ""}` : "");
  return part("New", added) + part("Gone", gone);
}
