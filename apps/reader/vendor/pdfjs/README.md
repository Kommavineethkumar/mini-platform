# Vendored pdf.js

`pdf.min.mjs` (core API) and `pdf.worker.min.mjs` (parser worker) are Mozilla **pdf.js 4.5.136**
(build `3a21f03b0`), licensed **Apache-2.0**, Copyright 2024 Mozilla Foundation
(<https://github.com/mozilla/pdf.js>; the licence text is the `LICENSE` file in this folder, and the notice banner is kept as the first line of each file).
Files uses it too, through Reader's `src/pdf.ts`, to draw the little pages of "Arrange PDF pages" (`apps/files/src/pdfpages/read.ts`): both app
packages then carry the same built file, which the Mini binary stores once.
`tools/third-party-notices.mjs` audits this folder: it checks the banners (version, licence) against its `VENDORED_JS` list, applies the licence policy, and includes pdf.js in `THIRD_PARTY_NOTICES.md` and `third-party-licenses.json`. When you update pdf.js, update that list too.

They are the two `build/*.mjs` files of the PDF.js "generic" build, minified with esbuild
(`minify: true, format: "esm", target: "es2022", legalComments: "none"`) and nothing else. Why vendored and not an
npm dependency: the Reader must build offline and deterministically with the rest of the monorepo, and a minified copy
is 1.6 MB instead of 2.8 MB in git. To update: replace both files from a newer `pdfjs-dist` build, re-minify the same
way, and run `pnpm --filter @mini-app/reader test` (the render test opens real PDFs).

Not vendored on purpose: the viewer (`web/viewer.*`), cMaps, standard font data and the Tesseract OCR bundle (9 MB).
The Reader draws its own viewer, so none of them is needed, and the OCR bundle alone would exceed the 2 MiB
per-package limit (`tools/binary-budget.mjs`).
