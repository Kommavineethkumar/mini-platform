// "Get a table from this page": the live half (the page script is core/pageTablesScript.ts, the rules core/pageTables.ts, the panel
// ui/PageTablesDialog.tsx). The page is read when the person asks, and again only when they ask again. What was read lives in the
// open panel alone: nothing is stored or logged, and only the person's press on "Open in Tables" hands a table to another app. A
// private tab has no such button, which is why the panel works there as Reader does.
import { signal } from "@preact/signals";
import { copyText } from "./clipboard";
import { readTables, type PageTable } from "./core/pageTables";
import { pageTablesScript } from "./core/pageTablesScript";
import { isWebUrl } from "./core/url";
import { returnsEvalValues } from "./engines/model";
import { capturePageActionSource, isCurrentPageActionSource, type PageActionSource } from "./integrations";
import { evalIn, type PageInfo } from "./pages";
import { tabs } from "./state";

/** The tab whose tables the panel shows, or null while it is closed. */
export const tablesTab = signal<string | null>(null);

/**
 * Whether the menu offers it: a web page that is open and whose engine answers scripts. Never in a tab an agent is using, which is
 * not the person's page to take from.
 */
export function canTakeTables(tab: { url: string; agent?: boolean } | null | undefined, page: PageInfo | undefined, engine: Parameters<typeof returnsEvalValues>[0]): boolean {
  if (!tab || tab.agent || !isWebUrl(tab.url)) return false;
  return !(page?.failed || page?.elsewhere || page?.askEngine || page?.starting) && returnsEvalValues(engine);
}

export type TablesRead =
  | { state: "ready"; source: PageActionSource; tables: PageTable[]; more: number }
  | { state: "loading" | "failed" | "changed" | "gone" };

/** A page that takes longer than this to answer will not. */
const ANSWER_MS = 15_000;
/** One page, whatever part of it the address names. */
export const sameAddress = (a: string, b: string) => { try { return new URL(a).href.replace(/#.*$/, "") === new URL(b).href.replace(/#.*$/, ""); } catch { return false; } };

/** Read the tab's tables. The answer counts only for the very page that was asked: one that moved on meanwhile is "changed". */
export async function readPageTables(tabId: string): Promise<TablesRead> {
  const source = capturePageActionSource(tabId);
  if (!source) return { state: "gone" };
  if (tabs.peek().tabs.some((t) => t.id === tabId && t.agent)) return { state: "failed" };
  if (source.loading) return { state: "loading" };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), ANSWER_MS); });
  const raw = await Promise.race([evalIn<unknown>(tabId, pageTablesScript()).catch(() => null), late]).finally(() => clearTimeout(timer));
  if (!capturePageActionSource(tabId)) return { state: "gone" };
  if (!isCurrentPageActionSource(source)) return { state: "changed" };
  const read = readTables(raw);
  if (!read) return { state: "failed" };
  if (!sameAddress(read.url, source.url)) return { state: "changed" };
  return { state: "ready", source, tables: read.tables, more: read.more };
}

/** Copy a table as text and as HTML, so a spreadsheet gets cells; only the text where the frame will not take both. */
export async function copyTable(text: string, html: string): Promise<boolean> {
  if (copyByEvent(text, html)) return true;
  try {
    const C = (globalThis as { ClipboardItem?: new (items: Record<string, Blob>) => ClipboardItem }).ClipboardItem;
    if (C && navigator.clipboard?.write) {
      await navigator.clipboard.write([new C({ "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) })]);
      return true;
    }
  } catch { /* the text alone, below */ }
  return copyText(text);
}

/** The copy command, answered here with both kinds. It needs something selected; a selected span does not move focus as a field would. */
function copyByEvent(text: string, html: string): boolean {
  const selection = document.getSelection?.();
  if (typeof document.execCommand !== "function" || !selection) return false;
  const mark = document.createElement("span");
  let set = false;
  const onCopy = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    e.clipboardData.setData("text/plain", text);
    e.clipboardData.setData("text/html", html);
    e.preventDefault();
    e.stopImmediatePropagation();
    set = true;
  };
  try {
    mark.textContent = "-";
    mark.setAttribute("aria-hidden", "true");
    mark.style.cssText = "position:fixed;opacity:0;left:-999px;user-select:text;-webkit-user-select:text";
    document.body.appendChild(mark);
    selection.selectAllChildren(mark);
    document.addEventListener("copy", onCopy, true);
    return document.execCommand("copy") && set;
  } catch { return false; } finally {
    document.removeEventListener("copy", onCopy, true);
    selection.removeAllRanges();
    mark.remove();
  }
}
