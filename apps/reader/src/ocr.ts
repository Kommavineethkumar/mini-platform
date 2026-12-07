import type { PdfDocument } from "./pdf";
import { MODEL_VERSION, type Block, type ModelPage, type ReadingModel } from "./reading/model";

/** The host-provided pack adapter must perform recognition locally and release its resources on abort. */
export interface OcrEngine {
  recognizePage(doc: PdfDocument, page: number, signal: AbortSignal): Promise<string>;
}

/** Collect the whole result before exposing it; cancelled or failed runs never publish partial text. */
export async function recognizeDocument(doc: PdfDocument, engine: OcrEngine, signal: AbortSignal, progress: (done: number, total: number) => void): Promise<ReadingModel> {
  const labels = await doc.getPageLabels().catch(() => null);
  const pages: ModelPage[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    signal.throwIfAborted();
    const text = (await engine.recognizePage(doc, n, signal)).trim();
    signal.throwIfAborted();
    const blocks: Block[] = text ? [{ type: "paragraph", id: `ocr-${n}-0`, page: n, ordinal: 0, text, spans: [{ t: text }] }] : [];
    pages.push({ pageNumber: n, label: labels?.[n - 1] || String(n), hasImages: true, blocks, text });
    progress(n, doc.numPages);
  }
  signal.throwIfAborted();
  const text = pages.map((p) => p.text).filter(Boolean).join("\n\n");
  return { version: MODEL_VERSION, bodyHeight: 0, pages, blocks: pages.flatMap((p) => p.blocks), headings: [], text, textLength: text.length };
}
