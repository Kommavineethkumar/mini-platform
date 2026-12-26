// "Copy with source" and "Copy link to this passage" for words selected on a page or in Reader (core/copySource.ts has the
// formats). Reads the page's selection only on the press, and copies nothing when the page changed meanwhile. A copy is the
// person's own, so a private tab may be copied from; nothing here is handed to another app.
import { passageLink, quoteWithSource } from "./core/copySource";
import { copyRich } from "./clipboardRich";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged, readPageSelection, type PageActionSource } from "./integrations";
import { mini } from "./mini";
import { quietToast } from "./live";
import { tabs } from "./state";
import { copyAndToast } from "./tabActions";

export type PassageCopy = "source" | "link";

export async function copyPassage(tabId: string, what: PassageCopy, selected?: string, captured?: PageActionSource): Promise<boolean> {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  const source = captured ?? capturePageActionSource(tabId);
  if (!tab || !source || source.tabId !== tabId || !isCurrentPageActionSource(source)) { quietToast(pageActionChanged); return false; }
  const current = () => isCurrentPageActionSource(source);
  const text = selected ?? await readPageSelection(tabId).catch(() => undefined);
  if (!current()) { quietToast(pageActionChanged); return false; }
  if (typeof text !== "string") { quietToast("Browser couldn’t read this selection. Try again, or select the text again."); return false; }
  if (!text.trim()) { quietToast("Select some text on the page first."); return false; }
  if (what === "link") {
    const link = passageLink(tab.url, text);
    if (!link) { quietToast("This page has no web address to link to."); return false; }
    return copyAndToast(link, "Link to this passage copied", "Couldn't copy the link", current);
  }
  const ok = await copyRich(quoteWithSource(text, { url: tab.url, title: tab.title }), current);
  if (!current()) return false;
  if (ok) mini.ui.toast("Copied with its source"); else mini.ui.toastError("Couldn't copy. Select the text and copy it instead.");
  return ok;
}
