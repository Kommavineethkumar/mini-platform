// The tables of the workspace to choose from (Labs, `labsOutAndBack`; LayOut.tsx): its CSV files, asked of Files only while the dialog is
// open and by their names alone; no file is opened to find one. Files looks through its folders within its own limits (five deep, 2,000
// files), and the workspace folder itself is always listed whole, as that is where Canvas puts the tables it makes.
//
// An Excel file cannot be kept in step cell by cell, so none is listed, but one that is searched for by name is shown and says what to do.
import { mini } from "@mini/sdk";
import { appAway, rec } from "./copyWay";
import { cut, line } from "./handoff";
import type { LayRow } from "./layList";
import { FILES_APP } from "./tableLink";

export const FILES_LIST = "files.list.v1", FILES_SEARCH = "files.search.v1";
const WAIT_MS = 15_000, PATH_MAX = 1024, NAME_MAX = 200;
const TABLE = /\.(?:csv|tsv)$/i, BOOK = /\.(?:xlsx|xlsm|xls)$/i;
export type TablesFound = { is: "found"; rows: LayRow[] } | { is: "failed"; why: string };

function readRow(v: unknown): LayRow | null {
  const f = rec(v), path = f?.path;
  if (!f || f.kind !== "file" || f.blocked === true || typeof path !== "string" || !path || path.length > PATH_MAX) return null;
  const parts = path.split("/"), name = parts.pop() ?? "", kind = TABLE.test(name) ? "table" : BOOK.test(name) ? "book" : null;
  // "~$": what Excel keeps beside a file that is open.
  if (!kind || name.startsWith(".") || name.startsWith("~$")) return null;
  return { kind, id: path, title: cut(line(kind === "table" ? name.replace(TABLE, "") : name), NAME_MAX) || name, words: cut(line(parts.join(" / ")), NAME_MAX), at: typeof f.mtime === "number" && Number.isFinite(f.mtime) ? f.mtime : 0 };
}
const rowsOf = (answer: unknown, key: "entries" | "results"): LayRow[] => { const list = rec(answer)?.[key]; return Array.isArray(list) ? list.flatMap((v: unknown) => readRow(v) ?? []) : []; };
/** Files whose names have these letters. `since` makes Files say when each was changed; one byte to read means that it opens none. */
const named = (query: string) => mini.call<unknown>(FILES_SEARCH, { query, since: 0, byteBudget: 1 }, { timeoutMs: WAIT_MS });

/** Finds tables by name, for as long as one dialog is open: what is there is asked for once, and what is typed is looked for in it. */
export function tableFinder(): (query: string) => Promise<TablesFound> {
  let all: Promise<LayRow[]> | null = null;
  const list = async (): Promise<LayRow[]> => {
    // The folder itself has to open; a search that fails takes nothing from what it lists.
    const [top, ...deep] = await Promise.all([mini.call<unknown>(FILES_LIST, {}, { timeoutMs: WAIT_MS }), named(".csv").catch(() => null), named(".tsv").catch(() => null)]);
    return [...rowsOf(top, "entries"), ...deep.flatMap((d) => rowsOf(d, "results"))].filter((r) => r.kind === "table");
  };
  return async (query) => {
    const q = query.trim().toLowerCase();
    try {
      all ??= list().catch((e: unknown) => { all = null; throw e; });
      const [known, more] = await Promise.all([all, q ? named(q).then((a) => rowsOf(a, "results"), () => []) : []]);
      const once = new Map([...known, ...more].filter((r) => !q || r.id.slice(r.id.lastIndexOf("/") + 1).toLowerCase().includes(q)).map((r) => [r.id, r]));
      return { is: "found", rows: [...once.values()].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)) };
    } catch { return { is: "failed", why: (await appAway(FILES_APP, "Files")) ?? "Your files could not be read just now." }; }
  };
}
