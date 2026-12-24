// The vendored pdf.js build is plain JavaScript; only what `pdf.ts` uses is typed (`PdfJs` there).
declare module "*.min.mjs" {
  const pdfjs: import("./pdf").PdfJs;
  export = pdfjs;
}
declare module "*.min.mjs?raw" {
  const source: string;
  export default source;
}
