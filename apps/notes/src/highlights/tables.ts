// Highlights in a table: Readwise's CSV export, Instapaper's (its "Selection" column) and Hypothesis' CSV. Columns are found by
// name, whatever their order. A row that cannot be read is named by its line and the others still come. Pure.
import { columnKey, type CsvTable, readTable, unguard } from "@mini/bring/csv";
import { readingTable } from "@mini/bring/readings";
import { authorName, oneLine, type Left, type Read, type Row } from "./model";

/** A time as these tools write it: "2021-03-04 05:06:07+00:00", an ISO time, or seconds since 1970. */
export function timeOf(raw: string): number | undefined {
  const s = raw.trim();
  if (/^\d{9,10}$/.test(s)) return Number(s) * 1000;
  // Only a date that starts with its year says for sure which number is the day.
  const at = /^\d{4}-\d\d-\d\d/.test(s) ? Date.parse(s.replace(/^(\S+) (\d)/, "$1T$2").replace(/ ?([+-]\d\d):?(\d\d)?$/, (_m, h: string, m?: string) => `${h}:${m ?? "00"}`)) : Number.NaN;
  return Number.isFinite(at) ? at : undefined;
}

/** The highlights of a table, or null when it is not one of these. */
export function readHighlightTable(text: string): Read | null {
  const table = readTable(text), found = readingTable(table.columns.map(columnKey), (c) => table.rows.some((r) => r.cells[c]?.trim()));
  const read = found?.highlights && READERS[found.highlights](table);
  if (!read) return null;
  if (table.unclosedAt !== undefined) read.left.push({ line: table.unclosedAt, text: "The rest of the file", reason: "broken" });
  return { tool: found.highlights as Read["tool"], again: 0, ...read };
}

type Part = { rows: Row[]; left: Left[] };
const cellsOf = (t: CsvTable, names: Record<string, string[]>): ((cells: string[], name: string) => string) => {
  const at = Object.fromEntries(Object.entries(names).map(([k, v]) => [k, t.find(...v)]));
  return (cells, name) => unguard(cells[at[name] ?? -1] ?? "").trim();
};
const when = (raw: string): { at?: number } => { const at = timeOf(raw); return at === undefined ? {} : { at }; };

const READERS: Record<"readwise" | "instapaper" | "hypothesis", (t: CsvTable) => Part> = {
  readwise(t) {
    const get = cellsOf(t, { text: ["Highlight"], title: ["Book Title"], author: ["Book Author"], note: ["Note"], kind: ["Location Type"], place: ["Location"], at: ["Highlighted at"] }), out: Part = { rows: [], left: [] };
    for (const { line, cells } of t.rows) {
      const text = get(cells, "text"), title = get(cells, "title"), note = get(cells, "note"), place = get(cells, "place").replace(/\.0$/, ""), kind = get(cells, "kind").toLowerCase(), author = authorName(get(cells, "author"));
      if (!title) { out.left.push({ line, text: text || cells.join(" "), reason: "broken" }); continue; }
      if (!text && !note) { out.left.push({ line, text: title, reason: "empty" }); continue; }
      out.rows.push({ title, text, ...(author ? { author } : {}), ...(note ? { note } : {}), ...(/^\d+$/.test(place) ? (kind === "page" ? { page: place } : kind === "location" ? { from: Number(place), to: Number(place) } : {}) : {}), ...when(get(cells, "at")) });
    }
    return out;
  },
  instapaper(t) {
    const get = cellsOf(t, { url: ["URL"], title: ["Title"], text: ["Selection"], at: ["Timestamp"] }), out: Part = { rows: [], left: [] };
    // Pages with no words marked are the Browser's to take: they are no fault of the file.
    for (const { line, cells } of t.rows) {
      const text = get(cells, "text"), url = get(cells, "url");
      if (!text) continue;
      if (!/^https?:\/\//i.test(url)) { out.left.push({ line, text, reason: "broken" }); continue; }
      out.rows.push({ title: get(cells, "title") || url, url, text, ...when(get(cells, "at")) });
    }
    return out;
  },
  hypothesis(t) {
    const get = cellsOf(t, { url: ["URL", "URI"], title: ["Page", "Title", "Document title"], text: ["Quote"], note: ["Comment"], who: ["Author", "User"], at: ["Created at", "Created"] }), out: Part = { rows: [], left: [] };
    const several = new Set(t.rows.map((r) => get(r.cells, "who"))).size > 1;
    for (const { line, cells } of t.rows) out.left.push(...annotation(out.rows, { url: get(cells, "url"), title: get(cells, "title"), text: get(cells, "text"), note: get(cells, "note"), who: several ? get(cells, "who") : "", ...when(get(cells, "at")) }, line));
    return out;
  },
};

/** One Hypothesis annotation put with the others, or why it is not. Other people's words in a group keep their name. */
export function annotation(rows: Row[], a: { url: string; title: string; text: string; note: string; who: string; at?: number }, line?: number): Left[] {
  const { url, text } = a, at = line === undefined ? {} : { line }, title = oneLine(a.title) || url;
  if (!/^https?:\/\//i.test(url)) return [{ ...at, text: text || a.note || title, reason: "broken" }];
  if (!text && !a.note) return [{ ...at, text: title, reason: "empty" }];
  const note = a.note && a.who ? `${a.who}: ${a.note}` : a.note;
  rows.push({ title, url, text, ...(note ? { note } : {}), ...(a.at === undefined ? {} : { at: a.at }) });
  return [];
}
