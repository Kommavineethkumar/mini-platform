// TAB-14: the Tabs lens filter. Typing in the small field at the top of the Tabs lens hides the rows that do not match and
// keeps ties in the existing order (recency, or weight with Gravity on). A row matches when every word typed is found in
// its title or its site, ignoring case and accents ("cafe" finds "Café", "GIT" finds github.com). Pure functions over rows:
// the view (frame/sidebar/Thread.tsx `tabsView`) passes the lens model in. Nothing here leaves the device.
import { domainOf, type SbEntry } from "./sidebarModel";

/** Folds case and accents so "é" finds "É" and "s" finds "S". */
export const foldText = (s: string): string => s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();

/** The words of a query, folded; empty for a blank query (nothing is filtered then). */
export const queryWords = (q: string): string[] => foldText(q).split(/\s+/).filter(Boolean);

/**
 * What a row is found by: its title and, for a tab, its site (the same `example.com` the row shows under its title). A row the
 * shell redacted (Presenting, locked) is found only by its neutral placeholder title, never by where it points.
 */
export function haystackOf(e: Pick<SbEntry, "title" | "kind" | "url" | "redacted">): string {
  const site = e.kind === "tab" && !e.redacted ? domainOf(e.url) : "";
  return foldText(site ? `${e.title} ${site}` : e.title);
}

/** True when every word of the query is in the row's title or site. A blank query matches every row. */
export function tabMatches(e: Pick<SbEntry, "title" | "kind" | "url" | "redacted">, q: string | readonly string[]): boolean {
  const words = typeof q === "string" ? queryWords(q) : q;
  if (!words.length) return true;
  const hay = haystackOf(e);
  return words.every((w) => hay.includes(w));
}

export interface FilterGroups<R> {
  /** The lens's rows in their order. */
  rows: readonly R[];
  /** Rows folded into "Earlier today". With a query they are searched too and listed after the fresh matches. */
  earlier: readonly R[];
  /** Gravity (lab): rows that sank to Later. Matches list last: nothing is out of reach because it sank. */
  sunk: readonly R[];
}
export interface FilterResult<R> {
  /** True while a query is typed (and the lens shows matches rather than the full list). */
  active: boolean;
  hits: R[];
  earlierHits: R[];
  sunkHits: R[];
  /** How many rows matched, and out of how many. */
  shown: number;
  total: number;
  /** The plain line under the field (and what a screen reader hears, politely): "3 of 12 tabs match", "No tabs match", or "". */
  line: string;
}

/** Browser search puts exact titles first within each group. Other lenses keep display order. */
export function filterLens<R>(g: FilterGroups<R>, q: string, entryOf: (r: R) => Pick<SbEntry, "title" | "kind" | "url" | "redacted">, preferExactTitle = false): FilterResult<R> {
  const words = queryWords(q);
  const total = g.rows.length + g.earlier.length + g.sunk.length;
  if (!words.length) return { active: false, hits: [...g.rows], earlierHits: [], sunkHits: [], shown: total, total, line: "" };
  const query = words.join(" ");
  const matches = (rows: readonly R[]) => {
    const exact: R[] = [];
    const rest: R[] = [];
    for (const row of rows) {
      const entry = entryOf(row);
      if (!tabMatches(entry, words)) continue;
      if (preferExactTitle && foldText(entry.title).trim().replace(/\s+/g, " ") === query) exact.push(row);
      else rest.push(row);
    }
    return exact.length ? exact.concat(rest) : rest;
  };
  const hits = matches(g.rows);
  const earlierHits = matches(g.earlier);
  const sunkHits = matches(g.sunk);
  const shown = hits.length + earlierHits.length + sunkHits.length;
  return { active: true, hits, earlierHits, sunkHits, shown, total, line: filterLine(shown, total) };
}

/** "No tabs match" when nothing does, else "3 of 12 tabs match". */
export const filterLine = (shown: number, total: number): string => (shown ? `${shown} of ${total} tabs match` : "No tabs match");
