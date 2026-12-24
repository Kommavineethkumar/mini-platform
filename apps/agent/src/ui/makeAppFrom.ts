// "Make an app from this…" in an answer's ⋯ menu (Labs: Mini's switch `labs.makeapp`): what Builder is handed for the answer, or for
// the part of it the person selected. An answer with one table goes as that table, one that is mostly one list goes as its items, and
// its words go along. Only the chat's title and the answer: not the person's messages, nor what the run read or did, whose sources
// Save to Notes adds by itself (`keptSources`). Pure: MessageMenu.tsx sends it, and the SDK's `makeAppRequest` cuts it to its limits.
import { markdownBlocks } from "@mini/deck/markdown";
import { SEED_LIMITS, sourceView, type AppSeedInput, type SeedItem, type SeedTable } from "@mini/sdk";

const FOOTNOTE = /^ {0,3}\[\^([^\]\s]+)\]:.*$/gm;
/** The ruled line under a table's heading row. */
const RULED = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const FENCE = /^\s*(`{3,}|~{3,})/;
/** How the deck's reader writes a box that can be ticked. */
const BOX = /^([☐☑]) /;

/** The answer without its footnotes, which name what it read (a page, a file's path), and without the marks that point at them. */
function withoutFootnotes(md: string): string {
  const marks = new Set([...md.matchAll(FOOTNOTE)].map((m) => m[1]));
  return marks.size ? md.replace(FOOTNOTE, "").replace(/ ?\[\^([^\]\s]+)\]/g, (all, mark: string) => (marks.has(mark) ? "" : all)) : md;
}

/** The answer's one table and the words around it. Two tables are two things, and a column without a name would lose what is in it. */
function tableIn(md: string): { table: SeedTable; around: string } | null {
  const lines = md.split(/\r?\n/);
  let fence = "", found: { from: number; to: number } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "", under = lines[i + 1] ?? "", mark = FENCE.exec(line)?.[1];
    if (fence) { if (line.trim().startsWith(fence)) fence = ""; continue; }
    if (mark) { fence = mark; continue; }
    if (!line.includes("|") || !under.includes("|") || !RULED.test(under)) continue;
    if (found) return null;
    let to = i + 2;
    while (to < lines.length && lines[to]?.includes("|")) to++;
    found = { from: i, to };
    i = to - 1;
  }
  if (!found) return null;
  const read = markdownBlocks(lines.slice(found.from, found.to).join("\n"))[0];
  if (read?.kind !== "table" || read.head.length < 2 || !read.rows.length || read.head.some((h) => !h.trim())) return null;
  return {
    table: { columns: read.head.map((name) => ({ name })), rows: read.rows.slice(0, SEED_LIMITS.rows), count: read.rows.length },
    around: [...lines.slice(0, found.from), ...lines.slice(found.to)].join("\n"),
  };
}

/** The answer's items, when they are one list and most of what it says. A list under each heading is several lists. */
function listIn(md: string): SeedItem[] | null {
  const items: SeedItem[] = [];
  let lists = 0, others = 0, inside = false;
  for (const b of markdownBlocks(md)) {
    if (b.kind !== "text" || b.quiet) { inside = false; if (b.kind === "text") others++; continue; }
    for (const p of b.paragraphs) {
      const words = p.runs.map((r) => r.text).join("").trim();
      if (!words) continue;
      if (!p.bullet) { inside = false; others++; continue; }
      if (!inside) lists++;
      inside = true;
      const box = BOX.exec(words)?.[1];
      items.push(box ? { text: words.slice(2), done: box === "☑" } : { text: words });
    }
  }
  return lists === 1 && items.length >= 2 && items.length > others ? items : null;
}

/** The answer as Builder is to have it. `picked`: the words selected in it, which then go alone. A table goes in `table` alone, not again in `text`. */
export function makeAppFrom(chat: { id: string; title: string }, answer: string, picked?: string): AppSeedInput {
  const words = withoutFootnotes(picked?.trim() || answer);
  const found = tableIn(words), list = found ? null : listIn(words), text = (found ? found.around : words).trim();
  const { view, params } = sourceView({ kind: "chat", id: chat.id });
  return { kind: "chat", title: chat.title, ...(text ? { text } : {}), ...(list ? { list } : {}), ...(found ? { table: found.table } : {}), back: { view, params } };
}
