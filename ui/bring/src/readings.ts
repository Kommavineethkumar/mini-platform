// Files of what a person read elsewhere, told by what is in them: highlights (Kindle, Readwise, Instapaper, Hypothesis), lists of
// saved pages (Pocket, Instapaper) and reference files (BibTeX, RIS). Pure, and only the telling: Notes reads highlights
// (apps/notes/src/highlights), the Browser saved pages (core/savedPages.ts) and the Reader references (apps/reader/src/refsfile).

/** Kindle puts this under every entry of "My Clippings.txt", in every language. */
const CLIPPING_END = /^={10}[ \t]*$/m;

/** Kindle's clippings: a title, a line that starts with "- " (the words after it are in the device's language), the words, "==========". */
export function isClippings(text: string): boolean {
  const end = CLIPPING_END.exec(text.slice(0, 60_000));
  if (!end) return false;
  const lines = text.slice(0, end.index).replace(/^[\ufeff\s]+/, "").split(/\r\n?|\n/);
  return lines.length > 1 && /^[\ufeff\s]*[-–—•]\s*\S/.test(lines[1] ?? "");
}
export const clippingsIn = (text: string): number => (text.match(/^={10}[ \t]*$/gm) ?? []).length;

export type HighlightTable = "readwise" | "hypothesis" | "instapaper";
export type PagesTable = "pocket" | "instapaper" | "readwise";
/** Which tool wrote a table with these columns (each as `columnKey` gives it), or null. `selected`: some row has words the person marked. */
export function readingTable(keys: readonly string[], selected: (at: number) => boolean): { highlights?: HighlightTable; pages?: PagesTable } | null {
  const has = (...names: string[]): boolean => names.every((n) => keys.includes(n));
  if (has("highlight", "booktitle")) return { highlights: "readwise" };
  if (has("url", "quote", "comment")) return { highlights: "hypothesis" };
  if (has("url", "title", "selection", "folder")) return selected(keys.indexOf("selection")) ? { pages: "instapaper", highlights: "instapaper" } : { pages: "instapaper" };
  if (has("url", "title", "timeadded")) return { pages: "pocket" };
  if (has("url", "title", "saveddate", "readingprogress")) return { pages: "readwise" };
  return null;
}

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Rec) : null);
/** The annotations in a Hypothesis file: its own export, or an answer of its web address for search. Null when it is something else. */
export function hypothesisRows(v: unknown): unknown[] | null {
  const r = rec(v), rows = Array.isArray(v) ? v : r && Array.isArray(r.annotations) ? r.annotations : r && Array.isArray(r.rows) ? r.rows : null, first = rec(rows?.[0]);
  return rows && first && typeof first.uri === "string" && (Array.isArray(first.target) || typeof first.user === "string") ? rows : null;
}

/** The page Pocket or Instapaper writes its list as. */
export const savedPagesPage = (start: string): "Pocket" | "Instapaper" | null => (/<title>\s*pocket export/i.test(start) ? "Pocket" : /<title>\s*instapaper:? export/i.test(start) ? "Instapaper" : null);

const ENTRY = "article|book|booklet|inbook|incollection|inproceedings|conference|manual|mastersthesis|phdthesis|thesis|misc|proceedings|techreport|report|unpublished|online|electronic|www|collection|dataset|software|patent|periodical";
/** Code can hold `@name(` too, so an entry counts only by one of BibTeX's own kinds and its key. */
const BIB = new RegExp(`^[ \\t]*@\\s*(?:(?:${ENTRY})\\s*[{(]\\s*[^\\s,{}()"'=]*\\s*,|(?:string|preamble)\\s*[{(]\\s*["\\w])`, "im");
/** Reference files: BibTeX (`@article{key, …}`) or RIS (`TY  - JOUR`). `name`: one that says it is BibTeX needs less to go by. */
export function referenceFile(head: string, name: string): "bibtex" | "ris" | null {
  if (/^TY {1,2}- ?[A-Z]{2,}/m.test(head.slice(0, 4000))) return "ris";
  return BIB.test(head) || (/\.(bib|bibtex)$/i.test(name) && /^\s*@\s*[a-z]+\s*[{(]/im.test(head)) ? "bibtex" : null;
}
export const referencesIn = (text: string, kind: "bibtex" | "ris"): number =>
  (kind === "ris" ? text.match(/^TY {1,2}- ?\S/gm) ?? [] : (text.match(/^[ \t]*@\s*[a-z]+\s*[{(]/gim) ?? []).filter((m) => !/@\s*(string|preamble|comment)\b/i.test(m))).length;
