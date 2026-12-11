// Flow BRW-33, open a PDF link: when a link on a page downloads a PDF, the Browser hands it to Reader (the `open.file` intent Reader
// declares for application/pdf), offers it, or only keeps the download, as the person chose (setting `pdfLinks`). Pure: the live
// half is src/pdfLinks.ts.
//
// What this cannot do: a PDF the page engine shows inline (WebKit and WebView2 draw most PDFs in the page) never becomes a download,
// so it is not seen here. Seeing a PDF response before it renders needs the host (navigation-response MIME), which Mini does not have.
import { canOpenInReader, type Download } from "./downloads";

export type PdfLinks = "reader" | "ask" | "keep";
export const PDF_LINKS: readonly PdfLinks[] = ["reader", "ask", "keep"];
export const DEFAULT_PDF_LINKS: PdfLinks = "reader";

export const readPdfLinks = (raw: unknown): PdfLinks => (PDF_LINKS as readonly unknown[]).includes(raw) ? (raw as PdfLinks) : DEFAULT_PDF_LINKS;

/** A PDF download that finished in this change (it was not finished before). Only one per change: the first. */
export function finishedPdf(before: readonly Download[], after: readonly Download[]): Download | null {
  for (const d of after) {
    if (!canOpenInReader(d)) continue;
    const was = before.find((b) => b.id === d.id);
    if (!was || was.state !== "completed") return d;
  }
  return null;
}

export type PdfLinkAction = "open" | "offer" | "none";

/**
 * What to do with a PDF that a page just downloaded. Nothing for a private tab (Reader would remember the file and where you were in
 * it), for an agent's tab (the agent's downloads are its own work, not something to put in front of the person), for a download
 * the organization blocked, or when the person chose to only keep downloads. A download whose tab is unknown (closed meanwhile) is
 * offered, never opened.
 */
export function pdfLinkAction(d: Download, o: { setting: PdfLinks; tab?: { private: boolean; agent: boolean } | null }): PdfLinkAction {
  if (!canOpenInReader(d) || d.private || o.setting === "keep") return "none";
  if (o.tab?.private || o.tab?.agent) return "none";
  if (!o.tab) return "offer";
  return o.setting === "reader" ? "open" : "offer";
}

/** The quiet note for each answer. */
export const pdfLinkNote = (a: Exclude<PdfLinkAction, "none">, name: string): string =>
  a === "open" ? `Opening ${name} in Reader` : `${name} downloaded`;
