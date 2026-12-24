// What the open file hands over for "Make an app from this…" (Labs: Mini's `labs.makeapp`): the table, the list or the words the person
// sees, as `makeAppRequest` takes them (sdk/js/src/makeApp.ts cuts them to its limits). Pure: the row and the send are in makeAppRow.ts.
import type { AppSeedInput, SeedColumn, SeedItem, SeedTable } from "@mini/sdk";

/** A table as Files reads one (tables/table.ts), so far as it is needed here. */
export interface ReadTable { columns: readonly { name: string; kind: "number" | "date" | "text" }[]; rows: readonly (readonly string[])[] }

const EMAIL = /^(?:mailto:)?[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/i, LINK = /^(?:https?:\/\/|www\.)\S+$/i, YES_NO = /^(?:yes|no|true|false|y|n)$/i;
/** How many cells of a column must be alike, as for the numbers and dates of a table. */
const MOSTLY = 0.9;
const MAX_CHOICES = 8, CHOICE_LENGTH = 40;

function columnOf(name: string, kind: "number" | "date" | "text", cells: readonly string[]): SeedColumn {
  if (kind !== "text") return { name, type: kind };
  const filled = cells.map((c) => c.trim()).filter(Boolean);
  if (!filled.length) return { name, type: "text" };
  if (filled.every((c) => YES_NO.test(c))) return { name, type: "yesno" };
  const mostly = (form: RegExp) => filled.filter((c) => form.test(c)).length >= filled.length * MOSTLY;
  if (mostly(EMAIL)) return { name, type: "email" };
  if (mostly(LINK)) return { name, type: "link" };
  const choices = [...new Set(filled)];
  // A few values that come up again and again. One name that happens to be there twice does not make a column of names a choice.
  const repeats = choices.length > 1 && choices.length <= MAX_CHOICES && filled.length >= choices.length * 1.5 && choices.every((c) => c.length <= CHOICE_LENGTH);
  return repeats ? { name, type: "choice", choices } : { name, type: "text" };
}

/** Every row: Builder keeps them for the app it makes on this device, and a model is shown the first few at most. `count` is the rows that were read: Files knows of no others. */
const seedTable = (t: ReadTable): SeedTable => ({
  columns: t.columns.map((c, i) => columnOf(c.name, c.kind, t.rows.map((r) => r[i] ?? ""))),
  rows: t.rows.map((r) => t.columns.map((_, i) => r[i] ?? "")),
  count: t.rows.length,
});

/** JSON that is a table: a list of flat objects. Its field names in the order they first come, and a row of cells for each object. */
export function flatRows(json: string): { names: string[]; rows: string[][] } | null {
  let tree: unknown;
  try { tree = JSON.parse(json); } catch { return null; }
  if (!Array.isArray(tree) || !tree.length) return null;
  const names = new Set<string>();
  for (const o of tree as unknown[]) {
    if (typeof o !== "object" || o === null || Array.isArray(o)) return null;
    for (const [name, value] of Object.entries(o)) { if (typeof value === "object" && value !== null) return null; names.add(name); }
  }
  if (!names.size) return null;
  const all = [...names];
  return { names: all, rows: (tree as Record<string, unknown>[]).map((o) => all.map((n) => (Object.hasOwn(o, n) && o[n] !== null ? String(o[n]) : ""))) };
}

const ITEM = /^\s*(?:[-*+•]|\d{1,3}[.)])\s+(?:\[([ xX])\]\s+)?(\S.*)$/, RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/, HEADING = /^\s*#{1,6}\s/, FENCE = /^\s*(?:```|~~~)/;
/** The words of a line without the marks around them, so an item reads as it would on a page. */
const plain = (s: string): string => s.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(\*\*|__|~~|`)(.+?)\1/g, "$2").trim();

/** The list a text mostly is, or none: at least two items, and at least two for each line that says something else (headings aside). */
export function listIn(text: string): SeedItem[] {
  const items: SeedItem[] = [];
  let other = 0, fenced = false;
  for (const line of text.split(/\r\n?|\n/)) {
    if (FENCE.test(line)) { fenced = !fenced; continue; }
    if (fenced) { other++; continue; }
    if (!line.trim() || HEADING.test(line) || RULE.test(line)) continue;
    const m = ITEM.exec(line), words = m ? plain(m[2]) : "";
    if (m && words) items.push({ text: words, ...(m[1] === undefined ? {} : { done: m[1] !== " " }) });
    // An indented line goes on with the item above it.
    else if (!items.length || !/^\s{2,}/.test(line)) other++;
  }
  return items.length > 1 && items.length >= other * 2 ? items : [];
}

/** `path` is the file's place in the workspace; `text` is what the person sees, their unsaved edits included. */
export function makeAppFrom({ path, table, text }: { path: string; table?: ReadTable; text?: string }): AppSeedInput {
  const list = !table && text ? listIn(text) : [];
  return {
    kind: "file", title: path.slice(path.lastIndexOf("/") + 1),
    ...(table ? { table: seedTable(table) } : text ? { text, ...(list.length ? { list } : {}) } : {}),
    // As a link to a file of this view: App.tsx `goTo` opens it, and `show` leaves a search or a filter that would hide it.
    back: { view: "main", params: { path, show: true } },
  };
}
