// An invoice as pages of paper: the web page that is shown in the app and that the print window prints or saves as a PDF. It is
// black on white in every theme, so none of Mini's own tokens belong here. Pure: putting it on the screen is PaperView.tsx and
// opening the print window is print.ts.
import { longDay } from "./days";
import { leftOf } from "./invoice";
import { rateWords } from "./money";
import { afterRows, endRow, insideRows, type Sheet, sumRows, taxesWords, type Writer } from "./words";

export const esc = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Text with its line breaks. */
export const lines = (text: string): string => esc(text).replace(/\n/g, "<br>");
export const LOGO = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+=*$/;

/** What stands across the top of one that no longer counts. */
const STAMP: Partial<Record<Sheet["state"], string>> = { cancelled: "Cancelled", replaced: "Replaced" };

/** For the column with the tax of each line. It comes along with a paper that has one, and no other paper changes. */
const TAX_CSS = ".lines .t{width:20mm}.lines .t.wide{width:34mm}.lines tbody .t{color:#444}.lines .tn{display:none}@container (max-width:560px){.lines tbody .t{grid-column:1/-1;text-align:left;font-size:9.5pt;order:1}.lines .tn{display:inline}}"; // style-ok: ink on paper

/**
 * `pages`: how many lines stand on each page of paper, when they need more than one (`breakRows`). Each page then has its own
 * table head and says which page it is, because not every print engine repeats a table's head or writes page numbers.
 */
export function paperHtml(s: Sheet, w: Writer, logo: string | null, pages: readonly number[] = [s.lines.length]): string {
  const money = (n: number): string => esc(w.full(n, s.currency)), bare = (n: number): string => esc(w.bare(n, s.currency));
  const taxId = (number: string): string => (number ? `<p>${esc(s.from.taxLabel)}: ${esc(number)}</p>` : "");
  const fact = (name: string, value: string): string => `<div><dt>${name}</dt><dd>${esc(value)}</dd></div>`;
  const sum = (label: string, value: string, kind = ""): string => `<tr${kind && ` class="${kind}"`}><th scope="row">${label}</th><td>${value}</td></tr>`;
  // A column of ones says nothing: with no quantities the paper shows only what and how much.
  const counted = s.lines.some((l) => l.quantity !== 1000), left = leftOf(s), stamp = STAMP[s.state], many = pages.length > 1;
  // With one tax that has several rates its name stands above the column, else on each line.
  const rates = s.lines.flatMap((l) => l.taxes ?? []), [one] = rates, taxed = s.lines.some((l) => l.taxes), alike = !!one && s.lines.every((l) => l.taxes?.length === 1 && l.taxes[0]?.name === one.name), t = `n t${alike ? "" : " wide"}`;
  const row = (l: Sheet["lines"][number]): string => `<tr><td>${lines(l.what)}</td>${counted ? `<td class="n q">${esc(w.number(l.quantity / 1000))}</td><td class="n p">${bare(l.price)}</td>` : ""}${l.taxes ? `<td class="${t}">${alike ? `<span class="tn">${esc(one.name)} </span>${rateWords(l.taxes[0]?.rate ?? 0)}` : lines(taxesWords(l.taxes).replaceAll(", ", "\n"))}</td>` : ""}<td class="n a">${bare(l.amount)}</td></tr>`;
  const table = (some: Sheet["lines"]): string => `<table class="lines"${counted ? "" : ' data-plain=""'}><thead><tr><th scope="col">Description</th>${counted ? '<th scope="col" class="n q">Quantity</th><th scope="col" class="n p">Price</th>' : ""}${taxed ? `<th scope="col" class="${t}">${alike ? esc(one.name) : "Tax"}</th>` : ""}<th scope="col" class="n a">Amount (${esc(s.currency)})</th></tr></thead><tbody>
${some.map(row).join("\n")}
</tbody></table>`;
  const top = `${stamp ? `<p class="stamp">${stamp}</p>` : ""}
<header><div class="from">${logo && LOGO.test(logo) ? `<img src="${logo}" alt="">` : ""}${s.from.name ? `<p class="name">${esc(s.from.name)}</p>` : ""}${s.from.address ? `<p>${lines(s.from.address)}</p>` : ""}${taxId(s.from.taxNumber)}</div>
<div class="what"><h1>${esc(s.title)}</h1><dl>${fact("Number", s.number)}${fact("Date", longDay(s.date))}${s.credit ? fact("For invoice", s.credit.invoice) : fact(s.quote ? "Holds until" : "Due", longDay(s.due))}${s.corrects ? fact("Replaces", s.corrects) : ""}${many ? fact("Page", `1 of ${pages.length}`) : ""}</dl></div></header>
<section class="to"><h2>For</h2>${s.client.name ? `<p class="name">${esc(s.client.name)}</p>` : ""}${s.client.address ? `<p>${lines(s.client.address)}</p>` : ""}${taxId(s.client.taxNumber)}</section>${s.quote?.opening ? `<section class="opening"><p>${lines(s.quote.opening)}</p></section>` : ""}`;
  const after = afterRows(s);
  // How to pay and the note stand beside the sums, so an ordinary invoice stays on one page.
  const aside = `${s.from.howToPay && left > 0 && !stamp && !s.credit && (!s.quote || s.quote.pay) ? `<section class="pay"><h2>How to pay</h2><p>${lines(s.from.howToPay)}</p></section>` : ""}${s.credit?.reason ? `<section><h2>Reason</h2><p>${lines(s.credit.reason)}</p></section>` : ""}${s.quote?.terms ? `<section><h2>Terms</h2><p>${lines(s.quote.terms)}</p></section>` : ""}${s.note ? `<section><h2>Note</h2><p>${lines(s.note)}</p></section>` : ""}`;
  const end = `<div class="end"><table class="sums"><tbody>${sumRows(s, w).map((r) => sum(esc(r.label), money(r.amount))).join("")}${sum(`Total${after.length ? "" : ` (${esc(s.currency)})`}`, money(s.total), "total")}${insideRows(s, w).map((r) => sum(esc(r.label), money(r.amount), "quiet")).join("")}
${after.map((r) => sum(esc(r.label), money(r.amount))).join("")}${after.length ? sum(`${endRow(s).label} (${esc(s.currency)})`, money(endRow(s).amount), "total") : ""}</tbody></table><div class="aside">${aside}</div></div>`;
  return (taxed ? `<style>${TAX_CSS}</style>\n` : "") + pages.map((n, i) => {
    const from = pages.slice(0, i).reduce((all, x) => all + x, 0), some = s.lines.slice(from, from + n);
    return `<article>${i ? `<p class="again"><span>${esc(s.title)} ${esc(s.number)}</span><span>Page ${i + 1} of ${pages.length}</span></p>` : top}
${some.length ? table(some) : ""}
${i === pages.length - 1 ? end : ""}</article>`;
  }).join("\n");
}

/** Heights on the paper, in any one unit: a page, what stands before the first line, a table's head, each line, and all that follows the last one. */
export interface Heights { page: number; top: number; head: number; again: number; rows: readonly number[]; end: number }

/** How many lines go on each page: no line is cut, and the total never stands on a page without one. */
export function breakRows({ page, top, head, again, rows, end }: Heights): number[] {
  const pages = [0];
  let room = page - top - head;
  for (const h of rows) {
    const last = pages.length - 1;
    // A line higher than a page goes on one all the same.
    if (h > room && (pages[last] || pages.length === 1)) { pages.push(0); room = page - again - head; }
    pages[pages.length - 1] = (pages[pages.length - 1] ?? 0) + 1;
    room -= h;
  }
  const last = pages[pages.length - 1] ?? 0;
  if (end > room && last > 1) { pages[pages.length - 1] = last - 1; pages.push(1); }
  return pages;
}

/** A name for the PDF: "2026-004 Lindgren Studio". Characters that a file name cannot have are left out. */
export const paperName = (s: Pick<Sheet, "number" | "client">): string => `${s.number} ${s.client.name}`.replace(/[\\/:*?"<>|]+/g, "-").trim();

/** Millimetres of a page that the words may take: what both A4 and Letter have left, so the person can print on either. WebKitGTK prints a millimetre about 8 % larger, which is counted in. */
export const PAGE_WIDE = 170, PAGE_HIGH = 232;
/** Around the words. The print engines that Mini runs in do not all follow `@page`, so part of the margin is on the page itself. */
const EDGE = 8;

/** The same paper as a web page of its own, for a window that cannot print: any browser prints it. */
export const paperPage = (name: string, html: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(name)}</title><style>${PAPER_CSS}${SHEET_CSS}@page{margin:${EDGE}mm}body{margin:0}</style></head><body><div class="paper">${html}</div></body></html>`;

/** Around it in the app's own frame, while it prints. The size is left to the print window. */
export const PAGE_CSS = [
  "@media screen{.invoice-print{display:none}}",
  `@page{margin:${EDGE}mm}`,
  "@media print{html,body{background:#fff!important;color:#111!important;color-scheme:light!important;display:block!important;position:static!important;width:auto!important;height:auto!important;min-height:0!important;margin:0!important;padding:0!important;overflow:visible!important}", // style-ok: ink on paper
  "body>:not(.invoice-print){display:none!important}}",
].join("");

/** One page of paper for each part of the invoice. */
export const SHEET_CSS = `article{width:${PAGE_WIDE}mm;margin:0 auto;padding-top:${EDGE}mm}article+article{break-before:page;page-break-before:always}`;

/** In the app the sheet gets as wide as its place: narrower, the two columns of the head stand under each other and a line puts its numbers below its words. */
export const SCREEN_CSS = [
  ":host{container-type:inline-size}article{padding:clamp(18px,6cqi,60px)}img{max-width:min(52mm,100%)}", // style-ok: ink on paper
  "@container (max-width:560px){header{flex-direction:column-reverse;gap:22px}.what{max-width:none}h1{text-align:left;margin-bottom:8px}dl{justify-content:start}dd{text-align:left}.to,.lines{margin-top:24px}.end{flex-direction:column;gap:22px;align-items:stretch}.sums{min-width:0;width:100%}.aside{max-width:none}", // style-ok: ink on paper
  ".lines thead{display:none}.lines tbody{border-top:1pt solid #111;display:block}.lines,.lines tr{display:block}.lines tr{display:grid;grid-template-columns:auto auto 1fr;padding:8px 0;border-bottom:.5pt solid #d4d4d4}.lines tbody td{border:0;padding:0;width:auto}.lines tbody .n{width:auto}.lines td:first-child{grid-column:1/-1}.lines .p::before{content:'\\00a0×\\00a0'}.lines[data-plain] tr{grid-template-columns:1fr auto;column-gap:16px}.lines[data-plain] td:first-child{grid-column:auto}}", // style-ok: ink on paper
  // A statement: the day, what it is, and under them the amount and the balance after it, one below the other where they are too long.
  "@container (max-width:560px){.lines[data-statement] tr{display:flex;flex-wrap:wrap;justify-content:flex-end;column-gap:14px}.lines[data-statement] tbody td{width:auto;padding-right:0}.lines[data-statement] td:first-child,.lines[data-statement] .w{flex:1 0 100%}.lines[data-statement] .d{font-size:9.5pt}.lines[data-statement] .b::before{content:'Balance\\00a0'}}", // style-ok: ink on paper
].join("");

/** The invoice on it. */
export const PAPER_CSS = [
  ":host,.paper{all:initial;display:block;color:#111;background:#fff;color-scheme:light;font:10.5pt/1.45 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;print-color-adjust:exact;-webkit-print-color-adjust:exact}", // style-ok: ink on paper
  "*{box-sizing:border-box}p,h1,h2,dl,dd{margin:0}article{overflow-wrap:anywhere;display:block}img{display:block;max-width:52mm;max-height:22mm;margin:0 0 5mm}",
  "header{display:flex;justify-content:space-between;gap:12mm}.from{flex:1;min-width:0}.name{font-weight:650}.from .name{font-size:12pt}", // style-ok: ink on paper
  ".what{flex:none;max-width:60%}h1{font-size:21pt;line-height:1.15;font-weight:650;letter-spacing:-.01em;margin-bottom:3mm;text-align:right}", // style-ok: ink on paper
  "dl{display:grid;grid-template-columns:auto auto;justify-content:end;gap:.6mm 5mm}dl>div{display:contents}dt{color:#5b5b5b}dd{text-align:right;font-variant-numeric:tabular-nums}", // style-ok: ink on paper
  "h2{font-size:8.5pt;font-weight:600;color:#5b5b5b;margin-bottom:.8mm;break-after:avoid}section{break-inside:avoid;margin-top:8mm}.to{margin-top:8mm;max-width:90mm}", // style-ok: ink on paper
  "table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{padding:0;text-align:left;vertical-align:top;font-weight:400}.n{text-align:right;white-space:nowrap}",
  ".lines{margin-top:8mm}.lines thead{display:table-header-group}.lines tr{break-inside:avoid;page-break-inside:avoid}",
  ".lines thead th{font-size:8.5pt;font-weight:600;color:#5b5b5b;padding:0 0 1.6mm 5mm;border-bottom:1pt solid #111}.lines tbody td{padding:2mm 0 2mm 5mm;border-bottom:.5pt solid #d4d4d4}.lines tr>:first-child{padding-left:0}.lines .q,.lines .p{color:#444}.lines .q{width:22mm}.lines .p{width:28mm}.lines .a{width:36mm}", // style-ok: ink on paper
  ".end{display:flex;flex-direction:row-reverse;justify-content:space-between;align-items:flex-start;gap:10mm;break-inside:avoid;page-break-inside:avoid;margin-top:3mm}.aside{flex:1;min-width:0;max-width:90mm;padding-top:1mm}.aside section{margin:0 0 5mm}.sums{flex:none;width:auto;min-width:74mm}.sums th,.sums td{padding:1mm 0}.sums td{text-align:right;padding-left:10mm;white-space:nowrap}",
  ".sums .total>*{font-size:12.5pt;font-weight:650;padding:2mm 0;border-top:1pt solid #111}.sums .total td{padding-left:10mm}.sums tr:first-child.total>*{border-top:0}.sums .quiet>*{color:#5b5b5b;font-size:9.5pt;padding-block:.4mm}", // style-ok: ink on paper
  ".lines .d{width:38mm;padding-right:4mm}.lines tbody .d{color:#444}.lines .b{width:34mm}", // style-ok: ink on paper
  ".again{display:flex;justify-content:space-between;gap:8mm;color:#5b5b5b}.again+.lines{margin-top:5mm}.stamp{font-size:12.5pt;font-weight:650;border:1pt solid #111;padding:1.2mm 3mm;width:fit-content;margin-bottom:6mm}", // style-ok: ink on paper
].join("");
