// Make a table from these files (Labs): the facts of one invoice, receipt or letter, found by rules on its words and where they stand.
// Each keeps the place it was read from, and says so when it is not certain. What is not found is left out: nothing here is made up. Pure.
import { amountsIn, cents, plainAmount, styleOf, type Amount, type Style } from "./amounts";
import { knownLabel } from "./columns";
import { daysIn, type FoundDay } from "./days";
import { INVOICE_WORDS, ITEM_HEAD, LETTER_WORDS } from "./labels";
import { labelIn, lineOf, look, placeAt, under, valueFor, type Seen, type Spot, type Taken } from "./near";
import type { Paper, Place } from "./paper";
import { partiesOf, referenceOf, type Party } from "./parties";

export const FIELDS = ["day", "from", "to", "number", "reference", "net", "tax", "total", "currency", "due"] as const;
export type Field = (typeof FIELDS)[number];

/** One value that could be it. Amounts are "1234.50" and days "2026-03-14", whatever the file writes. */
export interface Option { v: string; at: Place; line: string; /** The other day 03/04/2026 can be. */ swap?: string; /** How well it fits, for who a paper is from. */ s?: number }
export type Why = "two" | "weak" | "order" | "sum" | "none" | "style";
export interface Fact extends Option { sure: boolean; why?: Why; /** Others it could be, the likeliest first. */ alts?: Option[] }
export type Facts = Partial<Record<Field, Fact>>;
export interface Reading {
  facts: Facts;
  kind: "invoice" | "letter" | "other";
  /** How the file itself writes its dates, where that can be told. */
  order?: "day" | "month";
  /** Net and tax ought to make the total: nothing else is added or taken off, and the tax is not already in it. */
  adds?: true;
  /** What the file itself calls its facts, with each one's value: columns a person may want. */
  pairs: { name: string; fact: Option }[];
  /** It gives an e-mail address: a curriculum, a contact. */
  mail?: true;
  /** The same for two files with the same words. */
  print: string;
}

const MOST_ALTS = 3;
const option = (paper: Paper, spot: Spot, v: string, more: Partial<Option> = {}): Option => ({ v, at: placeAt(paper, spot), line: lineOf(spot), ...more });
/** The others, each value once. */
const others = (list: readonly Option[], v: string): Pick<Fact, "alts"> => {
  const alts = list.filter((o, i) => o.v !== v && list.findIndex((p) => p.v === o.v) === i).slice(0, MOST_ALTS);
  return alts.length ? { alts } : {};
};

// ---------------------------------------------------------------- money

const MONEY = ["total", "due", "sum", "net", "tax", "other"] as const;
interface Sum { name: (typeof MONEY)[number]; amount: Amount; spot: Spot; inside: boolean; all: boolean; order: number }

/** A row of headings over a list of things sold: words only, one of them "Qty", "Price" or the like. */
const isHead = (line: Seen) => line.cells.length > 1 && !/\d/.test(line.text) && line.folded.some((f) => f.length < 26 && ITEM_HEAD.test(f));

function sumsOf(lines: readonly Seen[], style: Style | undefined): Sum[] {
  const out: Sum[] = [];
  const read = (text: string): { value: Amount; from: number; to: number } | undefined => {
    const all = amountsIn(text, style), best = all.filter((a) => a.money).at(-1) ?? all.at(-1);
    return best && { value: best, from: best.from, to: best.to };
  };
  for (const [i, line] of lines.entries()) {
    if (isHead(line)) continue;
    for (const [k, folded] of line.folded.entries()) {
      for (let after = 0, n = 0; n < 4; n++) {
        const hit = labelIn(folded, MONEY, after);
        if (!hit) break;
        // "Total excl. VAT" is one label, however many words of it are labels by themselves.
        for (let more = labelIn(folded, MONEY, hit.to); more && !/\d/.test(folded.slice(hit.to, more.from)) && more.from - hit.to < 12; more = labelIn(folded, MONEY, hit.to)) hit.to = more.to;
        const next = labelIn(folded, MONEY, hit.to), text = line.cells[k]?.text ?? "", own = text.slice(hit.to, next?.from ?? text.length), here = read(own), before = folded.slice(0, hit.from);
        after = hit.to;
        // "VAT no. GB 318 4427 09" is a number, not an amount.
        if (hit.name === "tax" && /^\W*(?:reg|no\b|nr|id|number|nummer|intra|(?:[a-z]{2} ?)?\d[\d ]{6})/.test(folded.slice(hit.to))) continue;
        // Far into a sentence it says little.
        if (hit.from > 22 && !here) continue;
        let taken: Taken<Amount> | undefined;
        const beside = line.cells[k + 1] && !next ? rightmost(line, k, read) : undefined;
        // "Btw 9% over € 240,00 … € 21,60": what stands after it is what it is worked out from.
        if (here && !(beside && /\b(?:over|on|sur|von|auf|su|de|van|of)\b[^a-z]*$/.test(folded.slice(hit.to, hit.to + here.from)) && beside.value.money))
          { const cell = line.cells[k]; if (cell) taken = { value: here.value, way: "same", spot: { line, at: k, cell, from: hit.to + here.from, to: hit.to + here.to } }; }
        else taken = beside ?? (next ? undefined : valueFor(lines, i, k, hit.to, read));
        if (!taken || (!taken.value.money && (taken.way === "under" || hit.name === "tax"))) continue;
        const words = `${before} ${folded.slice(hit.from)}`;
        out.push({ name: hit.name, amount: taken.value, spot: taken.spot, order: out.length, all: /\btotal/.test(folded.slice(hit.from, hit.to)),
          inside: hit.name === "tax" && /\b(?:incl|inkl|includ|includes|included|enthalten|davon|dont|di cui|compris|inclu|inbegrepen|waarvan|of which|already)/.test(words) });
      }
    }
  }
  return out;
}
/** The amounts to the right of a label, up to the next label: the last one that is money, as in a row of net, tax and total. */
function rightmost(line: Seen, k: number, read: (text: string) => { value: Amount; from: number; to: number } | undefined): Taken<Amount> | undefined {
  let best: Taken<Amount> | undefined;
  for (let at = k + 1; at < line.cells.length; at++) {
    const cell = line.cells[at], folded = line.folded[at] ?? "";
    if (!cell || (labelIn(folded, MONEY)?.from === 0 && !/^\W*\d/.test(folded))) break;
    const got = read(cell.text);
    if (got && (!best || got.value.money || !best.value.money)) best = { value: got.value, way: "right", spot: { line, at, cell, from: got.from, to: got.to } };
  }
  return best;
}

const WORTH = { total: 5, due: 3.5, sum: 3 } as const;
function moneyFacts(paper: Paper, lines: readonly Seen[], style: Style | undefined): Pick<Reading, "facts" | "adds"> {
  const sums = sumsOf(lines, style), facts: Facts = {};
  const put = (s: Sum, n = s.amount.n) => option(paper, s.spot, plainAmount(n));
  const all = lines.flatMap((line) => line.cells.flatMap((cell, at) => amountsIn(cell.text, style).filter((a) => a.money).map((amount) => ({ amount, spot: { line, at, cell, from: amount.from, to: amount.to } }))));
  const totals = sums.filter((s): s is Sum & { name: keyof typeof WORTH } => s.name in WORTH && s.amount.n !== 0)
    .map((s) => ({ ...s, worth: WORTH[s.name] + (s.amount.money ? 1 : -1) + (s.spot.cell.h > s.spot.line.h * 1.2 ? 0.2 : 0) })).sort((a, b) => b.worth - a.worth || b.order - a.order);
  const nets = sums.filter((s) => s.name === "net"), taxes = sums.filter((s) => s.name === "tax" && Math.abs(s.amount.n) > 0);
  // Each line of tax once, though a summary may repeat them.
  const parts = taxes.filter((s, i) => !s.all && taxes.findIndex((t) => t.spot.line === s.spot.line && t.amount.n === s.amount.n) === i);
  const whole = taxes.filter((s) => s.all);
  const waysToTax: { n: number; from: Sum; many: boolean }[] = [...whole, ...parts].map((s) => ({ n: s.amount.n, from: s, many: false }));
  const first = parts[0];
  if (first && parts.length > 1) waysToTax.unshift({ n: parts.reduce((n, s) => n + s.amount.n, 0), from: first, many: true });

  // Net and tax that make the total prove all three.
  let proof: { total: (typeof totals)[number]; net: Sum; tax: (typeof waysToTax)[number] } | undefined;
  for (const total of totals) for (const net of nets) for (const tax of waysToTax)
    if (!proof && net.amount.n !== total.amount.n && Math.abs(cents(net.amount.n) + cents(tax.n) - cents(total.amount.n)) <= (tax.many ? 2 : 1)) proof = { total, net, tax };

  // "Total 339, deposit 100, to pay 239": the paper is about 339, and what is left to pay is less.
  const lead = totals[0], before = !proof && lead?.name === "due" ? totals.find((t) => t.name === "sum" && t.amount.money && t.amount.n > lead.amount.n) : undefined;
  const settled = before && lead && sums.some((s) => s.name === "other" && cents(before.amount.n) - cents(Math.abs(s.amount.n)) === cents(lead.amount.n));
  const best = proof?.total ?? before ?? lead;
  if (best) {
    const rival = settled ? undefined : before ? lead : totals.find((t) => t.amount.n !== best.amount.n && t.worth >= best.worth), sure = !best.amount.either && best.amount.money && (!!proof || !rival);
    facts.total = { ...put(best), sure, ...(sure ? {} : { why: best.amount.either ? "style" as const : rival ? "two" as const : "weak" as const }), ...others(totals.map((t) => put(t)), plainAmount(best.amount.n)) };
  } else if (all.length) {
    const large = [...all].sort((a, b) => b.amount.n - a.amount.n).slice(0, 6).map((a) => option(paper, a.spot, plainAmount(a.amount.n)));
    // Nothing here is called a total, so none is shown. The largest are offered when it is checked.
    const at = large[0];
    if (at) facts.total = { ...at, v: "", sure: false, why: "none", ...others(large, "") };
  }
  const top = best?.amount.n ?? 0;
  const tax = proof?.tax ?? (whole[0] ? waysToTax.find((w) => w.from === whole[0]) : parts.length > 1 && new Set(parts.map((p) => p.amount.n)).size > 1 ? waysToTax[0] : waysToTax.find((w) => !w.many));
  if (tax) {
    const fits = !top || Math.abs(tax.n) < Math.abs(top) * 0.4, sure = !!proof || (fits && !tax.many && new Set(waysToTax.map((w) => cents(w.n))).size === 1);
    facts.tax = { ...put(tax.from, tax.n), sure, ...(sure ? {} : { why: tax.many ? "sum" as const : "two" as const }), ...(proof ? {} : others(waysToTax.map((w) => put(w.from, w.n)), plainAmount(tax.n))) };
  }
  const net = proof?.net ?? nets.at(-1);
  if (net) {
    const sure = !!proof || (net.amount.money && new Set(nets.map((n) => n.amount.n)).size === 1);
    facts.net = { ...put(net), sure, ...(sure ? {} : { why: "two" as const, ...others(nets.map((n) => put(n)), plainAmount(net.amount.n)) }) };
  }
  // The sign beside the total, or the one the file uses throughout.
  const used = new Map<string, { n: number; spot: Spot }>();
  for (const { amount, spot } of all) if (amount.cur) { const had = used.get(amount.cur); used.set(amount.cur, { n: (had?.n ?? 0) + 1, spot: had?.spot ?? spot }); }
  const most = [...used].sort((a, b) => b[1].n - a[1].n), own = best?.amount.cur ?? most[0]?.[0], spot = best?.amount.cur ? best.spot : most[0]?.[1].spot;
  if (own && spot) {
    // "$" alone does not say whose dollars. A code elsewhere in the file does, when there is only one.
    const codes = own === "$" ? new Set(lines.flatMap((l) => l.text.match(/\b(?:USD|CAD|AUD|NZD|SGD|HKD|MXN)\b/g) ?? [])) : undefined, [code] = codes ?? [];
    facts.currency = { ...option(paper, spot, codes?.size === 1 && code ? code : own), sure: !!best?.amount.cur || used.size === 1, ...(best?.amount.cur || used.size === 1 ? {} : { why: "two" as const, ...others(most.map(([c, at]) => option(paper, at.spot, c)), own) }) };
  }
  const added = sums.some((s) => s.name === "other" && s.amount.money && s.amount.n !== 0 && s.amount.n !== top);
  return { facts, ...(best && net && tax && !added && !taxes.some((t) => t.inside) ? { adds: true as const } : {}) };
}

// ---------------------------------------------------------------- days

const DAYS = ["dueDay", "otherDay", "day"] as const;
interface Dated { day: FoundDay; spot: Spot; name: "due" | "other" | "day" | "none"; worth: number }

function dayLabel(folded: string): { name: Dated["name"]; plain: boolean } | undefined {
  let best: { from: number; to: number; name: (typeof DAYS)[number] } | undefined;
  for (let after = 0, n = 0; n < 5; n++) {
    const hit = labelIn(folded, DAYS, after);
    if (!hit) break;
    // The one nearest to the date, and of two that end together the longer.
    if (!best || hit.to > best.to) best = { from: hit.from, to: hit.to, name: hit.name };
    after = hit.to;
  }
  return best && { name: best.name === "dueDay" ? "due" : best.name === "otherDay" ? "other" : "day", plain: /^(?:date|datum|fecha|data)$/.test(folded.slice(best.from, best.to)) };
}

function datedIn(lines: readonly Seen[]): Dated[] {
  const out: Dated[] = [], tops = new Map<number, number>();
  for (const l of lines) tops.set(l.page, Math.max(tops.get(l.page) ?? 0, l.base));
  for (const [i, line] of lines.entries()) for (const [k, cell] of line.cells.entries()) {
    const days = daysIn(cell.text), folded = line.folded[k] ?? "";
    for (const [n, day] of days.entries()) {
      const before = folded.slice(days[n - 1]?.to ?? 0, day.from), alone = cell.text.length - (day.to - day.from) < 4;
      let label = dayLabel(before), worth = 0;
      // "Fattura n. 57 del 12 marzo" is dated so; a credit note's "zur Rechnung 418 vom 12.04." names the day of another paper, and its own label wins.
      if (!label && /\b(?:of|dated|vom|del|du|van|den|le|de)\s*$/.test(before) && labelIn(before, ["number", "titled"])) worth = 4.8;
      // "Hamburg, 20. Januar 2026"
      if (!label && n === 0 && days.length === 1 && /^[a-z][a-z .'-]{1,30},? (?:den |le |li |a |il )?$|^[a-z][a-z .'-]{1,30}, ?$/.test(before) && cell.text.length - day.to < 3) worth = 4.5;
      if (!label && !worth && (alone || before.trim().length < 3)) {
        const left = line.folded[k - 1];
        label = left && left.length < 40 ? dayLabel(left) : undefined;
        if (!label) for (let up = i - 1; up >= 0 && up >= i - 3; up--) {
          const above = lines[up];
          if (!above || above.page !== line.page || line.base - above.base > cell.h * 3.1) break;
          const at = above.cells.findIndex((c) => Math.min(c.end, cell.end) - Math.max(c.x, cell.x) > 0), named = at < 0 ? "" : above.folded[at] ?? "";
          if (!named) continue;
          if (named.length < 40 && !/\d{3}/.test(named)) label = dayLabel(named);
          break;
        }
      }
      const early = line.page === 0 && line.base < (tops.get(0) ?? 1) * 0.45;
      out.push({ day, spot: { line, at: k, cell, from: day.from, to: day.to }, name: label?.name ?? (worth ? "day" : "none"), worth: worth || (label ? (label.plain ? 5 : 6) : days.length > 1 ? 0.5 : early ? 2 : 1) });
    }
  }
  return out;
}

function dayFacts(paper: Paper, lines: readonly Seen[]): Pick<Reading, "facts" | "order"> {
  const all = datedIn(lines), facts: Facts = {};
  const put = ({ day, spot }: Dated) => option(paper, spot, day.iso, day.swap ? { swap: day.swap } : {});
  const own = all.filter((d) => d.name === "day" || d.name === "none").sort((a, b) => b.worth - a.worth), [best] = own;
  if (best) {
    const rival = own.find((d) => d.day.iso !== best.day.iso && (best.worth >= 4 ? d.worth >= best.worth : true)), only = new Set(own.map((d) => d.day.iso)).size === 1, sure = !rival && (best.worth >= 4 || only);
    facts.day = { ...put(best), sure, ...(sure ? {} : { why: rival ? "two" as const : "weak" as const }), ...others(own.map(put), best.day.iso) };
  }
  const dues = all.filter((d) => d.name === "due"), due = dues[0];
  if (due) { const sure = !dues.some((d) => d.day.iso !== due.day.iso); facts.due = { ...put(due), sure, ...(sure ? {} : { why: "two" as const, ...others(dues.map(put), due.day.iso) }) }; }
  const orders = new Set(all.flatMap((d) => d.day.order ?? [])), [order] = orders;
  return { facts, ...(orders.size === 1 && order ? { order } : {}) };
}

// ---------------------------------------------------------------- its number

const CODE = /^[\s:.#№-]*((?:[A-Z]{1,5} (?=[\dA-Z]*\d))?[\p{L}\p{N}][\p{L}\p{N}./_-]*)/u;
function codeIn(text: string, whole: boolean): { value: string; from: number; to: number } | undefined {
  const m = CODE.exec(text), code = m?.[1]?.replace(/[./_-]+$/, "");
  if (!m || !code || !/\d/.test(code) || code.length < 2 || code.length > 26) return undefined;
  const from = m[0].length - (m[1]?.length ?? 0), rest = text.slice(from + code.length);
  // A cell of its own holds the number and little else.
  if (whole && rest.trim().length > 12) return undefined;
  const [day] = daysIn(text.slice(from)), [money] = amountsIn(text.slice(from));
  if ((day && day.from === 0) || (money && money.from === 0 && money.money) || /^\s?%/.test(rest)) return undefined;
  return { value: code, from, to: from + code.length };
}

const NUMBERS = ["number", "titled", "order", "otherNumber"] as const;
function numberFact(paper: Paper, lines: readonly Seen[]): Fact | undefined {
  const found: { o: Option; worth: number }[] = [];
  for (const [i, line] of lines.entries()) for (const [k, folded] of line.folded.entries()) {
    for (let hit = labelIn(folded, NUMBERS), n = 0; hit && n < 4; hit = labelIn(folded, NUMBERS, hit.to), n++) {
      // "Order no" is an order's number, and not the invoice's.
      const name = hit.name === "otherNumber" && labelIn(folded, ["order"])?.from === hit.from ? "order" : hit.name;
      if (name === "otherNumber" || (name === "titled" && hit.from > 24)) continue;
      const short = (text: string, way: Taken<string>["way"]) => { const got = codeIn(text, way !== "same"); return got && (name === "number" || got.value.length > 3 || /\p{L}|\p{P}/u.test(got.value)) ? got : undefined; };
      const got = name === "titled" ? titled(line, k, hit.to, short) : valueFor(lines, i, k, hit.to, short);
      if (got && (name !== "order" || hit.from < 24 || got.way === "same")) found.push({ o: option(paper, got.spot, got.value), worth: name === "number" ? (/receipt|beleg|document/.test(folded.slice(hit.from, hit.to)) ? 5.8 : 6) : name === "titled" ? (got.way === "same" ? 5 : 3.5) : 2 });
    }
    // "N° FA-2026-0031" under the word "Facture".
    const lone = /^n(?:[or]|um)?[.: ]+(?=[a-z\d])|^no?\.?(?=\d)|^# ?(?=\d)/.exec(folded), cell = line.cells[k], code = lone && cell && i < 40 ? codeIn(cell.text.slice(lone[0].length), true) : undefined;
    if (lone && cell && code && (code.value.length > 3 || folded.startsWith("#"))) found.push({ o: option(paper, { line, at: k, cell, from: lone[0].length + code.from, to: lone[0].length + code.to }, code.value), worth: 4 });
  }
  found.sort((a, b) => b.worth - a.worth);
  const [best] = found;
  if (!best) return undefined;
  const rival = found.find((f) => f.o.v !== best.o.v && f.worth >= best.worth), sure = !rival && best.worth >= 3.5;
  return { ...best.o, sure, ...(sure ? {} : { why: rival ? "two" as const : "weak" as const }), ...others(found.map((f) => f.o), best.o.v) };
}
/** "Invoice INV-2041": the number follows the word at once, in its own cell or the next. */
function titled(line: Seen, k: number, to: number, read: (text: string, way: "same" | "right") => { value: string; from: number; to: number } | undefined): Taken<string> | undefined {
  const cell = line.cells[k], next = line.cells[k + 1];
  if (!cell) return undefined;
  const same = read(cell.text.slice(to), "same");
  if (same) return { value: same.value, way: "same", spot: { line, at: k, cell, from: to + same.from, to: to + same.to } };
  const right = next && !cell.text.slice(to).trim() ? read(next.text, "right") : undefined;
  return next && right && /[\p{L}/-]/u.test(right.value) ? { value: right.value, way: "right", spot: { line, at: k + 1, cell: next, from: right.from, to: right.to } } : undefined;
}

// ---------------------------------------------------------------- the file

/** Labels the file writes itself, each with what stands beside or under it. */
function pairsOf(paper: Paper, lines: readonly Seen[]): Reading["pairs"] {
  const out: Reading["pairs"] = [], had = new Set<string>();
  for (const [i, line] of lines.entries()) for (const [k, cell] of line.cells.entries()) {
    if (out.length >= 40) return out;
    const m = /^(\p{L}[\p{L}\p{N} .'’()/&-]{1,38}?)\s?[:：](?!\/\/)/u.exec(cell.text), next = line.cells[k + 1], u = under(lines, i, cell), folded = line.folded[k] ?? "";
    const end = m ? 0 : knownLabel(folded), said = end > 0 && (end === folded.length ? !!next && next.x - cell.end < cell.h * 14 : /^ (?:[a-z]{1,4}[-/ ]?)?\d/.test(folded.slice(end)));
    const name = m?.[1] ?? (said ? cell.text.slice(0, end) : undefined) ?? (next && /^\p{L}[^\d:]{1,30}$/u.test(cell.text) && cell.text.split(" ").length < 5 && /\d/.test(next.text) && line.cells.length < 5 ? cell.text : u && /^\p{L}[^\d:]{1,30}$/u.test(cell.text) && cell.text.split(" ").length < 4 && /\d/.test(u.line.cells[u.at]?.text ?? "") ? cell.text : undefined);
    if (!name || had.has(name.toLowerCase())) continue;
    const got = valueFor(lines, i, k, m ? m[0].length : said ? end : cell.text.length, (text) => { const v = text.trim().slice(0, 120); return v.length > 1 && /[\p{L}\p{N}]/u.test(v) ? { value: v, from: text.length - text.trimStart().length, to: text.trimEnd().length } : undefined; });
    if (!got) continue;
    had.add(name.toLowerCase());
    out.push({ name: name.trim(), fact: option(paper, got.spot, got.value) });
  }
  return out;
}

/** The same number for the same words. */
function printOf(lines: readonly Seen[]): string {
  let a = 0x811c9dc5, b = 5381;
  for (const { text } of lines) for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); if (c === 32) continue; a = Math.imul(a ^ c, 0x01000193); b = (Math.imul(b, 33) + c) | 0; }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

const asFact = (list: readonly Party[]): Fact | undefined => {
  const [best, second] = list;
  if (!best) return undefined;
  const { sure = false, ...o } = best;
  return { ...o, sure, ...(sure ? {} : { why: second && (second.s ?? 0) > (best.s ?? 0) - 2 ? "two" as const : "weak" as const }), ...others(list, best.v) };
};

/** Everything the rules find in one file. */
export function readPaper(paper: Paper): Reading {
  const lines = look(paper), text = lines.map((l) => l.folded.join(" ")).join("\n"), style = styleOf(lines.map((l) => l.text));
  const money = moneyFacts(paper, lines, style), days = dayFacts(paper, lines), number = numberFact(paper, lines), { from, to } = partiesOf(paper, lines), reference = referenceOf(paper, lines);
  const sender = asFact(from), receiver = asFact(to), invoice = INVOICE_WORDS.test(text) && !!money.facts.total, letter = LETTER_WORDS.test(text);
  return {
    facts: { ...money.facts, ...days.facts, ...(number ? { number } : {}), ...(sender ? { from: sender } : {}), ...(receiver ? { to: receiver } : {}), ...(reference ? { reference } : {}) },
    kind: invoice && (number || !letter) ? "invoice" : letter ? "letter" : "other",
    ...(days.order ? { order: days.order } : {}), ...(money.adds ? { adds: true as const } : {}), ...(/[a-z0-9]@[a-z0-9-]+\.[a-z]/.test(text) ? { mail: true as const } : {}), pairs: pairsOf(paper, lines), print: printOf(lines),
  };
}
