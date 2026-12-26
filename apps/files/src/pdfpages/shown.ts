// Drawing and reading PDFs in Files, shared by "Arrange PDF pages" and "Make a table from these files": one opening at a time.
// The one place that starts pdf.js, with its worker and its way round a frame that allows none. Reader owns it; both apps carry the same built piece.
import { openPdf, type PdfDocument } from "../../../reader/src/pdf";
import type { Pieces } from "./pdf/objects";

export type Source = Exclude<Parameters<typeof openPdf>[0], Uint8Array>;
/** What pdf.js draws from: it asks for the bytes it needs, which are here already. */
export const asSource = (pieces: Pieces): Source => ({ length: pieces.length, initial: pieces.read(0, 65_536), reads: 0, read: async (from: number, to: number) => pieces.read(from, to) });

/**
 * One opening or closing at a time, across sheets too. pdf.js refuses to open a document on its worker while another one is
 * still being closed there, which would look like a damaged file.
 */
let gate: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = gate.then(work);
  gate = mine.catch(() => {});
  return mine;
}
export const showPdf = (source: Source): Promise<PdfDocument> => inTurn(() => openPdf(source));
/** A close that never ends does not hold up what comes after it. */
export const putAway = (doc: PdfDocument): Promise<void> => inTurn(() => Promise.race([doc.destroy().catch(() => {}), new Promise<void>((ok) => { setTimeout(ok, 3000); })]));
