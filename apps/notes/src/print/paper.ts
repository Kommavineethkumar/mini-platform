// A note as pages of paper (labs, setting `labsPrint`): its words as the web page an export writes draws them (portable.ts),
// with a look made for paper. Pure: putting it in the page and opening the print window is print.ts.
import { titleOf } from "../core";
import { opened, richCss } from "../rich/html";
import { exportFileName, markdownHtml } from "../portable";

export interface Paper {
  /** What the print window offers as the name of a PDF. */
  name: string;
  html: string;
  /** Pages drawn by the view itself (slides, present/) in place of `html`: put into `at`, and taken out again by what it answers. */
  draw?: (at: HTMLElement) => () => void;
  /** The page they go on, in place of PAGE_CSS. */
  page?: string;
}

const BLOCK = /^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||```|~~~|!\[|(?:[-*_]\s*){3,}$)/;

/** The note's first line as its heading. The list and the title bar call it the title already; on paper it should look like one. */
export function headed(text: string): string {
  const lines = text.split(/\r\n|\r|\n/), at = lines.findIndex((l) => l.trim());
  const first = lines[at];
  if (first === undefined || BLOCK.test(first) || lines[at + 1]?.trim()) return text;
  lines[at] = `# ${first.trim()}`;
  return lines.join("\n");
}

/** `html`: the note's words drawn already, with its sources written another way (leave/). */
export function paperOf(text: string, pictures?: ReadonlyMap<string, string>, html = markdownHtml(headed(text), pictures)): Paper {
  return { name: exportFileName(titleOf(text), "html").replace(/\.html$/, ""), html: `<style>${richCss(html, "paper")}</style><article>${opened(html)}</article>` };
}

// Ink on paper is black on white whatever theme the note is written in, so none of Mini's own tokens belong here.
/** The page itself: its margins, and the page number where the print engine can write one. */
export const PAGE_CSS = [
  "@media screen{.note-print{display:none}}",
  "@page{margin:18mm 17mm 20mm;@bottom-right{content:counter(page) ' / ' counter(pages);font:9pt system-ui,sans-serif;color:#666}}", // style-ok: ink on paper
  "@media print{html,body{background:#fff!important;color:#111!important;color-scheme:light!important;display:block!important;position:static!important;width:auto!important;height:auto!important;min-height:0!important;margin:0!important;padding:0!important;overflow:visible!important}", // style-ok: ink on paper
  "body>:not(.note-print){display:none!important}}",
].join("");

/** The note on it. */
export const PAPER_CSS = [
  ":host{all:initial;display:block;color:#111;font:11pt/1.5 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;print-color-adjust:exact;-webkit-print-color-adjust:exact}", // style-ok: ink on paper
  "article>:first-child{margin-top:0}p,ul,ol,blockquote,pre,table{margin:0 0 .8em}p,li{orphans:3;widows:3;overflow-wrap:anywhere}", // style-ok: ink on paper
  "h1,h2,h3,h4,h5,h6{line-height:1.25;margin:1.5em 0 .45em;break-after:avoid;font-weight:650}h1{font-size:20pt}h2{font-size:14.5pt}h3{font-size:12.5pt}h4,h5,h6{font-size:11pt}", // style-ok: ink on paper
  "a{color:#0b4fb3;text-decoration:underline;text-underline-offset:2px}.wiki{font-weight:550}.tag{color:#555}", // style-ok: ink on paper
  "code{font:.9em ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:9pt 11pt;border:1px solid #ccc;border-radius:5pt;background:#f7f7f7}", // style-ok: ink on paper
  "blockquote{padding-inline-start:11pt;border-inline-start:2.5pt solid #bbb;color:#333}hr{border:0;border-top:1px solid #bbb;margin:1.4em 0}", // style-ok: ink on paper
  "ul,ol{padding-inline-start:1.4em}li{margin:.15em 0}li.task,li.num{list-style:none;margin-left:-1.4em}.marker{font-variant-numeric:tabular-nums}", // style-ok: ink on paper
  // A box drawn here, not the browser's own control: that one prints grey, and as ticked and unticked alike in black and white.
  "li.task{display:grid;grid-template-columns:auto 1fr;column-gap:7pt}li.task>input{appearance:none;-webkit-appearance:none;width:10pt;height:10pt;margin:3.2pt 0 0;border:1pt solid #333;border-radius:2pt}", // style-ok: ink on paper
  "li.task>input:checked{background:#333 url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Cpath d='M2 5.2 4.2 7.4 8 3' fill='none' stroke='white' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\") center/100% no-repeat}", // style-ok: ink on paper
  "table{border-collapse:collapse;max-width:100%}th,td{border:1px solid #bbb;padding:4pt 7pt;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#f2f2f2;font-weight:600}thead{display:table-header-group}", // style-ok: ink on paper
  "tr,img,pre,blockquote{break-inside:avoid}img{max-width:100%;max-height:150mm;height:auto;vertical-align:middle}td img,li img{max-height:25mm}.pictures{display:flex;flex-wrap:wrap;gap:6pt}.pictures img{min-width:0}.pictures img:not(:only-child){max-width:calc(50% - 3pt);object-fit:contain}", // style-ok: ink on paper
].join("");
