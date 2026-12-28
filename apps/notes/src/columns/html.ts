// Columns as text for a file (portable.ts). A web page and paper set them side by side; a mail or a document they are pasted into
// knows only tables for that. `data-more` is what the note says of their widths, for a note they are pasted into. Pure.
import type { BoxHead } from "../rich/box";
import { esc } from "../rich/el";
import { widthsOf } from "./model";

export function columnsHtml(head: BoxHead, title: string, columns: readonly string[], mail: boolean): string {
  const widths = widthsOf(head, columns.length), sum = widths.reduce((a, b) => a + b, 0), data = `data-box="columns" data-more="${esc(head.more ?? "")}"`, top = title && `<p><strong>${title}</strong></p>`;
  if (mail) return `${top}<table role="presentation" ${data} style="width:100%;border-collapse:collapse;margin:0 0 1em"><tbody><tr>${columns.map((c, i) => `<td width="${Math.round(((widths[i] ?? 1) / sum) * 100)}%" style="vertical-align:top;padding:0 ${i < columns.length - 1 ? "1.2em" : "0"} 0 0;border:0">${c}</td>`).join("")}</tr></tbody></table>`; // style-ok: a mail or a document outside Mini, which has none of its tokens
  return `${top}<div class="cols n${columns.length}" ${data}>${columns.map((c, i) => `<div class="col w${widths[i] ?? 1}">\n${c}\n</div>`).join("")}</div>`;
}

/** The look of columns in `html`; nothing for a page that has none. */
export function columnsCss(html: string, on: "page" | "paper"): string {
  if (!html.includes('class="cols ')) return "";
  const wide = [2, 3, 4, 5, 6].filter((w) => html.includes(`class="col w${w}"`)).map((w) => `.col.w${w}{flex-grow:${w}}`).join("");
  return `.cols{display:flex;gap:1.8em;margin:0 0 1em}.col{flex:1 1 0;min-width:0;overflow-wrap:anywhere}.col>:first-child{margin-top:0}.col>:last-child{margin-bottom:0}${wide}${on === "page" ? "@media(max-width:560px){.cols{flex-direction:column;gap:1em}}@media(max-width:760px){.cols.n3,.cols.n4{flex-direction:column;gap:1em}}" : ""}`; // style-ok: the page that is kept or printed, outside Mini
}
