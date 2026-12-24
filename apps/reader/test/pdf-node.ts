// Test helper: run the vendored pdf.js in Node (main-thread "fake worker") and feed the real extractor.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import * as pdfjsModule from "../vendor/pdfjs/pdf.min.mjs";
import { extractModel, loadOutline } from "../src/reading/extract";
import type { PdfDocument } from "../src/pdf";

const pdfjs = pdfjsModule as unknown as { getDocument(o: Record<string, unknown>): { promise: Promise<PdfDocument> }; GlobalWorkerOptions: { workerSrc: string } };
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(import.meta.dirname, "../vendor/pdfjs/pdf.worker.min.mjs")).href;

export async function openFixture(name: string): Promise<PdfDocument> {
  const data = new Uint8Array(readFileSync(resolve(import.meta.dirname, "fixtures", name)));
  return pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise;
}
export async function fixtureModel(name: string) {
  const doc = await openFixture(name);
  return { doc, model: await extractModel(doc), outline: await loadOutline(doc) };
}
export async function bytesModel(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise;
  return { doc, model: await extractModel(doc) };
}
export const openBytes = (bytes: Uint8Array): Promise<PdfDocument> =>
  pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, enableXfa: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise;
