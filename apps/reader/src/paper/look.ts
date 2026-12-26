// "Put a PDF where it belongs" (Labs, `labsPaperTag`): what the rules in kinds.ts read a paper with. A label ("Amount due")
// and the value that belongs to it, whether they share a line, a table row, or stand one above the other; and never a value
// that could be two things. Dates and amounts are read by the rules of labs/facts.ts. Pure: no DOM, no SDK.
import { dayNumber, factsIn, figure } from "../labs/facts";
import { partAt, sentenceAt, sentencesOf, unitsOf, type Unit } from "../labs/units";
import { squash } from "../labs/passage";
import type { PageItems } from "../pdf";
import type { ReadingModel } from "../reading/model";

/** Where a value stands: what `LabsApi.go` lights. */
export interface Spot { page: number; blockId: string; text: string; marks: [number, number][] }
/** A value, the words it was read from, and where they stand. */
export interface Found<T> { value: T; raw: string; at: Spot }
/** An amount. `currency` is an ISO code, or a family for a sign that several currencies share ("$"). */
export interface Money { amount: number; currency: string }

/** Pages read. */
const READ_PAGES = 4;
/** How many passages from the top still count as the paper's own title and heading. */
const TOP = 16;
const TITLE_MAX = 90;
const UNITS_MAX = 400;

interface Read<T> { value: T; start: number; end: number }
/** The values of a passage, at least those from `from` on. */
type Reads<T> = (u: Unit, from: number) => Read<T>[];

// ---------------------------------------------------------------- amounts

/** Signs that only one currency uses, by what they are written as. */
const CODES: Record<string, string> = {
  "€": "EUR", euros: "EUR", "£": "GBP", pounds: "GBP", "pounds sterling": "GBP", "₹": "INR", rupees: "INR", us$: "USD", a$: "AUD", au$: "AUD", c$: "CAD", ca$: "CAD",
  nz$: "NZD", hk$: "HKD", s$: "SGD", sg$: "SGD", "₩": "KRW", "₽": "RUB", "₦": "NGN", "₱": "PHP", "₫": "VND", dirhams: "AED",
  // Shared by several: a family, never one of them.
  $: "$", dollars: "$", "¥": "¥", yen: "JPY", rs: "Rs", "rs.": "Rs",
};
const FAMILIES: Record<string, readonly string[]> = { $: ["USD", "CAD", "AUD", "NZD", "SGD", "HKD", "MXN", "BRL", "TWD", "ARS", "CLP", "COP"], "¥": ["JPY", "CNY"], Rs: ["INR", "PKR", "LKR", "NPR", "MUR"] };
/** Whether an amount written with `sign` can be one in `code`. */
export const canBe = (sign: string, code: string): boolean => (FAMILIES[sign] ? FAMILIES[sign].includes(code) : sign === code);
/** The one currency a sign stands for, or "" for a sign that several share. */
export const oneCode = (sign: string): string => (FAMILIES[sign] ? "" : sign);

/** "€1.234" is one euro and a bit, or a thousand of them: not read. */
const TWO_WAYS = /^\d{1,3}\.\d{3}$/;

function moneyIn(text: string, hits: ReturnType<typeof factsIn>): Read<Money>[] {
  return hits.flatMap((h): Read<Money>[] => {
    if (h.kind !== "amounts") return [];
    const m = /^([^\d%]*?)\s?(\d[\d.,\s\u00a0\u202f]*?)\s?([^\d.,%\s][^\d%]*)?$/u.exec(h.value);
    const word = (m?.[1] || m?.[3] || "").trim().toLowerCase(), digits = (m?.[2] ?? "").replace(/[\s\u00a0\u202f]/g, "");
    if (!m || !word || (m[1] && m[3]) || TWO_WAYS.test(digits)) return [];
    const currency = CODES[word] ?? (/^[a-z]{3}$/.test(word) ? word.toUpperCase() : ""), amount = figure(m[2] ?? "");
    if (!currency || !Number.isFinite(amount) || amount < 0 || amount > 1e9) return [];
    // "-€12.00" and "(€12.00)" are money back, not a price.
    if (/(?:[-−–]\s?|\(\s?)$/.test(text.slice(0, h.start)) && !/[\p{L}\d]\s?[-–]\s$/u.test(text.slice(0, h.start))) return [];
    return [{ value: { amount: Math.round(amount * 100) / 100, currency }, start: h.start, end: h.end }];
  });
}

// ---------------------------------------------------------------- dates

const NUMERIC = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})$/;
type Order = "dmy" | "mdy" | null;

/** 03/04/2026 can be read two ways and is not used, unless another date of the same paper, such as 24/12/2026, shows in which
 *  order this one writes its days. */
function orderOf(texts: readonly string[]): Order {
  let dmy = false, mdy = false;
  for (const t of texts) for (const h of factsIn(t)) {
    const m = h.kind === "dates" ? NUMERIC.exec(h.value) : null;
    if (!m) continue;
    if (Number(m[1]) > 12) dmy = true;
    if (Number(m[3]) > 12) mdy = true;
  }
  return dmy === mdy ? null : dmy ? "dmy" : "mdy";
}

/** Two dates on one line, "1 Nov 2026 to 30 Nov 2026", are each read. */
function datesIn(order: Order, hits: ReturnType<typeof factsIn>): Read<number>[] {
  return hits.flatMap((h): Read<number>[] => {
    if (h.kind !== "dates" || !h.date || h.date.relative || h.date.month) return [];
    let { day } = h.date;
    const m = day === null ? NUMERIC.exec(h.value) : null;
    if (m && order) day = order === "dmy" ? dayNumber(Number(m[4]), Number(m[3]) - 1, Number(m[1])) : dayNumber(Number(m[4]), Number(m[1]) - 1, Number(m[3]));
    return day === null ? [] : [{ value: day, start: h.start, end: h.end }];
  });
}

const TIME = /(?<![\d:.,])([01]?\d|2[0-3])(?::([0-5]\d)(?:\s?([ap])\.?m\b\.?)?|\s?([ap])\.?m\b\.?)(?![\d:])/giu;
/** "HH:MM", as printed. */
export function timesIn(text: string): Read<string>[] {
  return [...text.matchAll(TIME)].flatMap((m): Read<string>[] => {
    const half = (m[3] ?? m[4] ?? "").toLowerCase();
    let h = Number(m[1]);
    if (half && (h < 1 || h > 12)) return [];
    if (half) h = (h % 12) + (half === "p" ? 12 : 0);
    return [{ value: `${String(h).padStart(2, "0")}:${m[2] ?? "00"}`, start: m.index, end: m.index + m[0].length }];
  });
}

// ---------------------------------------------------------------- lines

/** A paper's words as its pages hold them, by page (session.ts `itemsOf`). */
export type ItemsOf = (page: number) => PageItems | undefined;
/** A paragraph set in lines this short is a list of things, not running text. */
const SHORT_LINE = 52;

/** A page's own lines. */
function linesOf(items: PageItems | undefined): string[] {
  const out: string[] = [];
  let line = "";
  items?.strs.forEach((t, i) => {
    line += t;
    if (items.eol[i] || i === items.strs.length - 1) { if (line.trim()) out.push(line.replace(/\s+/g, " ").trim()); line = ""; }
  });
  return out;
}

/** The model joins the lines of a paragraph, so an address, or a label under a label, is one passage. Cut again where the
 *  page's own lines end, when they are short. */
function inLines(u: Unit, items: PageItems | undefined): Unit[] {
  const [part] = u.parts;
  if (!items || !part || u.parts.length > 1 || !["paragraph", "small", "heading"].includes(u.type)) return [u];
  const mine = squash(u.text), page: number[] = [];
  let all = "";
  items.strs.forEach((t, i) => { const { s } = squash(t); all += s; for (let k = 0; k < s.length; k++) page.push(i); });
  const at = mine.s ? all.indexOf(mine.s) : -1;
  if (at < 0) return [u];
  const cuts = [0];
  for (let i = 1; i < mine.s.length; i++) {
    const from = page[at + i - 1] as number, to = page[at + i] as number;
    if (to > from && items.eol.slice(from, to).includes(true)) cuts.push(mine.start[i] as number);
  }
  // A mark before the first letter of a line, such as "£" or "(", goes with it.
  const starts = cuts.map((c) => { let k = c; while (k > 0 && !/\s/.test(u.text[k - 1] as string)) k--; return k; });
  const lines = starts.map((a, i) => ({ a, text: u.text.slice(a, starts[i + 1] ?? u.text.length).trimEnd() })).filter((l) => l.text);
  const long = lines.map((l) => l.text.length).sort((a, b) => a - b)[Math.floor(lines.length / 2)] ?? 0;
  return lines.length < 2 || long > SHORT_LINE ? [u] : lines.map((l) => ({ ...u, text: l.text, parts: [{ ...part, at: 0, text: l.text }] }));
}

// ---------------------------------------------------------------- the paper

/** Words that may stand between a label and its value without the value being about something else. */
const FILLER = /\b(?:is|of|by|on|at|the|for|this|period|incl(?:uding|usive)?|inc|vat|gst|sales|tax|taxes|now|and|amount|total|time|date|day|payment|account|in full|no later than|taken|collected|gbp|eur|usd|inr|mon|tue|wed|thu|fri|sat|sun|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b\.?/giu;
const nothing = (gap: string): boolean => gap.length <= 60 && !/[\p{L}\p{N}€£$₹%]/u.test(gap.replace(/\([^()]{0,40}\)/g, " ").replace(FILLER, " "));

export class Sheet {
  /** Its passages, line by line where it is set so, and as the model has them. */
  readonly units: readonly Unit[];
  readonly passages: readonly Unit[];
  /** The passages at the head of the first page. */
  readonly top: readonly Unit[];
  private readonly heads: readonly string[];
  /** The pages' own lines, for what the reading model leaves out as a running head: "Payment reminder: invoice 7731". */
  readonly lines: readonly string[];
  /** Everything read, a passage a line. */
  readonly text: string;
  readonly order: Order;
  private readonly hits = new Map<Unit, ReturnType<typeof factsIn>>();

  constructor(readonly model: ReadingModel, readonly today: number, items: ItemsOf = () => undefined) {
    this.passages = unitsOf(model).filter((u) => u.page <= READ_PAGES).slice(0, UNITS_MAX);
    this.units = this.passages.flatMap((u) => inLines(u, items(u.page))).slice(0, UNITS_MAX);
    this.top = this.units.filter((u) => u.page === 1).slice(0, TOP);
    this.text = this.units.map((u) => u.text).join("\n");
    const pages = Array.from({ length: Math.min(READ_PAGES, model.pages.length) }, (_, i) => linesOf(items(i + 1)));
    this.lines = pages.flat();
    this.heads = [...new Set([...this.top.map((u) => u.text), ...(pages[0] ?? []).slice(0, TOP)])].filter((t) => t.length <= TITLE_MAX);
    this.order = orderOf(this.units.map((u) => u.text));
  }

  /** The short lines at the head, where a paper says what it is. */
  titled(test: (line: string) => boolean): boolean { return this.heads.some(test); }
  says(re: RegExp): boolean { return re.test(this.text) || this.lines.some((l) => re.test(l)); }

  spot(u: Unit, start: number, end: number): Spot {
    const part = partAt(u, start), s = u.type === "table" ? { start: 0, end: u.text.length } : sentenceAt(u.text, start, sentencesOf(u.text));
    const from = Math.max(s.start, part.at), to = Math.max(Math.min(s.end, part.at + part.text.length), Math.min(end, part.at + part.text.length));
    return { page: part.page, blockId: part.blockId, text: u.text.slice(from, to), marks: [[Math.max(0, start - from), Math.max(0, Math.min(end, to) - from)]] };
  }
  found<T>(u: Unit, r: Read<T>): Found<T> { return { value: r.value, raw: u.text.slice(r.start, r.end).trim(), at: this.spot(u, r.start, r.end) }; }

  private facts(u: Unit): ReturnType<typeof factsIn> {
    const kept = this.hits.get(u) ?? factsIn(u.text);
    this.hits.set(u, kept);
    return kept;
  }
  money = (u: Unit): Read<Money>[] => moneyIn(u.text, this.facts(u));
  dates = (u: Unit): Read<number>[] => datesIn(this.order, this.facts(u));
  times = (u: Unit): Read<string>[] => timesIn(u.text);

  /** Every value that stands by `label`: after it on its line, or else under it. */
  by<T>(label: RegExp, read: Reads<T>): Found<T>[] {
    const out: Found<T>[] = [];
    this.units.forEach((u, i) => {
      for (const m of u.text.matchAll(label)) {
        const end = m.index + m[0].length, after = read(u, end).find((r) => r.start >= end);
        if (after && nothing(u.text.slice(end, after.start))) { out.push(this.found(u, after)); continue; }
        out.push(...this.under(u, i, m.index, end, read));
      }
    });
    return out;
  }

  private under<T>(u: Unit, i: number, start: number, end: number, read: Reads<T>): Found<T>[] {
    const next = this.units[i + 1];
    if (!next || next.page !== u.page) return [];
    if (u.cells && next.cells) {
      const col = columnAt(u, start);
      // Its own cell holds the label alone, so what it names stands in the rows below: all of them, as a list has no one value.
      if (!nothing(u.text.slice(end, span(u, col)?.end ?? end))) return [];
      const out: Found<T>[] = [];
      for (const row of this.units.slice(i + 1)) {
        const cell = row.page === u.page && row.cells?.length === u.cells.length ? span(row, col) : null;
        const r = cell && read(row, cell.start).find((x) => x.start >= cell.start && x.end <= cell.end);
        if (!cell || !r || !nothing(row.text.slice(cell.start, r.start))) break;
        out.push(this.found(row, r));
      }
      return out;
    }
    // A label alone on its line, its value alone on the next one.
    if (!nothing(u.text.slice(end)) || !nothing(u.text.slice(0, start)) || next.text.length > 60) return [];
    const r = read(next, 0)[0];
    return r && nothing(next.text.slice(0, r.start)) ? [this.found(next, r)] : [];
  }

  /** The words after `label`, as `take` cuts them, on its line or under it. */
  words(label: RegExp, take: RegExp): Found<string>[] {
    return this.by(label, (u, from) => {
      const re = new RegExp(take.source, take.flags.includes("g") ? take.flags : `${take.flags}g`);
      re.lastIndex = from;
      const m = re.exec(u.text);
      return m ? [{ value: m[0].trim(), start: m.index, end: m.index + m[0].trimEnd().length }] : [];
    });
  }
}

/** The cells' places in a table row's text, by column; null for an empty one. */
export function span(u: Unit, col: number): { start: number; end: number } | null {
  let at = 0;
  for (const [i, c] of (u.cells ?? []).entries()) {
    if (!c) { if (i === col) return null; continue; }
    if (i === col) return { start: at, end: at + c.length };
    at += c.length + 3;
  }
  return null;
}
const columnAt = (u: Unit, at: number): number => (u.cells ?? []).findIndex((_, i) => { const s = span(u, i); return !!s && at >= s.start && at < s.end; });

/** The one value all of `list` agree on; null for none, and for more than one. */
export function agreed<T>(list: readonly Found<T>[], key: (v: T) => string = String): Found<T> | null {
  const first = list[0];
  return first && list.every((f) => key(f.value) === key(first.value)) ? first : null;
}
export const moneyKey = (m: Money): string => `${m.currency}${m.amount}`;
/** The first of the groups, most telling first, that says anything; null when that one does not agree with itself. */
export function firstSaid<T>(groups: readonly (() => Found<T>[])[], key?: (v: T) => string): Found<T> | null {
  for (const g of groups) { const list = g(); if (list.length) return agreed(list, key); }
  return null;
}
