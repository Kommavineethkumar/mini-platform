// "Make an app from this…" in More: what Builder is handed of the open PDF. The words the person selected, or, with none selected,
// what the PDF says from its start. Pure: App.tsx sends it, and the SDK's `makeAppRequest` cuts it to its limits. `back` is where the
// Reader opens it again, as a source kept by any other app is opened (notesHandoff.ts): no notes, review or reading place goes along.
import { sourceView, type AppSeedInput } from "@mini/sdk";
import { passageSource } from "./notesHandoff";

/** `path`: "" for a PDF picked from the computer, which nothing can open again. */
export interface OpenPdf { title: string; path: string; page: number }

function backTo(d: OpenPdf, quote = ""): Pick<AppSeedInput, "back"> {
  const source = passageSource(d, d.page, quote);
  if (!source) return {};
  const { view, params } = sourceView(source);
  return { back: { view, params } };
}

/** Selected words, on page `d.page`. They are found again and lit on the way back. */
export const passageSeed = (d: OpenPdf, words: string): AppSeedInput => ({ kind: "passage", title: d.title, text: words, ...backTo(d, words) });

/** The PDF itself with its text, or null when it has none (a scan): its name alone says too little. */
export const pdfSeed = (d: OpenPdf, text: string): AppSeedInput | null => (text.trim() ? { kind: "file", title: d.title, text, ...backTo(d) } : null);
