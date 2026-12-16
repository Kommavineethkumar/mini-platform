// Save page as PDF (everyday basics): the More menu's entry and its shortcut. The page's engine renders the PDF and the host
// writes it to the Downloads folder under a new name (`host.webview/print`). The entry is offered only where the engine's row
// says `features.page.print: true`. That is the downloadable Chromium today. The built-in engine has no print op yet, so its
// row says nothing and the entry stays hidden there: nothing is offered that would fail without a word.
import { isUnsupported, type EngineInfo } from "./engines/model";
import { isWebUrl } from "./core/url";
import { quietToast } from "./live";
import { pages } from "./pages";
import { wv } from "./webview";

export const PRINT_LABEL = "Save page as PDF";

/** Only an explicit `true` counts: the flag is newer than the op, so a row without it (an older host, the built-in engine) cannot. */
export const printsPdf = (engine: Pick<EngineInfo, "features"> | undefined): boolean => engine?.features?.page?.print === true;

/** Whether the entry is shown for the tab in front: its engine can, and a web page is open in it. */
export function canSavePdf(engine: Pick<EngineInfo, "features"> | undefined, tab: { url: string } | null | undefined, page: { wvId?: string; failed?: string } | undefined): boolean {
  return printsPdf(engine) && !!tab && isWebUrl(tab.url) && !!page?.wvId && !page.failed;
}

export const pdfSavedText = (name: string): string => (name ? `Saved ${name} to Downloads` : "Saved the page as a PDF in Downloads");

const busy = new Set<string>();

/** Save the tab's page as a PDF and say where it went. Answers whether a file was written. */
export async function savePageAsPdf(tabId: string): Promise<boolean> {
  const wvId = pages.peek()[tabId]?.wvId;
  if (!wvId || busy.has(tabId)) return false;
  busy.add(tabId);
  try {
    const out = await wv.print(wvId);
    quietToast(pdfSavedText(typeof out?.name === "string" ? out.name.slice(0, 80) : ""));
    return true;
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    quietToast(isUnsupported(e) ? "This page can't be saved as a PDF here." : message || "Couldn't save this page as a PDF.");
    return false;
  } finally { busy.delete(tabId); }
}
