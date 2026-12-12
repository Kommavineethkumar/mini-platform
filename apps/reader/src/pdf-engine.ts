// The only importer of the vendored pdf.js (314 KB core + a 1.3 MB worker bundle kept as text). pdf.ts loads this module with
// `import()` on the first PDF open, so a Reader that has no document to show never downloads or parses either. Anything that
// must extend or call pdf.js at definition time (the range transport) lives here, behind the same boundary.
import * as pdfjsModule from "../vendor/pdfjs/pdf.min.mjs";
import workerSource from "../vendor/pdfjs/pdf.worker.min.mjs?raw";
import type { PdfJs, RangeTransportCtor } from "./pdf";
import type { RangeSource } from "./ranged";

export { workerSource };
export const pdfjs = pdfjsModule as unknown as PdfJs;
export const pdfjsVersion = pdfjs.version;
export const TextLayer = pdfjs.TextLayer;

/** A range transport answering pdf.js's byte-range requests from a `RangeSource` (chunked `host.fs` reads). */
export class SourceTransport extends (pdfjs.PDFDataRangeTransport as RangeTransportCtor) {
  private aborted = false;
  constructor(private readonly source: RangeSource, private readonly fail: (e: unknown) => void) { super(source.length, source.initial.slice(), false, null); }
  override requestDataRange(begin: number, end: number) {
    if (this.aborted) return;
    // `.slice()`: a structured clone of a view would copy its whole 2 MiB buffer, not just the requested bytes.
    this.source.read(begin, end).then(
      (chunk) => { if (!this.aborted) this.onDataRange(begin, chunk.slice()); },
      (e) => { if (!this.aborted) this.fail(e); },
    );
  }
  override abort() { this.aborted = true; }
}
