# Vendored pdf.js

`pdf.min.mjs` (core API) and `pdf.worker.min.mjs` (parser worker) are Mozilla **pdf.js 4.5.136**
(build `3a21f03b0`), licensed **Apache-2.0**, Copyright 2024 Mozilla Foundation
(<https://github.com/mozilla/pdf.js>, licence text: the Apache-2.0 `LICENSE` at the repository root applies
verbatim to these two files; the notice banner is kept as the first line of each).

They are the two `build/*.mjs` files of the PDF.js "generic" build, minified with esbuild
(`minify: true, format: "esm", target: "es2022", legalComments: "none"`) and nothing else. Why vendored and not an
npm dependency: the Reader must build offline and deterministically with the rest of the monorepo, and a minified copy
is 1.6 MB instead of 2.8 MB in git. To update: replace both files from a newer `pdfjs-dist` build, re-minify the same
way, and run `pnpm --filter @mini-app/reader test` (the render test opens real PDFs).

Not vendored on purpose: the viewer (`web/viewer.*`), cMaps, standard font data and the Tesseract OCR bundle (9 MB).
The Reader draws its own viewer, so none of them is needed, and the OCR bundle alone would exceed the 2 MiB
per-package limit (`tools/binary-budget.mjs`).
