// Lists of pages saved in Pocket, Instapaper and Readwise Reader, for the bookmarks import: their CSV files, and the pages of links
// Pocket and Instapaper write. Each becomes a bookmark in a folder named after the tool, or in the folder it had there. Pure: text in,
// rows out; the import checks each address and leaves out what is here already (bookmarkImport.ts).
import { columnKey, readTable, unguard } from "@mini/bring/csv";
import { type PagesTable, readingTable, savedPagesPage } from "@mini/bring/readings";

export interface SavedPage { url: string; title: string; folder: string; at?: number }
const TOOL: Record<PagesTable, string> = { pocket: "Pocket", instapaper: "Instapaper", readwise: "Readwise Reader" };

/** Where a page goes: what was still to be read in the tool's own folder, what was put away beside it, a folder of the person's own as it is. */
function folderOf(tool: string, theirs: string): string {
  const name = theirs.trim();
  if (/^archived?$/i.test(name)) return `${tool} archive`;
  return !name || /^(unread|new|later|inbox|feed|shortlist|read archive)$/i.test(name) ? tool : name.slice(0, 80);
}
const timeOf = (raw: string): number | undefined => {
  const s = raw.trim(), at = /^\d{9,10}$/.test(s) ? Number(s) * 1000 : /^\d{4}-\d\d-\d\d/.test(s) ? Date.parse(s.replace(/^(\S+) (\d)/, "$1T$2")) : Number.NaN;
  return at > 0 ? at : undefined;
};
const page = (tool: string, url: string, title: string, folder: string, time: string): SavedPage => { const at = timeOf(time); return { url, title, folder: folderOf(tool, folder), ...(at === undefined ? {} : { at }) }; };

/** The pages of such a file, or null when it is something else. */
export function savedPages(text: string): SavedPage[] | null {
  const start = text.slice(0, 2000), tool = savedPagesPage(start);
  if (tool) {
    const out: SavedPage[] = [];
    let folder = "";
    // Each list stands under a heading: "Unread", "Read Archive".
    for (const m of text.matchAll(/<h[1-3][^>]*>([^<]{0,200})<\/h[1-3]>|<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>([^<]*)<\/a>/gi)) {
      if (m[2] === undefined) { folder = /archive/i.test(m[1] ?? "") ? "archive" : m[1] ?? ""; continue; }
      out.push(page(tool, /\bhref\s*=\s*["']([^"']*)["']/i.exec(m[2])?.[1] ?? "", m[3] ?? "", folder, /\btime_added\s*=\s*["'](\d+)["']/i.exec(m[2])?.[1] ?? ""));
    }
    return out;
  }
  const first = start.replace(/^\ufeff/, "").split(/\r\n?|\n/, 1)[0] ?? "";
  if (!/url/i.test(first) || first.trimStart().startsWith("<") || first.trimStart().startsWith("{")) return null;
  if (!readingTable(readTable(`${first}\n`).columns.map(columnKey), () => false)?.pages) return null;
  const table = readTable(text), kind = readingTable(table.columns.map(columnKey), () => false)?.pages;
  if (!kind) return null;
  const at = { url: table.find("url"), title: table.find("title"), folder: table.find(kind === "pocket" ? "status" : kind === "instapaper" ? "Folder" : "Location"), time: table.find("time_added", "Timestamp", "Saved date") };
  return table.rows.map(({ cells }) => { const get = (n: number): string => unguard(cells[n] ?? "").trim(); return page(TOOL[kind], get(at.url), get(at.title), get(at.folder), get(at.time)); });
}
