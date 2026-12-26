// Excerpts in Notes (`kept.items` v1, provider side; Labs, `labsStudy`): the passages a person keeps with Study, as a second
// source beside the recent PDFs (kept.ts) and, about a document, every excerpt of that PDF. Each row opens the Reader at the
// page with the words lit (`{ path, page, quote }`, passageSeek.ts).
//
// Who gets them: the same caller as the library, and nobody else (`readsLibrary`): the Notes app acting for the person, with no
// agent run behind the call. Another app or an agent hears that there are none, and with the switch off nothing is read. Excerpts
// are read from storage only; the PDF itself is never opened here. Pure: no SDK, no DOM.
import { keptMatchIn, keptPlain as plain, keptUtf8Length as utf8Length, type KeptDetail, type KeptItem, type KeptSection, type KeptSource } from "@mini/sdk/kept";
import { KEPT_LIMITS } from "./keptLimits";
import type { PdfExcerpts } from "./study/library";
import type { Excerpt } from "./study/model";

export const EXCERPT_SOURCE: KeptSource = { id: "excerpts", label: "Excerpts", icon: "bookmark", private: true };
/** The Reader's Labs switch, as the worker is handed the app's settings. Anything but `true` is off. */
export const excerptsOn = (settings: unknown): boolean => !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsStudy === true;

/** A row, the words a search looks in (all of them, though the row shows the start), and the row as that search found it. */
export interface ExcerptRow { row: KeptItem; hay: string; found: (words: readonly string[]) => KeptItem }

/** Whose words the note is: an excerpt copied from a teammate came with theirs (study/model.ts `Excerpt.from`). */
const noteLabel = (e: Excerpt): string => (e.from ? "Note" : "Your note");

/** As much of the passage as fits in what Notes hands back to open it. */
function openParams(path: string, page: number, quote: string): Record<string, unknown> | null {
  for (let n = Math.min(quote.length, 500); n >= 40; n = Math.floor(n * 0.7)) {
    const params = { path, page, quote: quote.slice(0, n).trim() };
    if (utf8Length(JSON.stringify(params)) <= KEPT_LIMITS.params) return params;
  }
  const params = { path, page, ...(quote.length < 40 ? { quote } : {}) };
  return utf8Length(JSON.stringify(params)) <= KEPT_LIMITS.params ? params : null;
}

export function excerptRow(d: Pick<PdfExcerpts, "path" | "title">, e: Excerpt, id: (path: string) => string): ExcerptRow | null {
  const params = openParams(d.path, e.page, e.quote), title = plain(e.quote, KEPT_LIMITS.title);
  if (!params || !title) return null;
  const own = plain(e.note, KEPT_LIMITS.snippet), scope = plain(d.title, KEPT_LIMITS.scope);
  const row: KeptItem = {
    id: `${id(d.path)}:${e.id}`, source: EXCERPT_SOURCE.id, title,
    ...(own ? { snippet: own } : {}), badge: plain(`Page ${e.page}`, KEPT_LIMITS.badge), ...(scope ? { scope } : {}),
    ...(e.at > 0 ? { updatedAt: e.at } : {}),
    open: { view: "main", params },
  };
  return {
    row, hay: `${e.quote} ${e.note} ${d.title}`,
    found: (words) => {
      // The person's note is not among the words Notes shows of a row, so a word of it always says where it stands.
      const match = keptMatchIn(`${title} ${d.title}`, words, [{ text: e.quote }, { text: e.note, label: noteLabel(e) }]);
      return match ? { ...row, match } : row;
    },
  };
}

/** Every excerpt of the workspace as rows. */
export const excerptRows = (docs: readonly PdfExcerpts[], id: (path: string) => string): ExcerptRow[] =>
  docs.flatMap((d) => d.excerpts.map((e) => excerptRow(d, e, id)).filter((r): r is ExcerptRow => r !== null));

/** About a document: its excerpts in reading order, or nothing. */
export function excerptSection(d: PdfExcerpts | undefined, limit: number, id: (path: string) => string): KeptSection[] {
  const rows = d ? excerptRows([d], id).map((r) => r.row) : [];
  return rows.length ? [{ id: "excerpts", label: "Your excerpts", total: rows.length, items: rows.slice(0, limit) }] : [];
}

/** One excerpt again with its whole words, and its PDF, page and note as facts; null when it is not there. */
export function excerptDetail(docs: readonly PdfExcerpts[], asked: string, id: (path: string) => string): KeptDetail | null {
  for (const d of docs) {
    const e = asked.startsWith(`${id(d.path)}:`) ? d.excerpts.find((x) => `${id(d.path)}:${x.id}` === asked) : undefined, found = e && excerptRow(d, e, id);
    if (!e || !found) continue;
    const fact = (label: string, value: string) => { const v = plain(value, 200); return v ? [{ label, value: v }] : []; };
    return { item: found.row, text: e.quote, facts: [...fact("PDF", d.title), ...fact("Page", `${e.page}`), ...fact(noteLabel(e), e.note)] };
  }
  return null;
}
