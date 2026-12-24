// "Keep it up to date" in "Get a table from this page" (ui/PageTablesDialog.tsx): the table goes into a CSV file in Tables that follows
// the page from then on. The worker does it (`browser.table.keep.v1`); here is what the person hears of it, also when they closed the panel
// meanwhile. docs/design/page-tables.md.
import type { PageTable } from "./core/pageTables";
import { quietToast } from "./live";
import { mini } from "./mini";
import { cut, watchUrl } from "./watch/core/page";
import { tablesToChoose } from "./watch/log/log";
import { fileName, type StartedTable } from "./watch/table/link";
import { refOf, sameTable } from "./watch/table/ref";
import type { ShownWatch } from "./watch/worker";
import { loadWatched, openTableFile, watched } from "./watchPages";

/** Only a page on the public web can be looked at again by Mini itself. */
export const canKeep = (url: string): boolean => !!watchUrl(url);
/** The watch that keeps this very table already. */
export const keptAlready = (url: string, table: PageTable, at: number): ShownWatch | undefined => {
  const u = watchUrl(url), ref = refOf(table, at);
  return u ? watched.value.find((w) => w.url === u && !!w.file && sameTable(w.table, ref)) : undefined;
};
/** Whether there is a folder to keep a file in. Tables that does not answer is asked again by the press itself. */
export const hasFolder = async (): Promise<boolean> => { try { return (await tablesToChoose({ cap: (c, op, a) => mini.cap(c, op, a), invoke: (action, input) => mini.call(action, input) })) !== null; } catch { return true; } };

/** What came of it: "" when it is done, words to show, or null when the workspace has no folder yet. */
export async function keepTable(page: { url: string; title: string; tabId?: string }, table: PageTable, at: number, take: number[], every: number): Promise<string | null> {
  if (!(await hasFolder())) return null;
  let r: StartedTable;
  try {
    r = await mini.call<StartedTable>("browser.table.keep.v1", { url: page.url, title: cut(page.title, 120), ...(page.tabId ? { tabId: page.tabId } : {}), table: refOf(table, at), take, every: `${every}m` }, { timeoutMs: 125_000 });
  } catch (e) {
    const { code, message } = e as { code?: string; message?: string };
    return (code === "forbidden" || code === "conflict") && message ? message : "Mini couldn’t set that up. Try again.";
  }
  if (!r?.path) return r?.why === "noFolder" ? null : r?.words || "Mini couldn’t set that up. Try again.";
  void loadWatched();
  openTableFile(r.path);
  if (r.had) quietToast(`${fileName(r.path)} follows this table already.`);
  else if (r.differs) quietToast("Some of it reads differently from what you see, because Mini looks at the page without your sign-in.", undefined, 9000);
  return "";
}
