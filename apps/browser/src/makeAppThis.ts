// "Make an app from this…" in the page menus (Labs: Mini's switch `labs.makeapp`): hands Builder the page in front, which shows what
// came and makes nothing until the person says so. It reads the page as "Save page to Notes" and "Get a table from this page" do.
// `sharePageAction` (./integrations.ts) comes first and refuses what no other app may have, a private tab before anything else.
import { makeAppRequest } from "@mini/sdk";
import { isCurrentPageActionSource, pageActionChanged, readPageSelection, readPageText, type PageActionSource } from "./integrations";
import { quietToast } from "./live";
import { pageSeed, type PageInFront } from "./makeAppFrom";
import { mini } from "./mini";
import { readPageTables } from "./pageTables";

/** `selected`: the words the menu was opened on, "" for none. Undefined when the menu does not know, and the page is asked. */
export async function makeAppThis(tab: { id: string; url: string; title?: string }, selected: string | undefined, source: PageActionSource): Promise<void> {
  const page: PageInFront = { url: tab.url, title: tab.title };
  const words = async (read: Promise<unknown>) => { const s = await read.catch(() => undefined); return typeof s === "string" ? s : undefined; };
  page.selection = selected ?? await words(readPageSelection(tab.id));
  if (!page.selection?.trim()) {
    page.text = await words(readPageText(tab.id));
    if (page.text?.trim()) {
      const read = await readPageTables(tab.id);
      if (read.state === "ready") { page.tables = read.tables; page.more = read.more; }
    }
  }
  if (!isCurrentPageActionSource(source)) { quietToast(pageActionChanged); return; }
  // The shell says every outcome but a send that breaks.
  try { await mini.intents.send(makeAppRequest(pageSeed(page))); } catch { quietToast("Could not make an app from this page. Try again."); }
}
