// Footnotes in a note: `€612.40[^spent]` in the text, and `[^spent]: …` on a line of its own for what stands behind it. The Agent
// writes a report from facts this way (docs/design/agent-reports.md), so each figure says which app it came from; a person can
// write one by hand just as well. Pure: used by the preview and by the web page a note is exported as.

import { type ItemLink, parseItemLink } from "@mini/types/itemLink";

export const NOTE_LINE = /^\[\^([A-Za-z0-9_-]{1,60})\]:[ \t]+(\S.*)$/;
const REF = /\[\^([A-Za-z0-9_-]{1,60})\](?!:)/g;
const FENCE = /^\s*(`{3,}|~{3,})/;
/** `[Spending](mini://open?app=dev.mini.spending)`: the app a fact is from. With an item in it, the very thing: `[Rent](mini://open?app=…&item=…)`. */
const APP_LINK = /^mini:\/\/open\?app=([a-z0-9]+(?:[.-][a-z0-9]+)+)$/;
export interface Place { app: string; item?: ItemLink }
export function placeOfLink(url: string | undefined): Place | null {
  const app = APP_LINK.exec(url ?? "")?.[1], item = app ? null : parseItemLink(url);
  return app ? { app } : item ? { app: item.app, item } : null;
}

export interface Footnote { name: string; text: string; /** Its line in the note, from 0. */ line: number; /** As it is numbered, from 1. */ no: number }
export interface Footnotes { list: Footnote[]; of: ReadonlyMap<string, Footnote>; /** The lines that are drawn at the end instead of where they stand. */ lines: ReadonlySet<number> }

/** The footnotes of a text in the order the text comes to them. One that nothing names comes last; a line in a code block is code. */
export function footnotesOf(lines: readonly string[]): Footnotes | null {
  if (!lines.some((l) => l.startsWith("[^") && NOTE_LINE.test(l))) return null;
  const found = new Map<string, { text: string; line: number }>(), order: string[] = [], own = new Set<number>();
  let fence = "";
  lines.forEach((raw, line) => {
    const mark = FENCE.exec(raw)?.[1];
    if (mark) { if (!fence) fence = mark[0] ?? ""; else if (mark[0] === fence) fence = ""; return; }
    if (fence) return;
    const m = NOTE_LINE.exec(raw.trimEnd());
    // The first one with a name is the one that counts; a second stays in the text, so nothing written goes unseen.
    if (m?.[1] && m[2] && !found.has(m[1])) { found.set(m[1], { text: m[2], line }); own.add(line); return; }
    for (const ref of raw.matchAll(REF)) if (ref[1] && !order.includes(ref[1])) order.push(ref[1]);
  });
  const names = [...order.filter((n) => found.has(n)), ...[...found.keys()].filter((n) => !order.includes(n))];
  const list = names.flatMap((name, i): Footnote[] => { const f = found.get(name); return f ? [{ name, ...f, no: i + 1 }] : []; });
  return { list, of: new Map(list.map((f) => [f.name, f])), lines: own };
}

/** Words for a list or a card, where a mark would only be in the way. */
export const withoutRefs = (text: string): string => text.replace(REF, "");
/** Whether a note could be a report with facts in it, before anybody is asked. */
export const mayHoldFacts = (text: string): boolean => /^\[\^[A-Za-z0-9_-]{1,60}\]:.*\]\(mini:\/\/open\?app=/m.test(text);
