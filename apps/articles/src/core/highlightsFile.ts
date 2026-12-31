// Highlights as one Markdown file of the person's own: by article, with its title, site, address and day, each passage as a quote and
// the person's note under it. Any app that reads Markdown shows the words as they were, whatever signs are in them. Pure.
import { localDay, MONTHS, sayDate } from "@mini/sdk/days";
import type { Highlight, MarkedArticle } from "./highlights";
import { address } from "./recipes";
import { fold } from "./text";

/** Signs that would make a heading, a list, a link or thick letters stay the signs they are. */
export const literal = (s: string): string => s.replace(/[\\`*_~[\]<>]|&(?=#?\w+;)/g, "\\$&").replace(/^(\s*)([#+=-])/, "$1\\$2").replace(/^(\s*\d+)([.)])(?=\s|$)/, "$1\\$2");
const lines = (s: string, before = ""): string => s.split("\n").map((l) => `${before}${literal(l.trim())}`.trimEnd()).join(before ? "\n" : "  \n");
const sayDay = (day: string): string => sayDate(Number(day.slice(8)), MONTHS[Number(day.slice(5, 7)) - 1] ?? "", day.slice(0, 4));
const plural = (n: number, one: string): string => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;

/** "highlighted on 3 December 2026", or from the first day to the last. */
function daysOf(items: readonly Pick<Highlight, "at">[]): string {
  const at = items.map((h) => h.at).filter((n) => Number.isFinite(n)).sort((a, b) => a - b), first = at[0], last = at[at.length - 1];
  if (first === undefined || last === undefined) return "";
  const [from, to] = [sayDay(localDay(new Date(first))), sayDay(localDay(new Date(last)))];
  return from === to ? `highlighted on ${from}` : `highlighted from ${from} to ${to}`;
}

/** `marked` in the order it is to stand, each article with those of its highlights that go along. */
export function highlightsFile(marked: readonly MarkedArticle[], now: number): { name: string; text: string; count: number } {
  const count = marked.reduce((n, a) => n + a.items.length, 0), today = localDay(new Date(now));
  const parts = marked.map((a) => [
    `## ${literal(fold(a.title) || a.url)}`, [literal(fold(a.site)), daysOf(a.items)].filter(Boolean).join(", "), `<${address(a.url)}>`,
    ...a.items.flatMap((h) => [lines(h.text, "> "), ...(h.note ? [`My note: ${lines(h.note)}`] : [])]),
  ].filter(Boolean).join("\n\n"));
  return { name: `highlights-${today}.md`, count, text: `${["# Highlights", `${plural(count, "highlight")} in ${plural(marked.length, "article")}, saved on ${sayDay(today)}`, ...parts].join("\n\n")}\n` };
}
