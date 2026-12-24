// The vendored pdf.js build is plain JavaScript; only the surface the Reader uses is typed here (see pdf.ts).
declare module "*.min.mjs" {
  const pdfjs: import("./pdf").PdfJs;
  export = pdfjs;
}
declare module "*.min.mjs?raw" {
  const source: string;
  export default source;
}
declare module "*.css";
declare module "*.pdf?raw" {
  const file: string;
  export default file;
}
