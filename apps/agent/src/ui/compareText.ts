// Labs: Compare sources (`labsCompare`): a checked comparison (core/compare.ts) as text to keep: the table with its quotes for
// Notes, and tab-separated rows a spreadsheet pastes as cells. Pure. A quote that was not found is never written as a quote.
import { parseSource, sourceView, type SourceRef } from "@mini/sdk";
import { type ComparedCell, type ComparedSource, type Comparison, aroundTable, comparisonRows, comparisonTable } from "../core/compare";
import { siteOf, sourceMarkdown } from "../core/sources";
import type { Source } from "../core/types";
import { tsvRow } from "./tableText";

/** Where a cell's words are, at the passage; null for a source with no place to go back to. */
export function passageOf(s: ComparedSource, cell: ComparedCell): SourceRef | null {
  if (cell.state !== "found") return null;
  const place: SourceRef | null = s.source?.ref ?? (s.source?.url ? { kind: "page", url: s.source.url, ...(s.source.title ? { title: s.source.title } : {}) } : null);
  if (!place) return null;
  return parseSource({ ...place, ...(place.kind === "document" && cell.page ? { page: cell.page } : {}), ...(cell.quote ? { quote: cell.quote } : {}) });
}

export const passageView = (ref: SourceRef, here?: { workspace?: string; project?: string }) => sourceView(ref, here);

const KIND_WORD: Partial<Record<SourceRef["kind"], string>> = { note: "Note", chat: "Chat", task: "Task", event: "Event", file: "File", board: "Board", session: "Session", app: "App" };

/** The line under a source's title: its site, or that it is a PDF, a note or a chat. */
export function sourcePlace(s: ComparedSource): string {
  if (s.source?.url) return siteOf(s.source.url);
  const ref = s.source?.ref;
  return ref?.kind === "document" ? `PDF${ref.page ? `, p. ${ref.page}` : ""}` : ref ? KIND_WORD[ref.kind] ?? "" : "";
}

/** How many of the quotes were found, in a sentence that claims no more than that. */
export function checkedLine(t: Comparison): string {
  const cells = t.rows.flatMap((r) => r.cells);
  const found = cells.filter((c) => c.state === "found").length, all = found + cells.filter((c) => c.state === "missing").length;
  if (!all) return "None of the sources say anything about this.";
  const words = found === all ? (all === 1 ? "The quote was found in its source." : `All ${all} quotes were found in their sources.`) : `${found} of ${all} quotes ${found === 1 ? "was" : "were"} found in their sources.`;
  return `${words} Mini checked the words, not whether the answers are right.`;
}

/** The app Notes opens a citation in, as its lines name it (apps/notes/src/sources/parse.ts). */
const VIA: Partial<Record<SourceRef["kind"], string>> = { page: "Browser", document: "Reader" };

/** One found quote with the line that says where it is from, in the form Notes reads back. */
function quoteLines(cell: ComparedCell, s: ComparedSource, places: boolean): string {
  const ref = places ? passageOf(s, cell) : null;
  const at: Source | null = !ref ? null : ref.kind === "page" ? { url: ref.url, title: ref.title ?? s.title } : { ref };
  const where = at ? sourceMarkdown(at) : null;
  const words = (cell.quote ?? "").replace(/^([#>*+-]|\d+[.)])/, "\\$1");
  const source = where ? `${where}${ref && VIA[ref.kind] ? ` · via ${VIA[ref.kind]}` : ""}` : places ? s.title.replace(/[[\]`<>|\\*]/g, " ").replace(/\s+/g, " ").trim() : "";
  return `> ${words}${source ? `\n>\n> — Source: ${source}` : ""}`;
}

/** What Save to Notes keeps: the answer with its table, then each question's quotes. `places` is false for a run that used a private tab. */
export function comparisonNote(reply: string, t: Comparison, places = true): string {
  const around = aroundTable(reply, t);
  const quotes = t.rows.flatMap((r) => {
    const lines = r.cells.flatMap((c, i) => { const s = t.sources[i]; return s && c.state === "found" && c.quote ? [quoteLines(c, s, places)] : []; });
    return lines.length ? [`**${r.question.replace(/[*\\]/g, "\\$&")}**\n\n${lines.join("\n\n")}`] : [];
  });
  return [around?.before, comparisonTable(t), around?.after, quotes.length ? `## Quotes\n\n${quotes.join("\n\n")}` : ""].filter(Boolean).join("\n\n");
}

/** The table as rows and cells for a spreadsheet. */
export const comparisonTsv = (t: Comparison): string => comparisonRows(t).map(tsvRow).join("\n");
