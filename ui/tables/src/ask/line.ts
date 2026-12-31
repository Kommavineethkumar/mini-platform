// A typed question on its way to being understood: a line of small marks. A word stays a word until something of the table is
// found in it, and is then a mark that points there: C1 a column, V2 a value, N3 a number, T4 a time, Q5 words in quotation
// marks, D6 days of the week. What has been understood becomes ";" (or "F" for a condition), so what is left at the end is what was not.
import { fold } from "./cells";
import type { Span } from "./time";

export interface Hit { col: number; value: string }
export type Ref =
  | { is: "col"; cols: number[]; /** Only part of the name was typed, and it also names what a row may be: "orders" beside "Order ID". */ part?: boolean; doubt?: boolean }
  | { is: "value"; hits: Hit[]; /** The word is inside several values: any cell that holds it. */ has?: string; doubt?: boolean }
  | { is: "number"; n: number; money: boolean; percent: boolean; year: boolean; text: string }
  | { is: "time"; span: Span }
  | { is: "quote"; text: string }
  /** Days of the week, 0 for Monday. `one`: said of a single day ("on Monday"), which may be the last one gone by. */
  | { is: "days"; days: number[]; one: boolean };
const MARK = { col: "C", value: "V", number: "N", time: "T", quote: "Q", days: "D" } as const;

/** A name or a value as plain words: lower case, no apostrophes, nothing but letters and digits. */
export const plain = (s: string): string[] => fold(s).replace(/['’]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);

export class Line {
  marks: string[] = [];
  /** What the person typed for each mark, and where. */
  raws: string[] = [];
  at: number[] = [];
  /** "Lin's" is Lin, unless the table knows a "Lins". */
  owned = new Map<number, string>();
  private refs: Ref[] = [];

  mark(ref: Ref): string { this.refs.push(ref); return `${MARK[ref.is]}${this.refs.length - 1}`; }
  ref<K extends Ref["is"]>(mark: string | undefined, is: K): Extract<Ref, { is: K }> | null {
    const r = mark && /^[CVNTQD]\d+$/.test(mark) ? this.refs[Number(mark.slice(1))] : undefined;
    return r?.is === is ? r as Extract<Ref, { is: K }> : null;
  }
  push(mark: string, raw: string): void { this.marks.push(mark); this.at.push(this.raws.length); this.raws.push(raw); }
  put(from: number, to: number, mark: string): void {
    const raw = this.raws.slice(from, to).join(" ").replace(/ ([,;?])/g, "$1");
    this.marks.splice(from, to - from, mark);
    this.raws.splice(from, to - from, raw);
    this.at.splice(from, to - from, this.at[from]);
  }

  /**
   * Finds a pattern of whole marks and hands it over; what comes back takes its place, and null leaves it as it stands.
   * `m.index` is the number of the first mark.
   */
  take(pattern: string, use: (m: RegExpExecArray, position: number) => string | null): boolean {
    const re = new RegExp(`(?<= )(?:${pattern})(?= )`, "gu");
    let any = false;
    for (let from = 0; ;) {
      const text = ` ${this.marks.join(" ")} `;
      re.lastIndex = from;
      const m = re.exec(text);
      if (!m) return any;
      const first = text.slice(0, m.index).split(" ").length - 2, count = m[0].split(" ").length;
      const mark = use(m, this.at[first]);
      if (mark === null) { from = m.index + m[0].length; if (!m[0].length) return any; continue; }
      any = true;
      this.put(first, first + count, mark);
      from = m.index + mark.length;
    }
  }
  has(pattern: string): boolean { return new RegExp(` (?:${pattern})(?= )`, "u").test(` ${this.marks.join(" ")} `); }
}

// The last three figures behind a comma are thousands, as in 1,250 and 1,00,000. Two are what much of Europe writes for 12.50. One
// may be the next of a list, as in "stars 4,5", so that is not read as anything.
const TOKEN = new RegExp([
  `"(?<q1>[^"]*)"|“(?<q2>[^”]*)”`,
  String.raw`(?<iso>\d{4}-\d{1,2}-\d{1,2})(?![\d-])`,
  String.raw`(?<dmy>\d{1,2}(?<sep>[/.-])\d{1,2}\k<sep>\d{4})(?!\d)`,
  String.raw`(?<num>(?:(?<![\p{L}\p{N}])[-−])?(?<cur>\p{Sc}\s?)?(?<n>[1-9]\d{0,2}(?:,\d{2,3})*,\d{3}(?!\d)|\d+)(?<f>\.\d+|,\d\d(?!\d)|(?<=(?<!\d)0),\d+)?(?:\s?(?<sign>%|\p{Sc})|(?<unit>k|m|st|nd|rd|th)|\s?(?<many>lakhs?|lacs?|crores?|cr|million|thousand))?)(?![\p{L}\p{N}])`,
  String.raw`(?<word>[\p{L}\p{M}\p{N}]+(?:['’]\p{L}+)*['’]?)`,
  `(?<mark>>=|<=|[≥≤><=,;&%]| - )`,
].join("|"), "giu");

const SHORT: Record<string, string[]> = { cant: ["can", "not"], cannot: ["can", "not"], wont: ["will", "not"], shant: ["not"], lets: [], im: ["i"], ive: ["i"], weve: ["we"], were: ["we"], whats: ["what", "is"], whos: ["who", "is"], hows: ["how", "is"], wheres: ["where", "is"], thats: ["that", "is"], isnt: ["is", "not"], arent: ["are", "not"], wasnt: ["was", "not"], werent: ["were", "not"], didnt: ["did", "not"], doesnt: ["does", "not"], dont: ["do", "not"], hasnt: ["has", "not"], havent: ["have", "not"] };

/** Those of them that are no word without the apostrophe either, and "wat", which is one letter away. */
const BARE: Record<string, string[]> = { ...Object.fromEntries(["whats", "whos", "hows", "wheres", "thats", "isnt", "arent", "wasnt", "werent", "didnt", "doesnt", "dont", "hasnt", "havent", "cant", "ive", "weve"].map((w) => [w, SHORT[w]])), wat: ["what"], wats: ["what", "is"] };

/** Words that say how large the number before them is: "2.5 lakh", "1 crore". */
const MANY: Readonly<Record<string, number>> = { thousand: 1e3, lakh: 1e5, lac: 1e5, million: 1e6, crore: 1e7, cr: 1e7 };

/** Longer than this is a letter, not a question. */
export const LONGEST = 500;

export function lineOf(words: string, dateOf: (y: number, m: number, d: number) => Span | null, count: ReadonlyMap<string, number>): Line {
  const line = new Line();
  for (const m of words.slice(0, LONGEST).normalize("NFC").matchAll(TOKEN)) {
    const g = m.groups ?? {}, raw = m[0].trim();
    if (g.q1 !== undefined || g.q2 !== undefined) { const text = (g.q1 ?? g.q2).trim(); if (text) line.push(line.mark({ is: "quote", text }), raw); continue; }
    if (g.iso || g.dmy) {
      const [a, b, c] = raw.split(/[-/.]/).map(Number);
      // 13/04 can only be a day first, and 04/13 only a month first. 03/04 is anybody's guess, so it is one.
      const dayFirst = b <= 12, span = g.iso ? dateOf(a, b - 1, c) : dayFirst ? dateOf(c, b - 1, a) : dateOf(c, a - 1, b);
      const guess = !g.iso && g.sep !== "." && a <= 12 && b <= 12 && a !== b;
      line.push(span ? line.mark({ is: "time", span: guess && "from" in span ? { ...span, doubt: true } : span }) : "?", raw);
      continue;
    }
    if (g.num) {
      const unit = g.unit?.toLowerCase(), n = Number((Number(`${g.n.replace(/,/g, "")}${g.f?.replace(",", ".") ?? ""}`) * (unit === "k" ? 1_000 : unit === "m" ? 1_000_000 : MANY[g.many?.toLowerCase().replace(/s$/, "") ?? ""] ?? 1)).toPrecision(15));
      line.push(line.mark({ is: "number", n: /^[-−]/.test(raw) ? -n : n, money: !!g.cur || (!!g.sign && g.sign !== "%"), percent: g.sign === "%", year: /^(19|20)\d\d$/.test(raw), text: raw.toLowerCase() }), raw);
      continue;
    }
    if (g.mark) { line.push({ "≥": ">=", "≤": "<=", "&": "and", " - ": "-", ";": ",", "%": "percent" }[g.mark] ?? g.mark, raw); continue; }
    const lower = raw.toLowerCase().replace(/’/g, "'"), bare = lower.replace(/'/g, "");
    if (lower.includes("'") && Object.hasOwn(SHORT, bare)) { for (const w of SHORT[bare]) line.push(w, raw); continue; }
    if (Object.hasOwn(BARE, lower)) { for (const w of BARE[lower]) line.push(w, raw); continue; }
    if (count.has(bare)) { line.push(line.mark({ is: "number", n: count.get(bare) ?? 0, money: false, percent: false, year: false, text: bare }), raw); continue; }
    const owner = /^(.+)'(s|re|ve|ll|d|m)?$/.exec(lower);
    if (owner) line.owned.set(line.raws.length, bare);
    line.push(owner ? owner[1].replace(/'/g, "") : bare, raw);
  }
  return line;
}
