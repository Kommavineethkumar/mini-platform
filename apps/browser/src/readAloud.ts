// "Read this page aloud": the article in front, without its menus and footers, goes to Voice, which reads it beside the page and keeps the
// place. One of the places the Browser sends tab data out (docs/design/cross-app-flow.md): never from a private tab, whose page is not
// even read, and never when the page changed meanwhile.
import { readAloudView } from "@mini/sdk/readAloud";
import { readArticle } from "./articles";
import { readAloudText } from "./core/readAloudText";
import { shareData } from "./core/share";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged, readPageSelection, sharePageAction, type PageActionSource } from "./integrations";
import { quietToast } from "./live";
import { mini } from "./mini";
import { readerSelectedText } from "./readerSelection";
import { tabs } from "./state";

export const READ_PAGE_LABEL = "Read this page aloud";

export async function readPageAloud(tabId: string, captured?: PageActionSource): Promise<void> {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  if (tab.private) { quietToast("Private pages are not shared with other apps."); return; }
  const page = shareData(tab), source = captured ?? capturePageActionSource(tabId);
  if (!page) { quietToast("Only pages on the web can be read aloud."); return; }
  if (!source || source.tabId !== tabId || !isCurrentPageActionSource(source)) { quietToast(pageActionChanged); return; }
  if (source.loading) { quietToast("Wait for this page to finish loading, then try again."); return; }
  const read = await readArticle(tabId, source);
  if (read === "changed" || !isCurrentPageActionSource(source)) { quietToast(pageActionChanged); return; }
  if (read === "unread") { quietToast("Browser couldn’t read this page. Try again after it loads."); return; }
  const text = read === "empty" ? "" : readAloudText(read.article.blocks);
  const view = read === "empty" ? null : readAloudView("dev.mini.browser", { text, title: read.article.title || page.title || page.url, back: { view: "main", params: { url: page.url } } });
  if (!view) { quietToast("There is no article on this page. Select some words, then choose Read selection aloud."); return; }
  mini.ui.openView(view);
}

/** "Read aloud" in the bar's menu, which does not know whether words are selected: those when there are some, else the page. */
export async function readTabAloud(tabId: string): Promise<void> {
  const tab = tabs.value.tabs.find((t) => t.id === tabId), source = capturePageActionSource(tabId);
  // A private page is refused before anything of it is read.
  const words = tab?.private ? "" : readerSelectedText() ?? await readPageSelection(tabId).catch(() => "");
  if (typeof words === "string" && words.trim()) await sharePageAction(tabId, "speak", words, source);
  else await readPageAloud(tabId, source);
}
