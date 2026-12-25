// The words of a PDF or a text file the person added to a message: read in this window by the readers Mini has (`@mini/filetext`, and the Reader's
// pdf.js, as Files starts it), on bytes already in hand. Loaded when the first one is added. Card numbers are taken out before the
// words are put in the message; the words are untrusted file content.
import { readFileWords } from "@mini/filetext";
import type { OpenPdf } from "@mini/filetext/pdf";
import { openPdf as openInReader } from "../../../reader/src/pdf";
import { pdfWithoutCards } from "../core/receipt";

const open: OpenPdf = async (bytes) => {
  const doc = openInReader({ length: bytes.length, initial: bytes.subarray(0, 65_536), reads: 0, read: async (from, to) => bytes.subarray(from, to) });
  doc.catch(() => undefined);
  return { doc: doc as unknown as Awaited<ReturnType<OpenPdf>>["doc"], end: () => { closing = doc.then((d) => Promise.race([d.destroy().catch(() => undefined), new Promise((ok) => { setTimeout(ok, 3000); })]), () => undefined); } };
};
const TEXT_CUT = "\n[cut: the file goes on, and only its start is here]";
/** One PDF at a time: pdf.js refuses to open one while another is still being closed. */
let gate: Promise<unknown> = Promise.resolve(), closing: Promise<unknown> = Promise.resolve();

/** Throws a sentence for the person when the file can't be read. `cut` says that the text stops before the file does. */
export function readPdfWords(file: File, maxChars: number, openPdf: OpenPdf = open): Promise<{ text: string; cut: boolean }> {
  const mine = gate.then(async () => {
    const { kind, text, cut } = await readFileWords(file, maxChars - TEXT_CUT.length, openPdf);
    // A PDF says itself where it stops. Said for a text file too, so that what is read cannot pass for the whole file.
    return { text: pdfWithoutCards(text) + (cut && kind === "text" ? TEXT_CUT : ""), cut };
  });
  gate = mine.catch(() => undefined).then(() => closing);
  return mine;
}
