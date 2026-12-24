// Print (everyday basics, CR IDE3): one entry in the More menu and one shortcut, served by the page's engine through
// `host.webview/print`. A downloadable Chromium renders the page as a PDF and the host writes it to the Downloads folder under
// a new name; the built-in engine opens the system print dialog over the page (macOS and Linux today), where a person can also save a
// PDF. The entry is offered only where the engine's row says `features.page.print: true`, so nothing is offered that would
// fail without a word.
import { isUnsupported, type EngineInfo } from "./engines/model";
import { isWebUrl } from "./core/url";
import { darkPagesOn } from "./darkPagesLab";
import { quietToast } from "./live";
import { pages } from "./pages";
import { wv } from "./webview";

export const PRINT_LABEL = "Save page as PDF";
export const PRINT_DIALOG_LABEL = "Print…";

type PrintEngine = Pick<EngineInfo, "features"> & { builtIn?: boolean };

/** What the entry says for this engine: the built-in engine opens the print dialog, an engine pack saves a PDF. */
export const printLabel = (engine: PrintEngine | undefined): string => (engine?.builtIn ? PRINT_DIALOG_LABEL : PRINT_LABEL);

/** Only an explicit `true` counts: the flag is newer than the op, so a row without it (an older host, the built-in engine) cannot. */
export const printsPdf = (engine: PrintEngine | undefined): boolean => engine?.features?.page?.print === true;

/** Whether the entry is shown for the tab in front: its engine can, and a web page is open in it. */
export function canSavePdf(engine: PrintEngine | undefined, tab: { url: string } | null | undefined, page: { wvId?: string; failed?: string } | undefined): boolean {
  return printsPdf(engine) && !!tab && isWebUrl(tab.url) && !!page?.wvId && !page.failed;
}

export const pdfSavedText = (name: string): string => (name ? `Saved ${name} to Downloads` : "Saved the page as a PDF in Downloads");

export const PRINT_UNAVAILABLE_TEXT = "Printing isn't available in this view.";
export const PRINT_NEEDS_PAGE_TEXT = "Open a web page to print it.";

const busy = new Set<string>();

/** Print the tab's page. Where the engine saved a PDF, say where it went; a print dialog speaks for itself. Answers whether it worked. */
export async function savePageAsPdf(tabId: string): Promise<boolean> {
  const wvId = pages.peek()[tabId]?.wvId;
  if (!wvId || busy.has(tabId)) return false;
  busy.add(tabId);
  try {
    // Dark websites (Labs): on paper a page is as its site made it.
    const out = await (darkPagesOn.peek() ? (await import("./darkPages")).forPrint(tabId, () => wv.print(wvId)) : wv.print(wvId));
    // The built-in engine answers `{}` once its print dialog is up: there is no file to name.
    const saved = typeof out?.path === "string" || typeof out?.name === "string";
    if (saved) quietToast(pdfSavedText(typeof out?.name === "string" ? out.name.slice(0, 80) : ""));
    return true;
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    quietToast(isUnsupported(e) ? "This page can't be printed or saved as a PDF here." : message || "Couldn't print this page.");
    return false;
  } finally { busy.delete(tabId); }
}

/**
 * Print from a command a person chose (the command bar). The ⌘P key is left alone where the engine cannot print; a chosen
 * command must answer instead, so it says why in plain words.
 */
export async function printFromCommand(
  engine: PrintEngine | undefined,
  tab: { url: string } | null | undefined,
  page: { wvId?: string; failed?: string } | undefined,
  tabId: string,
): Promise<void> {
  if (canSavePdf(engine, tab, page)) { await savePageAsPdf(tabId); return; }
  quietToast(tab && isWebUrl(tab.url) ? PRINT_UNAVAILABLE_TEXT : PRINT_NEEDS_PAGE_TEXT);
}
