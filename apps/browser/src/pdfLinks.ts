// Flow BRW-33, open a PDF link: the live half. When a download that this Browser view saw finishes as a PDF, Reader gets it through
// the `open.file` intent (live.ts `openDownloadInReader`, the same path as the Downloads panel's "Open in Reader"), or a quiet note
// offers it, as Settings › Browser › PDF links says (core/pdfLinks.ts). A copy in the
// workspace's folder is made either way, as Reader opens nothing else: by Reader, or with the card for downloads (Labs) by
// src/keepDownload.ts, which says where it is. Nothing leaves the device: the file is already on disk and
// Reader is a local app. Private and agent tabs only keep the download.
import { finishedPdf, pdfLinkAction, pdfLinkNote, readPdfLinks } from "./core/pdfLinks";
import type { Download } from "./core/downloads";
import { openPdf } from "./keepDownload";
import { downloadChanges, quietToast } from "./live";
import { settings, tabs } from "./state";

export interface PdfLinkDeps {
  open(d: Download): Promise<void>;
  note(text: string, action?: { label: string; run(): void }): void;
}

const live: PdfLinkDeps = {
  open: openPdf,
  note: (text, action) => { quietToast(text, action, action ? 8000 : 4200); },
};

/** Called with every live change to the downloads list (live.ts `downloadChanges`). */
export function notePdfLink(before: readonly Download[], after: readonly Download[], d: PdfLinkDeps = live): void {
  const pdf = finishedPdf(before, after);
  // Several files saved together are for the folder: none of them opens, and one line speaks for them all (pageFiles.ts).
  if (!pdf || pdf.batch) return;
  const tab = pdf.tabId ? tabs.peek().tabs.find((t) => t.id === pdf.tabId) : undefined;
  const action = pdfLinkAction(pdf, { setting: readPdfLinks(settings.peek().pdfLinks), tab: tab ? { private: !!tab.private, agent: !!tab.agent } : null });
  if (action === "none") return;
  if (action === "open") {
    d.note(pdfLinkNote("open", pdf.name));
    void d.open(pdf);
    return;
  }
  d.note(pdfLinkNote("offer", pdf.name), { label: "Open in Reader", run: () => { void d.open(pdf); } });
}

/** Start listening (once per view). Returns a function that stops. */
export function startPdfLinks(): () => void {
  const fn = (before: Download[], after: Download[]) => notePdfLink(before, after);
  downloadChanges.add(fn);
  return () => { downloadChanges.delete(fn); };
}
