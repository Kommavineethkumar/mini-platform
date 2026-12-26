// "Make an app from this…" on a page: what Builder is handed for it. Words the person selected go alone; else the page's one table,
// when it is a good part of what the page says; else the page's text. Pure: ./makeAppThis.ts reads the page and sends this, and the
// SDK's `makeAppRequest` cuts it all to its limits.
import { sourceUrl, type AppSeedInput, type SeedColumn, type SeedTable } from "@mini/sdk";
import type { PageTable } from "./core/pageTables";
import { displayHost } from "./core/url";

export interface PageInFront {
  url: string;
  title?: string;
  /** What the person selected on it. */
  selection?: string;
  /** What it says. Absent when it could not be read. */
  text?: string;
  /** Its tables as "Get a table from this page" reads them, and how many more it has. */
  tables?: readonly PageTable[];
  more?: number;
}

/** The part of a page's letters its table must have. Menus and a footer stand around most tables, so it is less than half. */
const MOSTLY = 1 / 3;
const CHOICES_MOST = 8, CHOICE_LONGEST = 40;
const LINK = /^(?:https?:\/\/|www\.)\S+$/i, EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const letters = (s: string): number => s.replace(/\s+/g, "").length;

function columnOf(t: PageTable, name: string, i: number): SeedColumn {
  if (t.numeric[i]) return { name, type: "number" };
  const said = t.rows.map((r) => (r[i] ?? "").trim()).filter(Boolean);
  if (said.length && said.every((c) => LINK.test(c))) return { name, type: "link" };
  if (said.length && said.every((c) => EMAIL.test(c))) return { name, type: "email" };
  const choices = [...new Set(said)];
  // Values to choose from come up again: three cells for every two of them, or more.
  if (choices.length >= 2 && choices.length <= CHOICES_MOST && choices.every((c) => c.length <= CHOICE_LONGEST) && said.length * 2 >= choices.length * 3) return { name, type: "choice", choices };
  return { name, type: "text" };
}

/** The page's one table with named columns, when the page is mostly about it. Two tables are two things: neither is the page. */
function tableIn({ tables = [], more = 0, text = "" }: PageInFront): SeedTable | null {
  const [t] = tables;
  if (!t || tables.length > 1 || more > 0 || !t.header || t.columns.length < 2 || t.rows.length < 2) return null;
  if (letters([...t.columns, ...t.rows.flat()].join("")) < letters(text) * MOSTLY) return null;
  return { columns: t.columns.map((name, i) => columnOf(t, name, i)), rows: t.rows, count: t.total ?? t.rows.length };
}

/** The page, as Builder is to have it. A page that says nothing, or could not be read, goes by its title and its site. */
export function pageSeed(p: PageInFront): AppSeedInput {
  const site = displayHost(p.url), title = (p.title ?? "").trim();
  const picked = p.selection?.trim(), table = picked ? null : tableIn(p), cut = p.tables?.[0]?.cut;
  // The address without the fields that can carry a session, as every other hand-off keeps it. The title is never the raw address.
  const back = sourceUrl(p.url);
  return {
    kind: "page", title: title && title !== p.url ? title : site,
    ...(table ? { table, ...(cut?.rows || cut?.cols ? { sheet: { ...table, ...(cut.rows ? { part: true as const } : {}), ...(cut.cols ? { wide: true as const } : {}) } } : {}) } : { text: picked || p.text?.trim() || `A page on ${site}.` }),
    ...(back ? { back: { view: "main", params: { url: back } } } : {}),
  };
}
