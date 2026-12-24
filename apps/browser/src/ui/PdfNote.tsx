// One quiet line above a page that is a PDF: Reader can search, mark and cite it, the page here cannot (openPdf.ts).
import { Banner, Button } from "@mini/kit";
import { hushPdfNote, OPEN_PDF_LABEL, openPdfInReader, pdfNoteFor } from "../openPdf";
import type { Tab } from "../core/types";

export function PdfNote({ tab }: { tab: Tab }) {
  const url = pdfNoteFor(tab);
  if (!url) return null;
  return (
    <Banner class="br-note" layout="bleed" role="note" icon="doc" onDismiss={() => hushPdfNote(tab.id, url)}
      action={<Button size="sm" onClick={() => openPdfInReader(tab.id)}>{OPEN_PDF_LABEL}</Button>}>This page is a PDF.</Banner>
  );
}
