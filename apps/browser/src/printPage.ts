// Print a page and save it as a PDF. Both are the person's own act on a page they can see, so an assistant, another app or a
// task never reaches the host ops (they refuse it too). A page that cannot be printed says so in plain words and nothing is
// written; a saved file is added to Downloads like any other download, so it can be opened, found and cleared from there.
import type { Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { noteDownload, quietToast } from "./live";
import { downloadVerdict } from "./orgPolicy";
import { engineInfoOfTab, webviewIdOf } from "./pages";
import { wv, type PdfResult } from "./webview";
import type { EngineInfo } from "./engines/model";

type What = "print" | "savePdf";
type PrintTab = Pick<Tab, "id" | "url" | "title" | "private" | "agent">;
type EngineRow = Pick<EngineInfo, "features"> | undefined;

export interface PrintDeps {
  wvId: (tabId: string) => string | undefined;
  engine: (tabId: string) => EngineRow;
  print: (wvId: string) => Promise<unknown>;
  printToPdf: (wvId: string, name?: string) => Promise<PdfResult>;
  verdict: (host: string) => { rule: string; note?: string };
  note: (e: Parameters<typeof noteDownload>[0], ctx: Parameters<typeof noteDownload>[1]) => unknown;
  toast: (text: string) => unknown;
}

const live: PrintDeps = {
  wvId: webviewIdOf,
  engine: (id) => engineInfoOfTab(id),
  print: (id) => wv.print(id),
  printToPdf: (id, name) => wv.printToPdf(id, name),
  verdict: (host) => downloadVerdict(undefined, host),
  note: noteDownload,
  toast: (text) => quietToast(text),
};

const CANT_PRINT = "This page can't be printed here. Try Save as PDF.";
const CANT_SAVE = "This page can't be saved as a PDF here yet.";

/** Why this page cannot be printed or saved right now, in words for the person, or null when it can. */
export function printRefusal(what: What, tab: PrintTab | null | undefined, wvId: string | undefined, engine: EngineRow): string | null {
  if (!tab || !isWebUrl(tab.url)) return "Open a web page first.";
  if (tab.agent) return "Switch to one of your own tabs first.";
  if (!wvId) return "Wait for the page to finish opening.";
  const page = engine?.features?.page;
  if (what === "print" && page?.print === false) return page.savePdf === false ? CANT_SAVE : CANT_PRINT;
  if (what === "savePdf" && page?.savePdf === false) return CANT_SAVE;
  return null;
}

export const canPrint = (tab: PrintTab | null | undefined, wvId: string | undefined, engine: EngineRow): boolean => printRefusal("print", tab, wvId, engine) === null;
export const canSavePdf = (tab: PrintTab | null | undefined, wvId: string | undefined, engine: EngineRow): boolean => printRefusal("savePdf", tab, wvId, engine) === null;

/** [`printRefusal`] for this tab as the Browser knows it now. */
export const printNowRefusal = (what: What, tab: PrintTab | null | undefined): string | null =>
  printRefusal(what, tab, tab ? webviewIdOf(tab.id) : undefined, tab ? engineInfoOfTab(tab.id) : undefined);

/** The host's own words for a failure when it has plain ones, else ours. */
function failure(e: unknown, unsupported: string): string {
  const code = e && typeof e === "object" ? (e as { code?: unknown }).code : undefined;
  const message = e instanceof Error ? e.message : "";
  if (code === "unsupported" || code === "unsupported_role") return unsupported;
  if (code === "timeout") return "Saving took too long. Try again.";
  if (code === "forbidden") return "Only you can save a page as a PDF.";
  return message || "Couldn't save the page. Try again.";
}

/** Open the print dialog for this tab's page. */
export async function printTab(tab: PrintTab | null | undefined, deps: PrintDeps = live): Promise<boolean> {
  const wvId = tab ? deps.wvId(tab.id) : undefined;
  const refusal = printRefusal("print", tab, wvId, tab ? deps.engine(tab.id) : undefined);
  if (refusal || !wvId) { deps.toast(refusal ?? "Open a web page first."); return false; }
  try {
    await deps.print(wvId);
    return true;
  } catch (e) {
    const code = e && typeof e === "object" ? (e as { code?: unknown }).code : undefined;
    deps.toast(code === "unsupported" || code === "unsupported_role" ? CANT_PRINT : failure(e, CANT_PRINT));
    return false;
  }
}

const saving = new Set<string>();

/** Save this tab's page as a PDF in Downloads and add it to the Downloads list. */
export async function savePdfTab(tab: PrintTab | null | undefined, deps: PrintDeps = live): Promise<boolean> {
  const wvId = tab ? deps.wvId(tab.id) : undefined;
  const refusal = printRefusal("savePdf", tab, wvId, tab ? deps.engine(tab.id) : undefined);
  if (refusal || !tab || !wvId) { deps.toast(refusal ?? "Open a web page first."); return false; }
  // The organization's download rule covers this file too: a block means nothing is made, an ask shows its note first.
  if (saving.has(tab.id)) { deps.toast("Still saving this page. One moment."); return false; }
  // The page made this file itself, so the note never says the site "sent" it: ask for the general words (no host).
  const verdict = deps.verdict("");
  if (verdict.rule === "block") { deps.toast("Your organization doesn't allow downloads in the Browser."); return false; }
  if (verdict.rule === "ask" && verdict.note) deps.toast(verdict.note);
  saving.add(tab.id);
  try {
    const saved = await deps.printToPdf(wvId, tab.title.trim().slice(0, 200) || undefined);
    deps.note(
      { state: "completed", suggestedFilename: saved.name, path: saved.path, receivedBytes: saved.bytes, totalBytes: saved.bytes, url: tab.url },
      { private: tab.private, tabId: tab.id, wvId, pageUrl: tab.url },
    );
    deps.toast(`Saved ${saved.name} to Downloads${saved.truncated ? ". The page was very long, so the end was left off." : ""}`);
    return true;
  } catch (e) {
    deps.toast(failure(e, CANT_SAVE));
    return false;
  } finally {
    saving.delete(tab.id);
  }
}
