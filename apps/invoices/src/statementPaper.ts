// A client's statement as pages of paper, on the same sheet as an invoice (paper.ts): the same head, one table that `breakRows` can cut
// between two rows, and the sums at the end. Pure.
import { longDay } from "./days";
import { esc, lines, LOGO } from "./paper";
import { entryText, nothingText, type StatementSheet } from "./statement";
import type { Writer } from "./words";

/** `pages`: how many rows of the table stand on each page. The balance before is the first of them. */
export function statementHtml(s: StatementSheet, w: Writer, logo: string | null, pages: readonly number[] = [s.rows.length + 1]): string {
  const money = (n: number): string => esc(w.full(n, s.currency)), bare = (n: number): string => esc(w.bare(n, s.currency)), many = pages.length > 1;
  const taxId = (number: string): string => (number ? `<p>${esc(s.me.taxLabel)}: ${esc(number)}</p>` : "");
  const fact = (name: string, value: string): string => `<div><dt>${name}</dt><dd>${esc(value)}</dd></div>`;
  const sum = (label: string, value: string, kind = ""): string => `<tr${kind && ` class="${kind}"`}><th scope="row">${label}</th><td>${value}</td></tr>`;
  const row = (day: string, what: string, amount: string, balance: string): string => `<tr><td class="d">${day}</td><td class="w">${what}</td><td class="n a">${amount}</td><td class="n b">${balance}</td></tr>`;
  const all = [row("", `Balance before ${esc(longDay(s.from))}`, "", bare(s.before)), ...s.rows.map((e) => row(esc(longDay(e.date)), esc(entryText(e)), bare(e.amount), bare(e.balance)))];
  const top = `<header><div class="from">${logo && LOGO.test(logo) ? `<img src="${logo}" alt="">` : ""}${s.me.name ? `<p class="name">${esc(s.me.name)}</p>` : ""}${s.me.address ? `<p>${lines(s.me.address)}</p>` : ""}${taxId(s.me.taxNumber)}</div>
<div class="what"><h1>Statement</h1><dl>${fact("From", longDay(s.from))}${fact("To", longDay(s.to))}${many ? fact("Page", `1 of ${pages.length}`) : ""}</dl></div></header>
<section class="to"><h2>For</h2><p class="name">${esc(s.client.name)}</p>${s.client.address ? `<p>${lines(s.client.address)}</p>` : ""}${taxId(s.client.taxNumber)}</section>`;
  const table = (some: readonly string[]): string => `<table class="lines" data-statement=""><thead><tr><th scope="col" class="d">Date</th><th scope="col">What</th><th scope="col" class="n a">Amount (${esc(s.currency)})</th><th scope="col" class="n b">Balance</th></tr></thead><tbody>
${some.join("\n")}
</tbody></table>`;
  const nothing = nothingText(s), aside = `${nothing ? `<section><p>${nothing}</p></section>` : ""}${s.me.howToPay && s.balance > 0 ? `<section class="pay"><h2>How to pay</h2><p>${lines(s.me.howToPay)}</p></section>` : ""}`;
  const end = `<div class="end"><table class="sums"><tbody>${sum("Invoiced", money(s.invoiced))}${s.credited ? sum("Credited", money(-s.credited)) : ""}${sum("Paid", money(-s.paid || 0))}${s.refunded ? sum("Given back", money(s.refunded)) : ""}${sum(`Balance on ${esc(longDay(s.to))}`, money(s.balance), "total")}${s.overdue ? sum("Overdue", money(s.overdue), "quiet") : ""}</tbody></table><div class="aside">${aside}</div></div>`;
  return pages.map((n, i) => {
    const from = pages.slice(0, i).reduce((k, x) => k + x, 0), some = all.slice(from, from + n);
    return `<article>${i ? `<p class="again"><span>Statement ${esc(s.client.name)}</span><span>Page ${i + 1} of ${pages.length}</span></p>` : top}
${some.length ? table(some) : ""}
${i === pages.length - 1 ? end : ""}</article>`;
  }).join("\n");
}
