// The only importer here of the vendored pdf.js (the Reader's copy: one version for all of Mini). `pdf.ts` loads this module with
// `import()` when the first PDF is added, so a window that never reads one never fetches it.
/// <reference path="./env.d.ts" />
import * as pdfjsModule from "../../../apps/reader/vendor/pdfjs/pdf.min.mjs";
import workerSource from "../../../apps/reader/vendor/pdfjs/pdf.worker.min.mjs?raw";
import type { PdfJs } from "./pdf";

export { workerSource };
export const pdfjs = pdfjsModule as unknown as PdfJs;
