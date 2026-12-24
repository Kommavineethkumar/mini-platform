// "Your sources" with much in it (gather/): what was kept from one page or PDF stands together under its name, once, and what is
// shown of a row when a search found it, so the words looked for are in sight. Pure.
import { sourceKey } from "@mini/sdk";
import { keptAround } from "@mini/sdk/kept";
import { siteOf } from "../sources/parse";
import { saidWords } from "./edit";
import { bookPlace, flat, whereOf, type Gathered } from "./model";

export interface GatherGroup { key: string; title: string; /** The page's site, where its title does not say it. */ site: string; rows: Gathered[] }

const placeKey = (g: Gathered): string => (g.place ? sourceKey(g.place) : g.book?.key ?? g.key);

/** A page or PDF with something that goes with the note comes whole: its other rows are taken from the rest. */
export function withSiblings({ related, rest }: { related: readonly Gathered[]; rest: readonly Gathered[] }): { related: Gathered[]; rest: Gathered[] } {
  const keys = new Set(related.map(placeKey));
  return { related: [...related, ...rest.filter((g) => keys.has(placeKey(g)))], rest: rest.filter((g) => !keys.has(placeKey(g))) };
}

const page = (g: Gathered): number => (g.place?.kind === "document" ? g.place.page ?? 0 : 0);

/**
 * Rows by their page or PDF, each group where its first row stood. Within one, a PDF goes by its pages and a page's highlights keep
 * the order their app gave them (`order`). A bookmark or saved copy of a page whose words are here adds nothing but its name, so it
 * is left out, unless a search found something in it; and without words, one of them is enough.
 */
export function groupRows(rows: readonly Gathered[], order: ReadonlyMap<string, number> = new Map()): GatherGroup[] {
  const by = new Map<string, Gathered[]>();
  for (const g of rows) { const key = placeKey(g), held = by.get(key); if (held) held.push(g); else by.set(key, [g]); }
  return [...by].map(([key, all]) => {
    const said = all.filter((g) => g.words), names = all.filter((g) => !g.words);
    // Words found in a saved copy that are a highlight here too are there once.
    const again = (g: Gathered) => { const line = flat((g.match ?? "").replace(/^…|…$/g, "")); return said.some((q) => flat(q.words).includes(line) || line.includes(flat(q.words))); };
    const place = names.find((g) => g.match && !again(g)) ?? (said.length ? undefined : names[0]);
    const at = (g: Gathered) => order.get(g.key) ?? 0;
    const kept = [...said.sort((a, b) => page(a) - page(b) || at(a) - at(b)), ...(place ? [place] : [])];
    const lead = kept.find((g) => g.kind !== "notes" && g.title) ?? kept[0], site = lead?.place?.kind === "page" ? siteOf(lead.place.url) : "";
    return { key, title: lead?.title ?? "", site: site === lead?.title ? "" : site, rows: kept };
  });
}

/** The first groups that together have `most` rows: a page is never cut in two by "Show more". */
export function firstGroups(groups: readonly GatherGroup[], most: number): GatherGroup[] {
  let n = 0;
  return groups.filter((g) => { const fits = n < most; n += g.rows.length; return fits; });
}

/** The line under a row that stands under its page's or PDF's name: only what the name does not say. */
export const whereInGroup = (g: Gathered): string => [g.place?.kind === "document" && g.place.page ? `Page ${g.place.page}` : "", bookPlace(g).replace(/^./, (c) => c.toUpperCase()), g.words ? "" : whereOf(g), g.note ? `in ${g.note}` : ""].filter(Boolean).join(" · ");

/** How much of a text the three lines of a found row hold. */
const SEEN = 78;
const LABEL = /^((?:Your note|Note): )([\s\S]*)$/;

/**
 * What a row shows for a search: the part of its words where they stand, or, when its app found them in what the row does not have,
 * the line it answered. That line takes the words' place when it is from the same passage, and stands under them when it is not:
 * the person's own note on it, or the text of a saved page.
 */
export function shownFor(g: Gathered, terms: readonly string[]): { words: string; line: string } {
  const words = saidWords(g), holds = (s: string) => terms.filter((t) => s.toLowerCase().includes(t)).length;
  const seen = keptAround(words, terms, SEEN) || words;
  if (!terms.length || !g.match || holds(g.match) === 0) return { words: seen, line: "" };
  const [, label = "", said = g.match] = LABEL.exec(g.match) ?? [];
  const line = `${label}${keptAround(said, terms, SEEN) || said}`;
  if (g.words && !label) return holds(g.match) > holds(seen) ? { words: line, line: "" } : { words: seen, line: "" };
  return holds(words) >= terms.length ? { words: seen, line: "" } : { words: seen, line };
}
