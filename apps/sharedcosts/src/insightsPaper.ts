// The insights on paper: what was spent, by kind, over time and by person, and who pays whom, black on white. Printed the way Invoices
// prints: everything else in this frame is out of the way, and the paper stands alone in a shadow root. Where the window cannot print,
// the same paper is saved as a web page.
import { sharedLine } from "./budgetWords";
import { dayName } from "./days";
import { ME } from "./group";
import type { InsightsOut } from "./insightsOut";
import { beforeWords, madeWords, type Money, percentWords, spentWords, usualWords } from "./insightsWords";
import { type Desk, type GroupFull, minorOf } from "./shared";
import { capital, countWord, payWords, stateWords } from "./words";

const esc = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const row = (...cells: string[]): string => `<tr>${cells.map((c, i) => `<td${i ? ' class="n"' : ""}>${esc(c)}</td>`).join("")}</tr>`;
const table = (title: string, head: string[], rows: string[]): string => (rows.length ? `<section><h2>${esc(title)}</h2><table><thead><tr>${head.map((h, i) => `<th scope="col"${i ? ' class="n"' : ""}>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></section>` : "");

/** `myName`: what the person goes by for others, who read the paper too. In a shared group they have a name there already. */
export function paperHtml(g: GroupFull, o: InsightsOut, myName: string | null, desk: Pick<Desk, "say" | "today">): string {
  const money: Money = { currency: g.currency, say: desk.say, minor: (n) => minorOf(n, g.currency) }, say = (n: number): string => desk.say(money.minor(n), g.currency);
  const name = (p: { name: string; me?: boolean }): string => (p.me && p.name === ME ? myName || ME : p.name), called = (n: string): string => name(g.people.find((p) => p.name === n) ?? { name: n });
  const facts = [capital(spentWords(o, money)), usualWords(o, money), beforeWords(o, money), o.budget ? capital(sharedLine(o.budget, g.currency, desk.say, desk.today, o.label === "In all")) : ""].filter(Boolean);
  return `<article><header><h1>${esc(g.name)}</h1><p>${esc(o.label)}</p></header>${facts.map((f) => `<p>${esc(f)}</p>`).join("")}${
    table("Who paid, and whose share", ["Person", "Paid", "Share"], o.people.filter((p) => p.costs).map((p) => row(name(p), say(p.paid), say(p.part))))}${
    table("By kind", ["Kind", "Costs", "Of all", "Spent"], o.kinds.map((k) => row(k.name, String(k.costs), percentWords(k.percent), say(k.total))))}${
    o.over.length > 1 ? table(o.by === "month" ? "By month" : o.by === "week" ? "By week" : "By day", ["When", "Costs", "Spent"], o.over.map((b) => row(b.open ? `${b.label}, so far` : b.label, String(b.costs), say(b.total)))) : ""}${
    table(`Balances on ${dayName(desk.today, "")}`, ["Person", "Made of", "Balance"], o.balances.map((b) => row(name(b), madeWords(b, money), capital(stateWords(money.minor(b.balance), false, g.currency, desk.say)))))}${
    `<section><h2>To settle now</h2>${g.payments.length ? g.payments.map((p) => `<p>${esc(`${payWords({ name: called(p.from) }, { name: called(p.to) })} ${say(p.amount)}`)}</p>`).join("") : "<p>Everyone is even.</p>"}</section>`}${
    o.payments.costs ? `<p class="small">${esc(`${countWord(o.payments.costs, "payment")} between them, ${say(o.payments.total)} in all, not counted as spent.`)}</p>` : ""}</article>`;
}

/** Around the words, in millimetres. Not every print engine follows `@page`, so part of it is on the paper itself. */
const EDGE = 8;
const PAPER_CSS = [
  ":host,.paper{all:initial;display:block;color:#111;background:#fff;color-scheme:light;font:10.5pt/1.45 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}", // style-ok: ink on paper
  `*{box-sizing:border-box}article{display:block;max-width:170mm;margin:0 auto;padding-top:${EDGE}mm;overflow-wrap:anywhere}p,h1,h2{margin:0}`,
  "header{margin-bottom:4mm}h1{font-size:18pt;line-height:1.2;font-weight:650}h2{font-size:11pt;font-weight:650;margin-bottom:1mm;break-after:avoid}section{margin-top:7mm}", // style-ok: ink on paper
  "table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{padding:1.4mm 0;text-align:left;vertical-align:top;font-weight:400;border-bottom:.5pt solid #d4d4d4}th{font-size:8.5pt;color:#5b5b5b}thead{display:table-header-group}tr{break-inside:avoid}.n{text-align:right;padding-left:5mm}.small{margin-top:5mm;font-size:9pt;color:#5b5b5b}", // style-ok: ink on paper
].join("");
const PAGE_CSS = [
  "@media screen{.insights-print{display:none}}",
  `@page{margin:${EDGE}mm}`,
  "@media print{html,body{background:#fff!important;color:#111!important;color-scheme:light!important;display:block!important;position:static!important;width:auto!important;height:auto!important;min-height:0!important;margin:0!important;padding:0!important;overflow:visible!important}", // style-ok: ink on paper
  "body>:not(.insights-print){display:none!important}}",
].join("");

/** The same paper as a web page of its own. */
export const paperPage = (name: string, html: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(name)}</title><style>${PAPER_CSS}@page{margin:${EDGE}mm}body{margin:0}</style></head><body><div class="paper">${html}</div></body></html>`;

/** Some engines open the window a moment after the call; one that says nothing in this time has not opened it. */
const WAIT_MS = 1500;
/** On Linux the page hears of a print only once Print is pressed. Back here for this long without one, the window was cancelled. */
const CANCELLED_MS = 5000;
let clean: (() => void) | null = null;
/** Takes away what a print left in the page. Safe at any time. */
export const clearPrint = (): void => clean?.();

/** `name` is what the print window offers for a PDF. `unavailable`: no print window opened. The same steps as in Invoices (print.ts there). */
export async function printPaper(name: string, html: string): Promise<"printed" | "unavailable"> {
  clearPrint();
  const page = document.createElement("div"), sheet = document.createElement("style"), was = document.title;
  page.className = "insights-print";
  page.setAttribute("aria-hidden", "true");
  page.attachShadow({ mode: "open" }).innerHTML = `<style>${PAPER_CSS}</style>${html}`;
  sheet.textContent = PAGE_CSS;
  let begun = false, printing = false, wake = (): void => {};
  const before = (): void => { begun = printing = true; wake(); };
  // The print window is over this one now, though nothing has said so yet: the paper has to wait for it.
  const away = (): void => { begun = true; wake(); };
  const here = (): void => { if (begun) setTimeout(() => { if (!printing) done(); }, CANCELLED_MS); };
  const done = (): void => {
    if (clean !== done) return;
    clean = null;
    window.removeEventListener("beforeprint", before);
    window.removeEventListener("afterprint", done);
    window.removeEventListener("blur", away);
    window.removeEventListener("focus", here);
    page.remove();
    sheet.remove();
    document.title = was;
    wake();
  };
  clean = done;
  window.addEventListener("beforeprint", before);
  window.addEventListener("afterprint", done);
  document.head.append(sheet);
  document.body.append(page);
  document.title = name;
  if (navigator.userAgent.includes("X11")) { window.addEventListener("blur", away); window.addEventListener("focus", here); }
  try { window.print(); } catch { /* said below: nothing began */ }
  if (!begun && clean === done) await new Promise<void>((ok) => { wake = ok; setTimeout(ok, WAIT_MS); });
  if (begun) return "printed";
  done();
  return "unavailable";
}
