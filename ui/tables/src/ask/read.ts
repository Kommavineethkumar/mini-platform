// Plain words read into a question, by rules alone. Being wrong while sounding certain is the worst this can do, so it is `sure`
// only when every word that means something has been used and nothing could have been meant two ways; anything else is a guess
// that says so, for the person (or a model) to settle.
import type { Every, Filter, Measure, Question, Sheet } from "../types";
import { keysOf, NUMBER, once, wordsOf } from "./cells";
import { canAdd, canAverage, fits } from "./fits";
import { calendarOf } from "./groups";
import { ALIKE, COMMON, MEMBERS, MONEY_ROW, NUMBERS, PEOPLE, QUIET, ROW, ROW_OF, SAME, SPENDING } from "./lexicon";
import { type Hit, Line, lineOf, plain, type Ref } from "./line";
import { isId, isLevel, isMoneyColumn, isPieces, isWho, outgoing, single, splitName, spread } from "./names";
import { stepOf } from "./say";
import { dayOf, MONTHS, monthOf, placed, type Span, shifted, todayOf, whole } from "./time";
import { monthStart, startOf } from "./show";
import { misspelt, namedAlike, namedInFull, namedInPart, slipped, valueNamed, valueWith } from "./vocabulary";

export interface Reading { question: Question | null; sure: boolean; missed: string[] }

const UNIT = "days?|weeks?|months?|quarters?|years?";
const unitOf = (w: string): Every => w.replace(/s$/, "") as Every;
const EVERY: Record<string, Every> = { daily: "day", weekly: "week", monthly: "month", quarterly: "quarter", yearly: "year", annual: "year", annually: "year" };
const NTH: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, "1st": 1, "2nd": 2, "3rd": 3, "4th": 4 };
const words = (set: Iterable<string>): string => [...set].join("|");
const SPEND = words(SPENDING), ROWS = [...ROW, ...ROW_OF].flatMap((w) => [w, w.endsWith("y") ? `${w.slice(0, -1)}ies` : `${w}s`]).join("|");
const MOST = "most|highest|top", LEAST = "fewest|lowest|bottom", THE = "(?:(?:the|a|an|our|my|your|their|its|all|of|for) )*";
/** The same small words after one, with conditions that have been read already among them. */
const LED = "(?: (?:the|a|an|our|my|your|their|its|all|of|for|F))*";

export function read(sheet: Sheet, typed: string, now: number = Date.now()): Reading {
  if (!sheet.columns.length || !plain(typed).length) return { question: null, sure: false, missed: plain(typed) };
  return new Reader(sheet, todayOf(now)).read(typed);
}

class Reader {
  private line = new Line();
  /** Something could have been meant another way, or had to be guessed. */
  private doubt = false;
  private measure: Measure | null = null;
  private by: Question["by"] | null = null;
  private order: Question["order"];
  private top: number | undefined;
  private readonly only: { at: number; filter: Filter }[] = [];
  private torn = false;
  private typed = "";

  constructor(private readonly sheet: Sheet, private readonly today: number) {}

  read(typed: string): Reading {
    this.line = lineOf(typed.replace(new RegExp(`\\b(${MONTHS})[-–](?=(?:${MONTHS})\\b)`, "giu"), "$1 - "), dayOf, NUMBERS);
    this.typed = typed.toLowerCase();
    this.phrases();
    this.entities(2);
    this.times();
    this.entities(1);
    this.loose();
    // "Total for it", where a team is called IT: the word may be the value, or no more than a word.
    if (this.line.marks.some((w) => QUIET.has(w) && /^\p{Ll}+$/u.test(w) && valueNamed(this.sheet, [w === "as" ? "a" : w]))) this.doubt = true;
    this.line.marks = this.line.marks.map((w) => SAME.get(w) ?? w);
    this.slipsOfTheGrammar();
    this.torn = this.line.marks.some((w, i, all) => w[0] === "C" && /[ ](in|on|by|for|from|to|of)$/i.test(this.line.raws[i]) && (/^T/.test(all[i + 1] ?? "") || (/^V/.test(all[i + 1] ?? "") && !this.line.ref(all[i + 1], "value")?.hits.some((h) => this.line.ref(w, "col")?.cols.includes(h.col)))));

    this.conditions();
    this.groups();
    this.sizes();
    this.whens();
    this.comparisons();
    this.bySize();
    this.whichValues();
    this.limits();
    this.measures();
    this.leftovers();
    return this.done(typed);
  }

  /** Set phrases, before any word of them can be taken for a column called "Order" or "Least". */
  private phrases(): void {
    const { line } = this;
    line.take("(?:sorted |ordered |in |from )*(?:a to z|alphabetical(?:ly)?(?: order)?|calendar order|date order|order of size|order of date|chronological(?:ly)?(?: order)?|yes before no)", () => { this.sorted = "own"; return ";"; });
    line.take("(?:sorted |ordered |in )*(descending|ascending)(?: order)?", (m) => { this.sorted = m[1] === "descending" ? "most" : "least"; return ";"; });
    line.take("(?:at least|no less than|not less than|no fewer than|not under|not below|a minimum of|minimum of)", () => "atleast");
    line.take("(?:at most|no more than|not more than|not over|not above|a maximum of|maximum of|up to(?= N))", () => "atmost");
    line.take("(?:from )?(high|highest|biggest|largest|most|low|lowest|smallest|least|fewest) to (?:high|highest|biggest|largest|most|low|lowest|smallest|least|fewest)", (m) => { this.sorted = /^(low|small|least|few)/.test(m[1]) ? "least" : "most"; return ";"; });
    line.take("(?:everything|everyone|everybody|all|anything|anyone|anybody) but(?: for)?", () => "except");
    line.take("(?:only from|from)(?= T\\d+ onwards?| T\\d+ on )", () => "since");
  }

  // ------------------------------------------------------------------------------------------------ finding things of the table

  /** The columns and values that are named word for word, the longest first. */
  private entities(least: 1 | 2): void {
    const { line, sheet } = this;
    const wordAt = (i: number): string | null => { const n = line.ref(line.marks[i], "number"); return n ? plain(n.text).join(" ") || null : /^[\p{Ll}\p{Lo}\p{M}\p{N}]+$/u.test(line.marks[i] ?? "") ? line.marks[i] : null; };
    for (let i = 0; i < line.marks.length; i++) {
      const quote = line.ref(line.marks[i], "quote");
      if (quote && least === 1) { const v = valueNamed(sheet, plain(quote.text)); if (v && !/^contain|^mention|^includ/.test(line.marks[i - 1] ?? "")) line.marks[i] = line.mark(v); continue; }
      for (let n = least === 1 ? 1 : 7; n >= least; n--) {
        if (i + n > line.marks.length) continue;
        const found: string[] = [];
        for (let k = i; k < i + n; k++) { const w = wordAt(k); if (w === null) break; found.push(w); }
        if (found.length < n) continue;
        const owned = line.owned.get(line.at[i + n - 1]), other = owned && !line.ref(line.marks[i + n - 1], "number") ? [...found.slice(0, -1), owned] : null;
        if (n === 1 && (line.ref(line.marks[i], "number") || (COMMON.has(found[0]) && !this.meantAsName(i, found[0])))) continue;
        const cols = namedInFull(sheet, found), value = valueNamed(sheet, found) ?? (other && valueNamed(sheet, other));
        if (!cols.length && !value) continue;
        // "status is status": after its column, a word is a value; anywhere else a name is a name.
        const after = value && /^(is|are|was|were|=|not)$/.test(line.marks[i - 1] ?? "");
        const ref: Ref = cols.length && !(after && value) ? { is: "col", cols, ...(value && n === 1 ? { doubt: true } : {}) } : value as Ref;
        line.put(i, i + n, line.mark(ref));
        break;
      }
    }
  }

  /** Whether an ordinary word ("total", "date", "open", "what") is here the name of a column, or a value that follows one. */
  private meantAsName(i: number, word: string): boolean {
    const { line, sheet } = this, back = (n: number): string => line.marks[i - n] ?? "", next = line.marks[i + 1] ?? "", b = /^(the|a|of|is|are|was|not)$/.test(back(1)) ? 2 : 1;
    if (namedInFull(sheet, [word]).length) {
      if (/^(by|per|each|every|across)$/.test(back(b))) return true;
      if (/^(average|avg|mean|median|highest|lowest|biggest|smallest|largest|max|maximum|min|minimum|different|distinct|unique|earliest|latest|sum|up|value|values)$/.test(back(b))) return true;
      if (/^(where|only|whose|with|and)$/.test(back(1)) && next) return true;
      // "month is march", but "what is the total".
      if (/^(is|are|=|over|under|above|below|more|less|between|contains|>|<|>=|<=)$/.test(next) && !/^(what|who|when|where|how|which|total|count|average|sum|add|by)$/.test(word)) return true;
      if (/^(day|week|month|quarter|year)s?$/.test(word) && /^(which|what|per|each|every|by|for)$/.test(back(1))) return true;
      // "Paid orders", "not paid": a yes/no column called by its name.
      if (namedInFull(sheet, [word]).some((c) => this.kind(c) === "yesno") && (/^(not|is|are|were|un)$/.test(back(1)) || ROW.has(single(next)) || ROW_OF.has(single(next)) || (next && namedInPart(sheet, [next]).length > 0))) return true;
      if (/^(spent|cost|costs|paid|price|value|order|title)$/.test(word) && /^(total|much)$/.test(back(1))) return true;
    }
    // "US" and "IT" are no "us" and "it".
    if (/^\p{Lu}+$/u.test(line.raws[i]) && /\p{Ll}/u.test(line.raws.join("")) && word !== "i" && valueNamed(sheet, [word])) return true;
    // A value that is an everyday word: only straight after the column it is in.
    const col = line.ref(back(b), "col") ?? (b === 2 && line.ref(back(3), "col"));
    const beside = [...(col ? col.cols : []), ...namedInPart(sheet, [next || "?"])];
    return !!valueNamed(sheet, [word])?.hits.some((h) => beside.includes(h.col));
  }

  /** Words that are part of a name or a value, another word for one, or one with a slip in it. */
  private loose(): void {
    const { line, sheet } = this;
    for (let i = 0; i < line.marks.length; i++) {
      const w = line.marks[i];
      if (!/^[\p{Ll}\p{Lo}\p{M}\p{N}]+$/u.test(w) || ((COMMON.has(w) || ROW.has(single(w))) && w !== "who")) continue;
      if (w === "who") {
        const cols = namedAlike(sheet, w);
        // "The people who" only says which people.
        if (line.marks[i - 1]?.[0] === "C") { line.marks[i] = "that"; continue; }
        if (cols.length) { line.marks[i] = "which"; line.marks.splice(i + 1, 0, line.mark({ is: "col", cols })); line.raws.splice(i + 1, 0, ""); line.at.splice(i + 1, 0, line.at[i]); i++; }
        continue;
      }
      let n = 1;
      while (i + n < line.marks.length && /^\p{Ll}+$/u.test(line.marks[i + n]) && !COMMON.has(line.marks[i + n]) && namedInPart(sheet, line.marks.slice(i, i + n + 1)).length) n++;
      const run = line.marks.slice(i, i + n), part = namedInPart(sheet, run), value = n === 1 ? valueWith(sheet, w) : null;
      const rowish = ROW_OF.has(single(w)), alike = n === 1 ? namedAlike(sheet, w) : [], pieces = /^(unit|piece)$/.test(single(w)) ? alike.filter((c) => !part.includes(c)) : [];
      let ref: Ref | null = null;
      // "Units" are the quantity, though "Unit price" has the word too.
      if (part.length) ref = { is: "col", cols: pieces.length ? pieces : part, part: n === 1 && rowish, ...(value ? { doubt: true } : {}) };
      else if (value) ref = value;
      else if (rowish || SPENDING.has(w)) continue;
      else ref = alike.length ? { is: "col", cols: alike } : misspelt(sheet, w);
      if (ref) line.put(i, i + n, line.mark(ref));
    }
  }

  /** "averge", "hihgest": a slip in one of the few words the grammar is made of. */
  private slipsOfTheGrammar(): void {
    const meant = ["average", "median", "total", "highest", "biggest", "largest", "smallest", "lowest", "different", "compare", "between", "without", "monthly", "weekly"];
    this.line.marks = this.line.marks.map((w) => {
      if (!/^\p{Ll}{5,}$/u.test(w) || COMMON.has(w) || ROW_OF.has(single(w))) return w;
      const m = meant.find((x) => slipped(w, x) === "sure");
      return m ? SAME.get(m) ?? m : w;
    });
  }

  // ------------------------------------------------------------------------------------------------ time

  private times(): void {
    const { line, today, sheet } = this, time = (span: Span | null): string | null => span ? line.mark({ is: "time", span }) : null;
    const num = (m: string | undefined): number => line.ref(m, "number")?.n ?? Number.NaN, isYear = (m: string | undefined): boolean => !!line.ref(m, "number")?.year;
    const day = (m: string): boolean => { const n = line.ref(m, "number"); return !!n && Number.isInteger(n.n) && n.n >= 1 && n.n <= 31 && !n.money && !n.percent; };
    const dated = sheet.columns.some((c) => c.kind === "date");
    const M = `(${MONTHS})`, N = "(N\\d+)";
    const on = (d: string, mo: string, y?: string): string | null => {
      if (!day(d)) return null;
      const month = monthOf(mo);
      return y ? time(dayOf(num(y), month, num(d))) : time(dayOf(2024, month, num(d)) && { month, months: 1, day: num(d), unit: "day" });
    };
    line.take(`${N} (?:of )?${M} (?:, )?${N}`, (m) => isYear(m[3]) ? on(m[1], m[2], m[3]) : null);
    line.take(`${M} ${N} (?:, )?${N}`, (m) => isYear(m[3]) ? on(m[2], m[1], m[3]) : null);
    line.take(`${M} (?:of |in )?${N}`, (m) => isYear(m[2]) ? time(whole(monthStart(num(m[2]), monthOf(m[1])), "month")) : on(m[2], m[1]));
    line.take(`${N} (?:of )?${M}`, (m) => on(m[1], m[2]));
    // "1 to 15 March": the first day waits for the month of the second.
    line.take(`(?:from |between )?${N} (?:to|until|till|through|and|-) (T\\d+)`, (m) => {
      const t = line.ref(m[2], "time")?.span, first = num(m[1]);
      if (!t || !day(m[1]) || t.unit !== "day" || line.at[line.marks.indexOf(m[1])] === undefined) return null;
      if ("from" in t) { const d = new Date(t.from), a = dayOf(d.getUTCFullYear(), d.getUTCMonth(), first); return a && "from" in a && a.from <= t.from ? time({ from: a.from, to: t.to, unit: "day" }) : null; }
      return t.day && first <= t.day ? time({ ...t, day: first, last: t.day }) : null;
    });
    line.take(`${M} (last|this|next) year`, (m) => time(whole(monthStart(new Date(today).getUTCFullYear() + { last: -1, this: 0, next: 1 }[m[2] as "last"], monthOf(m[1])), "month")));
    line.take(`week of (T\\d+)`, (m) => { const t = line.ref(m[1], "time"); return t && "from" in t.span && t.span.unit === "day" ? time(whole(t.span.from, "week")) : null; });

    const quarter = (q: number, y?: string): string | null => time(y && isYear(y) ? whole(monthStart(num(y), (q - 1) * 3), "quarter") : { month: (q - 1) * 3, months: 3, unit: "quarter" });
    line.take(`(?:q([1-4])|(first|second|third|fourth) quarter)(?: (?:of |in )?${N})?`, (m) => m[3] && !isYear(m[3]) ? null : quarter(m[1] ? Number(m[1]) : NTH[m[2]], m[3]));
    line.take(`last quarter of ${N}`, (m) => isYear(m[1]) ? quarter(4, m[1]) : null);
    line.take(`${N} quarter(?: (?:of |in )?${N})?`, (m) => { const q = NTH[line.ref(m[1], "number")?.text ?? ""]; return q && (!m[2] || isYear(m[2])) ? quarter(q, m[2]) : null; });

    line.take("(?:year to date|ytd|so far this year|this year so far)", () => time({ from: startOf(today, "year"), to: whole(today, "day") && today + 86_399_999, unit: "month" }));
    line.take(`(?:the )?(last|past|previous|this|current|next) (day|week|month|quarter|year)`, (m) => {
      const span = shifted(today, m[2] as Every, /^(this|current)$/.test(m[1]) ? 0 : m[1] === "next" ? 1 : -1);
      // "The past week" may be the seven days up to now.
      return time(m[1] === "past" && "from" in span ? { ...span, doubt: true } : span);
    });
    line.take(`(?:the )?(?:last|past|previous) ${N} (days|weeks|months|quarters|years)`, (m) => {
      const n = num(m[1]), unit = unitOf(m[2]), end = today + 86_399_999;
      if (!Number.isInteger(n) || n < 1 || n > 5_000) return null;
      if (unit === "day" || unit === "week") return time({ from: today - (n * (unit === "week" ? 7 : 1) - 1) * 86_400_000, to: end, unit: "day" });
      // Three months back from today, or the three before this one? People mean both.
      const d = new Date(today), back = n * { month: 1, quarter: 3, year: 12 }[unit];
      return time({ from: monthStart(d.getUTCFullYear(), d.getUTCMonth() - back, d.getUTCDate()), to: end, unit: "month", doubt: true });
    });
    line.take("(today|yesterday|tomorrow)", (m) => time(shifted(today, "day", { yesterday: -1, today: 0, tomorrow: 1 }[m[1] as "today"])));
    line.take(`last ${M}`, (m) => { const y = new Date(today).getUTCFullYear(), mo = monthOf(m[1]), here = whole(monthStart(y, mo), "month"); return time("from" in here && here.to < today ? here : whole(monthStart(y - 1, mo), "month")); });

    // A bare month: the word itself when a column of the table is made of months, else a time. "May" has to look like one.
    line.take(M, (m, at) => {
      const i = line.at.indexOf(at), before = line.marks[i - 1] ?? "", vague = /^(may|mar|dec|sun)$/.test(m[1]);
      if (vague && !/^(in|since|before|after|until|till|during|for|from|to|and|or|between|of|by|compare|vs|versus|,|-|is|on|through|not|except)$/.test(before) && line.marks.length > 1) return null;
      const month = monthOf(m[1]), hits = this.monthValues(month);
      return hits.length ? line.mark({ is: "value", hits }) : time({ month, months: 1, unit: "month" });
    });
    // 2025 is a year where a year can stand, unless it is a number of a column.
    if (dated || this.yearColumn() !== null) line.take(`${N} (?=(?:and|or|vs|versus|to|-) N\\d+ )`, (m) => isYear(m[1]) && isYear(this.next2(m[1])) ? time(whole(monthStart(num(m[1]), 0), "year")) : null);
    if (dated || this.yearColumn() !== null) line.take(`(?<=(?: in| since| during| for| before| after| until| from| to| of| and| or| between| year| vs| by| through| ,| -| compare| T\\d+) )${N}`, (m) => isYear(m[1]) ? time(whole(monthStart(num(m[1]), 0), "year")) : null);
  }

  private next2(mark: string): string { return this.line.marks[this.line.marks.indexOf(mark) + 2] ?? ""; }

  /** The cells of a column of months that say this one, however short. */
  private monthValues(month: number): Hit[] {
    const table = once(this.sheet, "months", () => this.sheet.columns.map((_, col) => ({ col, places: calendarOf(this.sheet, col) })).filter((t) => t.places));
    return table.flatMap(({ col, places }) => {
      const { labels } = wordsOf(this.sheet, col), at = (places ?? []).findIndex((p, i) => i > 0 && p === month && monthOf(labels[i].toLowerCase()) === month && /^\p{L}+\.?$/u.test(labels[i]));
      return at > 0 ? [{ col, value: labels[at] }] : [];
    });
  }
  private yearColumn(): number | null {
    const at = this.sheet.columns.findIndex((c, i) => c.kind === "number" && !canAdd(c) && namedInFull(this.sheet, ["year"]).includes(i));
    return at < 0 ? null : at;
  }

  /** The column a time is about: the one named beside it, else the only one there is. */
  private dateColumn(mark?: string): number | null {
    const dates = this.sheet.columns.flatMap((c, i) => c.kind === "date" ? [i] : []), named = this.line.ref(mark, "col")?.cols.filter((c) => dates.includes(c));
    if (mark && !named?.length) return null;
    let from = named?.length ? named : dates;
    if (from.length > 1) {
      // "Orders by month" is about the order date, not the ship date; and one called just "Date" is the date.
      const said = new Set(this.line.raws.flatMap((r) => plain(r).map(single))), names = (c: number): string[] => splitName(this.sheet.columns[c].name).map(single).filter((w) => !/^(date|day|time|on|at)$/.test(w));
      // "Shipped in March" is the ship date, or at least may be.
      const own = from.filter((c) => names(c).some((w) => [...said].some((x) => x === w || (w.length > 2 && x.startsWith(w)))));
      const main = from.filter((c) => !names(c).some((w) => /^(ship|shipped|shipping|due|delivery|delivered|end|ended|expiry|expires|updated|modified|birth|birthday|return|returned|closed|paid|completed)$/.test(w)));
      if (own.length === 1) {
        from = own;
        // "Shipped" may have been the status all the while.
        if (this.line.marks.some((m, i) => m[0] === "V" && plain(this.line.raws[i]).some((x) => names(own[0]).some((w) => x.startsWith(w))))) this.doubt = true;
      } else if (!own.length && main.length === 1) from = main;
    }
    if (from.length > 1) this.doubt = true;
    return from[0] ?? null;
  }

  private whens(): void {
    const { line } = this, T = "(T\\d+)", lead = "(?:(?:where|with|only) )?(?:the )?";
    // "Except March" is a span with a hole in it, which a question cannot hold.
    if (line.has(`(?:not|except|without|outside|apart|other)(?: (?:in|for|on|from|than|the|of))* T\\d+`)) { this.doubt = true; return; }
    const during = (at: number, beside: string, use: (col: number) => { from?: number; to?: number; doubt: boolean } | null): string | null => {
      // "Orders before 2026": the orders are what is asked for, and only the dates are a condition.
      if (line.ref(beside, "col")?.part) return null;
      const c = beside || undefined, year = this.yearColumn(), col = this.dateColumn(c);
      if (col === null) {
        // A table with a column of years and no dates: "since 2024" is about that column.
        if (year === null || (c && !line.ref(c, "col")?.cols.includes(year))) return null;
        const span = use(-1);
        if (!span) return null;
        const y = (ms: number | undefined): number | undefined => ms === undefined ? undefined : new Date(ms).getUTCFullYear();
        if ((span.from !== undefined && span.from !== monthStart(y(span.from) ?? 0, 0)) || (span.to !== undefined && span.to + 1 !== monthStart((y(span.to) ?? 0) + 1, 0))) return null;
        return this.where(at, { column: year, is: "between", ...(span.from !== undefined ? { from: y(span.from) } : {}), ...(span.to !== undefined ? { to: y(span.to) } : {}) });
      }
      const span = use(col);
      if (!span) return null;
      if (span.doubt) this.doubt = true;
      return this.where(at, { column: col, is: "between", ...(span.from !== undefined ? { from: span.from } : {}), ...(span.to !== undefined ? { to: span.to } : {}) });
    };
    const get = (mark: string, col: number, after?: number): { from: number; to: number; doubt: boolean } | null => {
      const t = line.ref(mark, "time");
      if (!t || (col < 0 && !("from" in t.span))) return null;
      return placed(this.sheet, Math.max(col, 0), t.span, this.today, after);
    };
    // With the column they are about beside them, then on their own.
    for (const pre of [`${lead}(C\\d+) (?:is )?(?:only )?`, `${lead}()(?:only )?`]) {
      line.take(`${pre}(?:between ${T} and|from ${T} (?:to|until|and|-)|${T} (?:to|until|-)) ${T}`, (m, at) => during(at, m[1], (col) => {
        const a = get(m[2] ?? m[3] ?? m[4], col), b = a && get(m[5], col, a.from);
        return a && b && b.to >= a.from ? { from: a.from, to: b.to, doubt: a.doubt || b.doubt } : null;
      }));
      line.take(`${pre}(?:since|from|starting(?: from| in| on)?) ${T}(?: (?:on|onwards?|onward))?`, (m, at) => /^\S*from/.test(m[0]) && !/ on(wards?)?$/.test(m[0]) && !/since|starting/.test(m[0])
        ? during(at, m[1], (col) => get(m[2], col))
        : during(at, m[1], (col) => { const t = get(m[2], col); return t && { from: t.from, doubt: t.doubt }; }));
      line.take(`${pre}after ${T}`, (m, at) => during(at, m[1], (col) => { const t = get(m[2], col); return t && { from: t.to + 1, doubt: t.doubt }; }));
      line.take(`${pre}before ${T}`, (m, at) => during(at, m[1], (col) => { const t = get(m[2], col); return t && { to: t.from - 1, doubt: t.doubt }; }));
      line.take(`${pre}(until|up to|by|through)(?: the)?(?: end of)? ${T}`, (m, at) => { if (m[2] === "by") this.doubt = true; return during(at, m[1], (col) => { const t = get(m[3], col); return t && { to: t.to, doubt: t.doubt }; }); });
      line.take(`${pre}(?:(?:in|on|during|for|of|within|over|at|from) )*(?:the )?(?:(?:month|week|year|quarter) (?:of )?)?${T}((?: (?:,|or|and|, and|, or|versus|to|with)(?: in| for)? T\\d+)*)`, (m, at) => during(at, m[1], (col) => {
        const spans = [m[2], ...(m[3].match(/T\d+/g) ?? [])].map((t) => get(t, col));
        if (spans.some((s) => !s)) return null;
        const list = (spans as { from: number; to: number; doubt: boolean }[]).sort((a, b) => a.from - b.from);
        // Two months that touch are one span; two that do not cannot be asked for together.
        for (let i = 1; i < list.length; i++) if (list[i].from !== list[i - 1].to + 1) return null;
        const unit = line.ref(m[2], "time")?.span.unit;
        if (list.length > 1 && unit && (line.has("compare") || /versus/.test(m[3])) && !this.by && col >= 0) { this.by = { column: col, every: unit }; line.take("compare", () => ";"); }
        return { from: list[0].from, to: list[list.length - 1].to, doubt: list.some((s) => s.doubt) };
      }));
    }
  }

  // ------------------------------------------------------------------------------------------------ conditions

  private where(at: number, filter: Filter): string { this.only.push({ at, filter }); return "F"; }
  private kind(col: number): string { return this.sheet.columns[col].kind; }
  /** The one column a mark means here. In doubt when several would do. */
  private col(mark: string | undefined, will: (col: number) => boolean = () => true): number | null {
    const ref = this.line.ref(mark, "col"), cols = ref?.cols.filter(will) ?? [];
    if (!ref || !cols.length) return null;
    if (cols.length > 1 || ref.doubt) this.doubt = true;
    return cols[0];
  }
  /** The words a yes/no column writes its answers in. */
  private yesno(col: number, yes: boolean): string {
    const { key, state } = keysOf(this.sheet, col);
    for (let r = 0; r < this.sheet.rows; r++) if (state[r] === NUMBER && key[r] === (yes ? 1 : 0)) return this.sheet.text(r, col).trim();
    return yes ? "Yes" : "No";
  }

  /** What is said of a column that is named: "status is open", "amount over 500", "no category", "what contains lunch". */
  private conditions(): void {
    const { line } = this, C = "(C\\d+)", N = "(N\\d+)", V = "(V\\d+)", intro = "(?:(?:where|only|with|whose|if|when|that|which|and) )?(?:the )?";
    // Dollars after a number say what kind of number it is, and no more.
    line.take(`${N} (?:dollars?|euros?|pounds?|rupees?|yen|usd|eur|gbp|inr|cents?)`, (m) => m[1]);
    // "Average order total" is a total; "order" only says of what.
    line.take(`${C} (?=C\\d+ )`, (m) => { const ref = line.ref(m[1], "col"), next = line.ref(this.next(m[1]), "col"); return ref?.part && next?.cols.some((i) => this.kind(i) === "number") ? ";" : null; });
    line.take(`${C} (?:value|amount|worth)`, (m) => line.ref(m[1], "col")?.part ? "amount" : null);
    line.take(`${N} percent`, (m) => { const n = line.ref(m[1], "number"); return n && line.mark({ ...n, percent: true }); });

    line.take(`${intro}${C} (not )?(?:do(?:es)? (not )?)?(?:contains|has|with|says?)(?: the word)? (Q\\d+|V\\d+|\\p{L}+)`, (m, at) => {
      const col = this.line.ref(m[1], "col"), text = line.ref(m[4], "quote")?.text ?? line.ref(m[4], "value")?.has ?? (line.ref(m[4], "value") ? line.raws[line.marks.indexOf(m[4])] : /^\p{Ll}/u.test(m[4]) && !COMMON.has(m[4]) ? m[4] : undefined);
      if (m[2] || m[3] || !text || !col) return null;
      // "People who had lunch" are not people called Lunch.
      if (/ (has|with) /.test(m[0]) && m[4][0] !== "Q") return null;
      const c = this.col(m[1]);
      if (c === null) return null;
      this.partOfWords(c, text, m[4][0] === "Q");
      return this.where(at, { column: c, is: "has", text });
    });
    line.take(`(?:with |has )?(Q\\d+) in (?:the )?${C}`, (m, at) => { const q = line.ref(m[1], "quote"), c = this.col(m[2]); return q && c !== null ? this.where(at, { column: c, is: "has", text: q.text }) : null; });
    line.take(`(?:with |contains |that |which )*(Q\\d+)`, (m, at) => {
      const text = line.ref(m[1], "quote")?.text ?? "", cols = this.sheet.columns.flatMap((c, i) => c.kind === "text" && valueInside(this.sheet, i, text) ? [i] : []);
      if (cols.length !== 1) return null;
      return this.where(at, { column: cols[0], is: "has", text });
    });
    line.take(`contains ${V}`, (m, at) => {
      const v = line.ref(m[1], "value");
      if (v?.hits.length !== 1) return null;
      const { col, value } = v.hits[0], text = v.has ?? value;
      this.partOfWords(col, text);
      return this.where(at, { column: col, is: "has", text });
    });

    // Its column beside it settles which value is meant.
    line.take(`${intro}${C} (?:is )?(not |except )?(?:is )?(?:in |for )?${V}((?: (?:,|or|and|, or|, and) V\\d+)*)`, (m, at) => {
      const col = line.ref(m[1], "col"), hits = [m[3], ...(m[4].match(/V\d+/g) ?? [])].map((v) => ({ v, hit: line.ref(v, "value")?.hits.find((h) => col?.cols.includes(h.col)) }));
      const c = hits[0].hit?.col;
      if (c === undefined || hits.some((h) => h.hit?.col !== c)) return null;
      // "By country, excluding France" still asks for the countries.
      if (m[2] && /^(by|per|which|what|across)$/.test(this.beforeAny(at))) return null;
      return this.values(at, c, hits.map((h) => h.v), !!m[2]);
    });
    line.take(`${intro}(?:in |for )?(?:the )?(V\\d+(?: (?:,|or|and|, or|, and) V\\d+)*) ${C}`, (m, at) => {
      const c = line.ref(m[2], "col"), marks = m[1].match(/V\d+/g) ?? [], col = line.ref(marks[0], "value")?.hits.find((h) => c?.cols.includes(h.col))?.col;
      if (col === undefined || !marks.every((v) => line.ref(v, "value")?.hits.some((h) => h.col === col))) return null;
      return /^(over|under|more|less|between)$/.test(this.next(m[2])) ? null : this.values(at, col, marks, false);
    });

    line.take(`${intro}${C} (?:is )?(not )?(yes|no|true|false)`, (m, at) => {
      const c = line.ref(m[1], "col")?.cols.find((i) => this.kind(i) === "yesno");
      return c === undefined ? null : this.where(at, { column: c, is: "any", values: [this.yesno(c, /yes|true/.test(m[3]) !== !!m[2])] });
    });
    line.take(`${intro}${C} is (not )?(empty|filled(?: in)?|given|set)`, (m, at) => { const c = this.col(m[1]); return c === null ? null : this.where(at, { column: c, is: (m[3] === "empty") !== !!m[2] ? "empty" : "filled" }); });
    line.take(`not (?:has|with)(?: (?:a|an|any))? ${C}`, (m, at) => { const c = this.col(m[1], (i) => this.kind(i) !== "yesno"); return c === null ? null : this.where(at, { column: c, is: "empty" }); });
    line.take(`(?:(?:with|has) )?(no|without|not|empty|un|except)(?: (?:a|an|any|the))? ${C}`, (m, at) => {
      const ref = line.ref(m[2], "col"), yesno = ref?.cols.find((i) => this.kind(i) === "yesno");
      if (yesno !== undefined && m[1] !== "empty") return this.where(at, { column: yesno, is: "any", values: [this.yesno(yesno, false)] });
      if (/^(not|un|except)$/.test(m[1])) return null;
      const c = this.col(m[2]);
      return c === null ? null : this.where(at, { column: c, is: "empty" });
    });
    line.take(`(?:with|has) (?:a|an|any|some) ${C}(?! (?:over|under|more|less|between|of|is|atleast|atmost|N\\d+))`, (m, at) => {
      const c = this.col(m[1], (i) => this.kind(i) !== "yesno");
      return c === null ? null : this.where(at, { column: c, is: "filled" });
    });
    // "Unpaid", where a column says whether it is paid.
    line.take("un(\\p{Ll}{3,})", (m, at) => {
      const c = namedInPart(this.sheet, [m[1]]).filter((i) => this.kind(i) === "yesno");
      return c.length === 1 ? this.where(at, { column: c[0], is: "any", values: [this.yesno(c[0], false)] }) : null;
    });

    this.limitPatterns((cmp) => [`${intro}${C} (?:is )?(?:of )?${cmp}`, `${intro}${cmp} ${C}`]);
  }
  /** "Tea" is also in "team" and "steak". Unless it was put in quotation marks, finding those is not what was meant. */
  private partOfWords(col: number, text: string, quoted = false): void {
    const { folds } = wordsOf(this.sheet, col), t = text.toLowerCase();
    if (!folds.some((f) => f.includes(t))) this.doubt = true;
    if (!quoted && folds.some((f) => f.includes(t) && !` ${plain(f).join(" ")} `.includes(` ${plain(t).join(" ")} `))) this.doubt = true;
  }
  private next(mark: string): string { return this.line.marks[this.line.marks.indexOf(mark) + 1] ?? ""; }

  /** Limits on numbers. `shape` puts a column before or after the limit, or neither. */
  private limitPatterns(shape: (cmp: string) => string[]): void {
    const { line } = this, N = "(N\\d+)";
    const kinds: [string, (a: number, b: number, step: number) => { from?: number; to?: number }][] = [
      [`(?:between ${N} and|from ${N} to|${N} to) ${N}`, (a, b) => ({ from: a, to: b })],
      // "4 or 5" is one span when nothing can lie between them.
      [`${N} or ${N}`, (a, b) => Number.isInteger(a) && b === a + 1 ? { from: a, to: b } : {}],
      [`${N} (?:or|and) (?:more|over|up)`, (a) => ({ from: a })],
      [`${N} (?:or|and) (?:less|under)`, (a) => ({ to: a })],
      [`(?:atleast|from) ${N}`, (a) => ({ from: a })],
      [`(?:atmost|until) ${N}`, (a) => ({ to: a })],
      [`(?:over|more than) ${N}`, (a, _, step) => ({ from: Math.round((a + step) * 1e9) / 1e9 })],
      [`(?:under|less than|cheaper than) ${N}`, (a, _, step) => ({ to: Math.round((a - step) * 1e9) / 1e9 })],
      [`(?:exactly |to )*${N}`, (a) => ({ from: a, to: a })],
    ];
    for (const [cmp, limits] of kinds) for (const pattern of shape(cmp)) line.take(pattern, (m, at) => {
      const marks = m.slice(1).filter(Boolean), c = marks.find((x) => x[0] === "C"), ns = marks.filter((x) => x[0] === "N").map((x) => line.ref(x, "number"));
      const [a, b] = ns;
      if (!a || (ns.length > 1 && !b)) return null;
      const last = marks[marks.length - 1];
      if (last[0] === "N" && /^(to|-)$/.test(this.next(last))) return null;
      const percent = ns.some((n) => n?.percent), money = ns.some((n) => n?.money), bare = cmp.startsWith("(?:exactly");
      // "Top 5 categories" and "5 hours" are not "category is 5".
      if (bare && (!c || (!m[0].includes(`${c} `) && !/exactly/.test(m[0])) || /^(top|bottom|first|last|highest|lowest|most|fewest)$/.test(this.before(marks[1] ?? "")))) return null;
      let col: number | null;
      if (c) {
        col = this.col(c, (i) => this.kind(i) === "number");
        // More than ten of something is a count of rows, not a cell that holds over ten.
        if (col === null) return null;
      } else {
        if (/^(rows?|entries|records?|times?|days?|weeks?|months?|years?)$/.test(this.next(marks[marks.length - 1])) || new RegExp(`^(${ROWS})$`).test(this.next(marks[marks.length - 1]))) return null;
        // "At least 2 lunches" is a number of rows too.
        if (/^V/.test(this.next(marks[marks.length - 1]))) return null;
        const main = this.onlyFigure() ?? this.figure(money);
        if (!main) return null;
        // Without a sign on it, 5 may be dollars or pieces.
        if (!main.sure || (!money && this.sheet.columns.some((k, i) => i !== main.col && canAdd(k) && !isId(this.sheet, i)))) this.doubt = true;
        col = main.col;
      }
      const column = this.sheet.columns[col];
      if ((percent && !column.look.percent) || (money && column.look.percent)) this.doubt = true;
      const { from, to } = limits(a.n, b?.n ?? a.n, stepOf(this.sheet, col));
      if ((from === undefined && to === undefined) || (from !== undefined && to !== undefined && from > to)) return null;
      if (cmp.includes(` or (N`) && keysOf(this.sheet, col).digits !== 0) return null;
      // "Which people spent over 500" is about each person's sum, and "customers over 500" may be: only a plain "where" is about the rows.
      const said = line.raws.filter((_, i) => line.at[i] <= at).join(" ").toLowerCase();
      const opens = c ? this.beforeAny(at) : "";
      if (!/\b(where|only|whose|if)\b(?!.*\b(which|who|what)\b)/.test(`${said} ${m[0]}`) && !(c && opens === "for" && !this.which)) this.unsaidLimit = true;
      // "How many hours over 7": the hours past the seventh, or the rows with more than seven?
      if (/^(many|much)$/.test(opens) && !/^(where|only|with|that|which)/.test(m[0]) && !isLevel(this.sheet, col)) this.doubt = true;
      return this.where(at, { column: col, is: "between", ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) });
    });
  }
  private unsaidLimit = false;
  /** The mark before the one that stands at a place in what was typed. */
  private beforeAny(at: number): string { return this.line.marks[this.line.at.indexOf(at) - 1] ?? ""; }
  private before(mark: string): string { return this.line.marks[this.line.marks.indexOf(mark) - 1] ?? ""; }
  private limits(): void { this.limitPatterns((cmp) => [`(?:(?:where|only|with|that|which) )?(?:is |costs? |cost |of )?${cmp}`]); }

  /** Conditions on what a column says. Several values of one column are "or", whichever word stood between them. */
  private values(at: number, col: number, marks: string[], not: boolean): string {
    const refs = marks.map((m) => this.line.ref(m, "value"));
    if (refs.some((r) => r?.doubt)) this.doubt = true;
    const part = refs.find((r) => r?.has);
    if (part?.has) {
      // Part of a word, together with others or turned round, is more than one condition can say.
      if (refs.length > 1 || not) this.doubt = true;
      return this.where(at, { column: col, is: "has", text: part.has });
    }
    const values = [...new Set(refs.map((r) => (r?.hits.find((h) => h.col === col) ?? r?.hits[0])?.value ?? ""))];
    const same = this.only.find((o) => o.filter.column === col && o.filter.is === (not ? "none" : "any"));
    if (same && (same.filter.is === "any" || same.filter.is === "none")) {
      // "Lin on lunch and Sam on the train" are two questions: together they would also count Sam's lunch.
      this.doubt = true; same.filter.values = [...new Set([...same.filter.values, ...values])]; return "F"; }
    return this.where(at, { column: col, is: not ? "none" : "any", values });
  }

  private whichValues(): void {
    const { line } = this, V = "V\\d+";
    const pick = (marks: string[], not: boolean, at: number): string | null => {
      const refs = marks.map((m) => line.ref(m, "value")).filter((r) => r !== null);
      // One column that every one of them is in; several such columns are a doubt.
      const cols = refs[0]?.hits.map((h) => h.col).filter((c) => refs.every((r) => r.hits.some((h) => h.col === c))) ?? [];
      if (!cols.length) return null;
      const already = cols.filter((c) => this.only.some((o) => o.filter.column === c));
      if (new Set(cols).size > 1) this.doubt = true;
      return this.values(at, already[0] ?? cols[0], marks, not);
    };
    const run = `(${V}(?: (?:,|or|and|, or|, and|nor|versus|plus) (?:for |in |the |by )*${V})*)`;
    const all = (s: string): string[] => s.match(/V\d+/g) ?? [];
    line.take(`(?:but )?(?:is |do |did |was )?(?:not|except|without|excluding|other than|apart from|leaving out|no)(?: (?:in|from|by|for|on|the|is|with|at|to))* ${run}`, (m, at) => {
      const marks = all(m[1]);
      return pick(marks, true, at);
    });
    for (let guard = 0; guard < 2; guard++) line.take(run, (m, at) => {
      const marks = all(m[1]), whole = pick(marks, false, at);
      if (whole) return whole;
      if (/ or /.test(m[1])) return null;
      // "Lin, lunch": each in a column of its own.
      return marks.every((v) => pick([v], false, at)) ? "F" : null;
    });
    // "Lin or lunch" keeps rows that either is true of. A question only knows "and".
    if (line.has("F (?:, )?or(?: \\S+){0,2} F")) this.doubt = true;
  }

  // ------------------------------------------------------------------------------------------------ groups, tops and orders

  private groups(): void {
    const { line } = this, C = "(C\\d+)", N = "(N\\d+)", unit = `(${UNIT})`;
    const group = (mark: string | undefined): number | null => {
      const ref = line.ref(mark, "col");
      if (!ref) return null;
      const ids = ref.part ? ref.cols.filter((i) => isId(this.sheet, i) && this.kind(i) !== "date") : [];
      if (ids.length) return this.col(mark, (i) => ids.includes(i));
      const will = (i: number): boolean => { const c = this.sheet.columns[i]; return c.kind !== "number" || !(c.adds || c.look.percent); };
      return ref.cols.some(will) ? this.col(mark, will) : null;
    };
    const set = (column: number, every?: Every): boolean => { if (this.by) return this.by.column === column && this.by.every === every; this.by = { column, ...(every ? { every } : {}) }; return true; };
    const inSteps = (every: Every, mark?: string): boolean => { if (this.by) return false; const c = this.dateColumn(mark); return c !== null && set(c, every); };
    /** The date column that "month of Order date" names, if one follows. */
    const of = `(?:(?: of| in)?(?: the)? ${C})?`;

    // The order first: "highest first" must not be taken for "the highest".
    line.take(`(?:sorted |ordered |in |from |with )*(?:the )?(highest|most|top|more|biggest|lowest|fewest|less|latest|earliest) (?:ones )?first`, (m) => {
      const w = m[1];
      this.sorted = /highest|most|top|more/.test(w) ? "most" : /lowest|fewest|less/.test(w) ? "least" : w as "latest";
      return ";";
    });
    line.take(`(?:the )?first ${N} only`, (m) => this.few(m[1]));

    const T = `(?:the )?(?:(top|bottom|highest|lowest|most|fewest) ${N}|${N} (highest|lowest|most|fewest|top|bottom))`;
    line.take(`${T}(?: (?:C\\d+ )?${unit})`, (m) => { const least = /bottom|lowest|fewest/.test(m[1] ?? m[4]); if (!inSteps(unitOf(m[5]))) return null; this.few(m[2] ?? m[3]); this.order = least ? "least" : "most"; return ";"; });
    line.take(`${T}(?: ${C})?`, (m) => {
      const word = m[1] ?? m[4], after = this.next(m[5] ?? m[2] ?? word);
      if (m[5]) { const c = group(m[5]); if (c === null || !set(c)) return null; }
      // "The 5 biggest orders" are rows to look at, not groups.
      else if (new RegExp(`^(${ROWS})$`).test(after)) return null;
      this.few(m[2] ?? m[3]);
      this.order = /bottom|lowest|fewest/.test(word) ? "least" : "most";
      return ";";
    });
    line.take(`(?:the )?top ${C}`, (m) => { const c = group(m[1]); if (c === null || !set(c)) return null; this.order = "most"; return ";"; });

    // "The top people by number of orders": the figure, not another group.
    line.take("by (?=(?:the )?(?:total|average|median|number|count|how)\\b)(the|total|average|median|number|count|how)", (m) => { if (!this.by) return null; this.order ??= "most"; return m[1] === "the" ? ";" : m[1]; });

    // "Which 3 people spent the most", "the three teams with the lowest hours".
    line.take(`(?:which |what |the )?${N} ${C}(?= (?:.* )?(?:${MOST}|${LEAST}) )`, (m) => { const c = group(m[2]); if (c === null || this.by || !this.few(m[1])) return null; set(c); this.which = true; return ";"; });
    // "The team with the most hours" asks which team.
    const sized = `(?: (?:with|that|which|has|is))+(?= (?:the )?(?:${MOST}|${LEAST}) )`;
    if (!line.has("which C\\d+")) {
      line.take(`(?:the )?${C}${sized}`, (m) => { const c = group(m[1]); if (c === null || !set(c)) return null; this.which = true; return ";"; });
      line.take(`(?:the )?${unit}${sized}`, (m) => { if (!inSteps(unitOf(m[1]))) return null; this.which = true; return ";"; });
    }
    line.take(`(?:which|what) (?:of (?:the )?)?${C}`, (m) => { const c = group(m[1]); if (c === null || !set(c)) return null; this.which = true; return ";"; });
    line.take(`(?:which|what) ${unit}${of}`, (m) => { if (!inSteps(unitOf(m[1]), m[2])) return null; this.which = true; return ";"; });

    const by = "(?:(?:split|grouped|group|broken down|breakdown|broken) )?(?:(?:for|in|of|from|on|with) )?(?:by|per|across)(?: (?:by|per|all|the|different|of))*";
    line.take(`${by} ${unit}${of}`, (m) => {
      const mean = m[2] ? line.ref(m[2], "col")?.cols.some((c) => this.kind(c) === "date") : false;
      if (m[2] && !mean) return null;
      return inSteps(unitOf(m[1]), m[2]) ? ";" : null;
    });
    line.take(`${by} ${C}(?: by| per)? ${unit}`, (m) => { const c = line.ref(m[1], "col"); return c?.cols.some((i) => this.kind(i) === "date") && inSteps(unitOf(m[2]), m[1]) ? ";" : null; });
    line.take(`${by} ${C}`, (m) => {
      const c = group(m[1]);
      if (c !== null) return set(c) ? ";" : null;
      if (this.size) return null;
      this.size = m[1];
      return ";";
    });
    line.take(`(${Object.keys(EVERY).join("|")})`, (m) => { if (line.has("average|median")) this.doubt = true; return inSteps(EVERY[m[1]]) ? ";" : null; });
    line.take("(?:over time|day by day|week by week|month by month|year by year)", (m) => { const c = this.by ? null : this.dateColumn(); if (c === null) return null; const u = /^(day|week|month|year) /.exec(m[0]); set(c, u ? u[1] as Every : undefined); return ";"; });
  }
  private size: string | null = null;
  /** "By amount", once it is known what the groups are: what they are to be judged by, or else the groups themselves. */
  private bySize(): void {
    const { line, size } = this, c = size && this.col(size, (i) => this.kind(i) === "number");
    if (!size || c === null || c === "") return;
    if (!this.by) { this.by = { column: c }; if (!line.has("(?:how many|count|number|total|average|median|C\\d+)")) this.doubt = true; }
    else if (line.has("total|average|median")) { line.push(size, ""); }
    else if (line.has("highest|lowest|count|number|how|different")) this.doubt = true;
    else this.sized(c);
  }
  private which = false;
  private sorted: "most" | "least" | "own" | "latest" | "earliest" | null = null;
  private few(mark: string): string | null { const n = this.line.ref(mark, "number")?.n; if (n === undefined || this.top !== undefined || !Number.isInteger(n) || n < 1) return null; this.top = n; return ";"; }
  /** "Top 5 people by amount": the most of something is its sum, unless adding it up says nothing. */
  private sized(col: number): void {
    const c = this.sheet.columns[col];
    if (!canAdd(c) && !canAverage(c)) { this.doubt = true; return; }
    if (!canAdd(c) || isLevel(this.sheet, col)) this.doubt = true;
    this.measure = { of: canAdd(c) && !isLevel(this.sheet, col) ? "sum" : "average", column: col };
    this.order ??= "most";
  }

  /** "Which person had the most hours", "who spent the least", "the most common status". */
  private sizes(): void {
    const { line } = this, C = "(C\\d+)", lead = "(?:(?:has|is|with|in|made|gets?|did|do|we|i) )*(?:the )?", dir = (w: string): "most" | "least" => new RegExp(`^(${LEAST})$`).test(w) ? "least" : "most";
    line.take(`${lead}(?:most|top) (?:common|frequent|popular|often)(?: ${C})?`, (m) => {
      if (m[1]) { const c = this.col(m[1], (i) => this.kind(i) !== "number"); if (c === null || (this.by && this.by.column !== c)) return null; this.by ??= { column: c }; }
      if (!this.by) return null;
      this.measure = { of: "rows" }; this.order = "most";
      return ";";
    });
    if (!this.by || !(this.which || this.order === undefined)) return;
    if (!this.which && !line.has(`(?:${MOST}|${LEAST}) `)) return;
    if (!this.which) return;
    const spend = (w: string): string | null => {
      const f = this.figure(true, true);
      if (!f) return null;
      if (!f.sure) this.doubt = true;
      this.measure = { of: "sum", column: f.col }; this.order = dir(w);
      return ";";
    };
    line.take(`${lead}(${MOST}|${LEAST}) (?:number of |amount of )?different ${C}`, (m) => { const c = this.col(m[2]); if (c === null) return null; this.measure = { of: "different", column: c }; this.order = dir(m[1]); return ";"; });
    line.take(`${lead}(highest|lowest|most|fewest) (?=(?:average|median|total)\\b)(average|median|total)`, (m) => { this.order = dir(m[1]); return m[2]; });
    line.take(`${lead}(most|fewest|highest|lowest) (?:(?:number|count) of |in )?${C}`, (m) => {
      const ref = line.ref(m[2], "col"), sums = ref?.cols.filter((i) => canAdd(this.sheet.columns[i]) && !isId(this.sheet, i)) ?? [];
      const many = / (number|count) of /.test(m[0]);
      if (!many && sums.length) {
        const c = this.col(m[2], (i) => sums.includes(i));
        if (c === null) return null;
        const level = isLevel(this.sheet, c);
        // "The highest amount" may be its largest cell or its largest sum; "the most hours" can only be a sum, and "the highest price" a cell.
        if (level ? /most|fewest/.test(m[1]) : /highest|lowest/.test(m[1])) this.doubt = true;
        this.measure = level && /highest|lowest/.test(m[1]) ? { of: m[1] as "highest", column: c } : { of: "sum", column: c };
      } else if (!many && ref?.cols.every((i) => this.kind(i) === "number" && !isId(this.sheet, i))) {
        const c = this.col(m[2]);
        if (c === null || /most|fewest/.test(m[1])) return null;
        this.measure = { of: m[1] as "highest", column: c };
      } else {
        const counted = this.counted(m[2]);
        if (!counted) return null;
        this.measure = counted;
      }
      this.order = dir(m[1]);
      return ";";
    });
    line.take(`${lead}(most|fewest|highest|lowest) (?:(?:number|count) of )?(${ROWS})`, (m) => {
      this.measure = { of: "rows" }; this.order = dir(m[1]);
      if (!this.rowsAre(m[2]) || /highest|lowest/.test(m[1])) this.doubt = true;
      return ";";
    });
    // "The most lunches", with an s, are counted. "The most food" may be money.
    line.take(`${lead}(most|fewest) (V\\d+)`, (m) => {
      if (this.measure) return null;
      const raw = line.raws[line.marks.indexOf(m[2])].toLowerCase(), hit = line.ref(m[2], "value")?.hits[0];
      this.measure = { of: "rows" }; this.order = dir(m[1]);
      if (!raw.endsWith("s") || hit?.value.toLowerCase().endsWith("s")) this.doubt = true;
      return m[2];
    });
    line.take(`${lead}(${MOST}|${LEAST}) (?:${SPEND})`, (m) => this.measure ? null : spend(m[1]));
    line.take(`(?:${SPEND})(?: us)?(?: the)? (most|fewest)(?: (?:on|money|overall))?`, (m) => this.measure ? null : spend(m[1]));
    line.take(`${lead}(most|fewest) work`, () => null);
  }

  /** What "how many orders" counts: the different order numbers when lines share one, else the rows. */
  private counted(mark: string): Measure | null {
    const { sheet } = this, ref = this.line.ref(mark, "col");
    if (!ref) return null;
    // First and last names say who somebody is only together: such a table has a row for each.
    const parts = ref.cols.filter((i) => isWho(sheet, i) && /\b(first|last|sur|given|family)[ _-]?names?\b/i.test(sheet.columns[i].name));
    if (parts.length > 1) {
      const whole = new Set(Array.from({ length: sheet.rows }, (_, r) => parts.map((i) => sheet.text(r, i).trim().toLowerCase()).join("\n")));
      if (whole.size < sheet.rows) this.doubt = true;
      return { of: "rows" };
    }
    const ids = ref.cols.filter((i) => isId(sheet, i) && this.kind(i) !== "date"), things = ref.cols.filter((i) => this.kind(i) === "text" && !ids.includes(i));
    const pool = ref.part && !ids.length ? [] : ids.length ? ids : things;
    if (!pool.length) return ref.part ? { of: "rows" } : null;
    if (pool.length > 1 || ref.doubt) this.doubt = true;
    const column = pool[0], { different, filled } = spread(sheet, column);
    return filled === sheet.rows && different === sheet.rows ? { of: "rows" } : { of: "different", column };
  }
  /** Whether the table shows some sign that its rows are these. */
  private rowsAre(word: string): boolean {
    const w = single(word);
    if (ROW.has(w)) return true;
    if (this.sheet.columns.some((c) => splitName(c.name).map(single).includes(w))) return true;
    if (w === "contact") return this.sheet.columns.some((c) => splitName(c.name).some((x) => /^(e|email|mail|phone|mobile)$/.test(x)));
    return MONEY_ROW.has(w) && this.sheet.columns.some((_, i) => isMoneyColumn(this.sheet, i));
  }

  /** The one column of figures, when a table has no other. */
  private onlyFigure(): { col: number; sure: boolean } | null {
    const all = this.sheet.columns.flatMap((c, i) => canAverage(c) && !isId(this.sheet, i) ? [i] : []);
    return all.length === 1 ? { col: all[0], sure: true } : null;
  }
  /** The figure a table is mostly about, for "how much". `sure` when no other column could be meant. */
  private figure(money: boolean, spending = false): { col: number; sure: boolean } | null {
    const { sheet } = this, name = (i: number, words: RegExp): boolean => splitName(sheet.columns[i].name).some((w) => words.test(single(w)));
    const sums = sheet.columns.flatMap((c, i) => canAdd(c) && !isId(sheet, i) && !isLevel(sheet, i) ? [i] : []), rich = sums.filter((i) => isMoneyColumn(sheet, i));
    let pool = rich.length ? rich : money ? [] : sums;
    if (!pool.length) { const levels = sheet.columns.flatMap((c, i) => canAdd(c) && !isId(sheet, i) && (!money || isMoneyColumn(sheet, i)) ? [i] : []); return levels.length ? { col: levels[0], sure: false } : sums.length ? { col: sums[0], sure: false } : null; }
    if (spending) { const out = pool.filter((i) => name(i, /^(out|spent|spend|spending|debit|withdrawal|paid|cost|expense)$/)); if (out.length) pool = out; }
    // The parts a total is made of are not what "how much" asks for.
    const full = pool.filter((i) => !name(i, /^(tax|vat|shipping|tip|fee|discount|subtotal|net)$/));
    if (full.length) pool = full;
    const total = pool.filter((i) => name(i, /^total$/));
    if (total.length === 1 && pool.length > 1 && pool.every((i) => i === total[0] || name(i, /^(price|cost|amount)$/))) pool = total;
    const col = pool[0], { key } = keysOf(sheet, col);
    // Money in and money out in one column: adding them up is a balance, not what was spent.
    const both = spending && once(sheet, `both:${col}`, () => key.some((n) => n > 0) && key.some((n) => n < 0));
    return { col, sure: pool.length === 1 && !both };
  }

  // ------------------------------------------------------------------------------------------------ the figure

  /** "Compare Lin and Sam": the values become the groups. */
  private comparisons(): void {
    const { line } = this, V = "V\\d+";
    if (!line.has("compare|versus")) return;
    line.take(`(?:between |for |of |in )*(${V}(?: (?:,|and|, and|with|to|versus|or) (?:the |for |in )*${V})+)`, (m, at) => {
      const marks = m[1].match(/V\d+/g) ?? [], refs = marks.map((v) => line.ref(v, "value"));
      const cols = refs[0]?.hits.map((h) => h.col).filter((c) => refs.every((r) => r?.hits.some((h) => h.col === c))) ?? [];
      if (!cols.length || (this.by && this.by.column !== cols[0])) return null;
      if (cols.length > 1) this.doubt = true;
      this.by ??= { column: cols[0] };
      line.take("compare", () => ";");
      return this.values(at, cols[0], marks, false);
    });
    if (this.by) line.take("compare", () => ";");
    // "Compare people by hours", "compare categories".
    if (!this.by) line.take("compare (?:the )?(C\\d+)", (m) => { const c = this.col(m[1], (i) => this.kind(i) !== "number"); if (c === null) return null; this.by = { column: c }; return ";"; });
  }

  private measures(): void {
    const { line } = this, C = "(C\\d+)";
    if (this.measure) { if (this.measure.of === "sum") line.take("(?:how much|total)", () => ";"); if (this.measure.of === "rows") line.take("how many", () => ";"); return; }
    const main = (money: boolean, spending = false): number | null => { const f = this.figure(money, spending); if (f && !f.sure) this.doubt = true; return f?.col ?? null; };
    const has = (): boolean => this.measure !== null;

    line.take(`(?:(?:how many|count|number of|the) )*different (?:values? (?:of|in) )?(?:the )?${C}(?: is there)?`, (m) => { if (has()) return null; const c = this.col(m[1]); if (c === null) return null; this.measure = { of: "different", column: c }; return ";"; });

    // Averages. "Average orders per customer" is an average of counts, and "average spending per month" one of sums: neither can be asked.
    for (const of of ["average", "median"] as const) line.take(`(?:how much |on )?${of}(?: value)?${LED}(?: (${ROWS}|${SPEND}|amount|number|count)(?: of)?)?(?:${LED} ${C})?(?! (?:${ROWS}|number|count) )|${C}(?: on)? ${of}`, (m) => {
      if (has()) return null;
      if (/^(number|count)$/.test(m[1] ?? "")) return null;
      const mark = m[2] ?? m[3];
      if (m[1] && !mark && !SPENDING.has(m[1]) && !this.rowsAre(m[1])) return null;
      // "Average order" is an amount; "average orders" may be how many.
      if (m[1] && !mark && /s$/.test(m[1]) && ROW_OF.has(single(m[1]))) this.doubt = true;
      const c = mark ? this.col(mark, (i) => canAverage(this.sheet.columns[i])) : this.onlyFigure()?.col ?? main(!!m[1] && SPENDING.has(m[1]), !!m[1] && SPENDING.has(m[1]));
      if (c === null) return null;
      if (this.by?.every && of === "average" && !isLevel(this.sheet, c)) this.doubt = true;
      // "Average per person" may be each person's average, or the average of what the people add up to.
      if (this.by && !mark) this.doubt = true;
      this.measure = { of: of === "average" ? "average" : "middle", column: c };
      return ";";
    });
    line.take("middle (?:value )?(?:of )?(?:the )?(C\\d+)", (m) => { if (has()) return null; const c = this.col(m[1], (i) => canAverage(this.sheet.columns[i])); if (c === null) return null; this.measure = { of: "middle", column: c }; return ";"; });

    // The largest cell, or the latest day.
    line.take(`(?:the )?(highest|lowest|fewest|most|latest|earliest|first|last) (?:value (?:of|in) )?(?:single |ever )?(?:the )?${C}`, (m) => {
      if (has()) return null;
      const timely = /latest|earliest|first|last/.test(m[1]), c = this.col(m[2], (i) => (this.kind(i) === "date") === timely && /number|date/.test(this.kind(i)));
      if (c === null || /most|fewest/.test(m[1])) return null;
      this.measure = { of: /highest|latest|last/.test(m[1]) ? "highest" : "lowest", column: c };
      return ";";
    });
    line.take(`(?:the )?(highest|lowest|most expensive|cheapest) (?:single |ever )?((?:F ?)+|${ROWS}|${SPEND}|amount)`, (m) => {
      if (has() || this.which) return null;
      const c = main(true, SPENDING.has(m[2]));
      if (c === null) return null;
      if (m[2] !== "amount" && m[2][0] !== "F" && !this.rowsAre(m[2]) && !SPENDING.has(m[2])) this.doubt = true;
      this.measure = { of: /lowest|cheapest/.test(m[1]) ? "lowest" : "highest", column: c };
      return ";";
    });
    line.take(`when (?:is |did )?(?=;)`, () => this.measure && "column" in this.measure && this.kind(this.measure.column) === "date" ? ";" : null);
    line.take(`when (?:is|did) (?:the )?(latest|earliest|first|last) (${ROWS}|C\\d+)`, (m) => {
      if (has()) return null;
      const c = this.dateColumn();
      if (c === null || (!line.ref(m[2], "col") && !this.rowsAre(m[2]))) return null;
      this.measure = { of: /latest|last/.test(m[1]) ? "highest" : "lowest", column: c };
      return ";";
    });

    // Counting. Hours are added up even when they are asked for as "how many".
    const many = "(?:(?:what is the |the )?(?:total )?(?:how many|how often|number(?: of)?|count(?: up)?(?: of)?|counting))(?: (?:the|all|total|of|different))*";
    line.take(`${many}(?: F)* ${C}`, (m) => {
      if (has()) return null;
      const ref = line.ref(m[1], "col"), sums = ref?.cols.filter((i) => canAdd(this.sheet.columns[i]) && !isId(this.sheet, i) && !isMoneyColumn(this.sheet, i)) ?? [];
      if (sums.length && !/count/.test(m[0])) { const c = this.col(m[1], (i) => sums.includes(i)); if (c === null) return null; this.measure = { of: "sum", column: c }; return ";"; }
      if (ref?.cols.some((i) => this.kind(i) === "yesno")) { this.measure = { of: "rows" }; return m[1]; }
      const counted = this.counted(m[1]);
      if (!counted) return null;
      if (/^count (?!of )/.test(m[0]) && counted.of === "different" && single(line.raws[line.marks.indexOf(m[1])].toLowerCase()) === line.raws[line.marks.indexOf(m[1])].toLowerCase()) this.doubt = true;
      // "Count the statuses" by status is the rows of each.
      this.measure = counted.of === "different" && this.by?.column === counted.column ? { of: "rows" } : counted;
      return ";";
    });
    line.take(`${many}(?: F)* (${ROWS})`, (m) => { if (has()) return null; if (!this.rowsAre(m[1])) this.doubt = true; this.measure = { of: "rows" }; return ";"; });
    line.take(`${many}(?: times?)?`, () => { if (has()) return null; this.measure = { of: "rows" }; return ";"; });

    const sum = (mark: string): string | null => {
      const ref = line.ref(mark, "col");
      if (has()) return null;
      if (!ref?.cols.some((i) => canAdd(this.sheet.columns[i]))) {
        // Percentages have no total. Their average is the nearest thing that means something.
        const c = this.col(mark, (i) => canAverage(this.sheet.columns[i]));
        if (c === null) return null;
        this.doubt = true;
        this.measure = { of: "average", column: c };
        return ";";
      }
      const c = this.col(mark, (i) => canAdd(this.sheet.columns[i]));
      if (c === null) return null;
      // "Total price" is seldom the prices of one piece added up.
      if (isLevel(this.sheet, c)) this.doubt = true;
      this.measure = { of: "sum", column: c };
      return ";";
    };
    // "The total value of stock" is no number of pieces.
    line.take(`total ${THE}(value|cost|amount|price|worth) ${THE}(C\\d+)`, (m) => { if (!line.ref(m[2], "col")?.cols.every((i) => isMoneyColumn(this.sheet, i))) this.doubt = true; return null; });
    line.take(`(?:add (?:up )?|total ${THE}(?:amount |value |cost )?(?:of )?${THE}|how much ${THE}(?:total )?(?:is )?${THE})${THE}${C}`, (m) => sum(m[1]));
    line.take(`${C} (?:in )?total`, (m) => sum(m[1]));
    line.take(`total ${THE}(?:number of )?${C}`, (m) => {
      const counted = has() ? null : this.counted(m[1]);
      if (!counted) return null;
      if (!/ number /.test(m[0])) this.doubt = true;
      this.measure = counted;
      return ";";
    });
    // "Total orders" are counted; "total sales" is money.
    line.take(`total ${THE}(?:number of )?(${ROWS})`, (m) => {
      if (has() || SPENDING.has(m[1]) || m[1] === "sales") return null;
      if (!this.rowsAre(m[1])) this.doubt = true;
      this.measure = { of: "rows" };
      return ";";
    });
    line.take(`(?:how much|total|add up)(?: ${THE}(?:in )?(total|sales|amount|money|value|${SPEND}))?`, (m) => {
      if (has()) return null;
      const spends = line.has(SPEND) || SPENDING.has(m[1] ?? ""), named = m[0].startsWith("how") ? [] : namedInFull(this.sheet, ["total"]).filter((i) => canAdd(this.sheet.columns[i]));
      // What something costs, and what is left, are other questions than what was spent.
      if (/^how much/.test(m[0]) && /\bhow (much|many) of (the|our|my|this|it|that|all)\b|\b(does|do) .*\bcosts?\b|\bhave\W*$|\bdo (i|we|you|they) have\b/.test(this.typed)) this.doubt = true;
      const c = named.length === 1 && !m[1] ? named[0] : main(spends || /^(sales|money)$/.test(m[1] ?? ""), spends);
      if (c === null) return null;
      this.measure = { of: "sum", column: c };
      return ";";
    });

    // No word for a figure, only its column: "amount by category", "Lin's hours".
    if (!has()) line.take(C, (m) => {
      const ref = line.ref(m[1], "col");
      if (has() || !ref?.cols.some((i) => this.kind(i) === "number")) return null;
      const c = this.col(m[1], (i) => canAverage(this.sheet.columns[i]));
      if (c === null) return null;
      const adds = canAdd(this.sheet.columns[c]) && !isLevel(this.sheet, c);
      // A single word may only have been typed to find it.
      if (!adds || (!this.by && !this.only.length)) this.doubt = true;
      this.measure = { of: adds ? "sum" : "average", column: c };
      return ";";
    });
    // "Spending by person", "expenses by month".
    if (this.by || this.only.length || line.has("compare")) line.take(`(${SPEND}|sales|revenue|turnover|amount|value)`, (m) => {
      if (has()) return null;
      const c = main(true, SPENDING.has(m[1]));
      if (c === null) return null;
      if (!SPENDING.has(m[1]) || !this.by || /^(buy|bought|purchases|payments|pay|paid)$/.test(m[1])) this.doubt = true;
      this.measure = { of: "sum", column: c };
      return ";";
    });
    // "Orders by month", "people by group": how many there are of them.
    if (this.by) line.take(C, (m) => {
      if (has()) return null;
      const ref = line.ref(m[1], "col"), counted = this.counted(m[1]);
      if (!counted) return null;
      if (!ref?.part && !ref?.cols.some((i) => isWho(this.sheet, i))) this.doubt = true;
      this.measure = counted;
      return ";";
    });
    if (!has() && (this.by || this.only.length)) line.take(`(${ROWS})`, (m) => { if (has()) return null; if (!this.rowsAre(m[1]) || !this.by) this.doubt = true; this.measure = { of: "rows" }; return ";"; });
  }

  // ------------------------------------------------------------------------------------------------ what is left

  private leftovers(): void {
    const { line, sheet } = this;
    // "Paid orders", "how many are present": a yes/no column named on its own is a yes.
    line.take("(?:(?:that|which|where|if|when|is|has|with) )*(C\\d+)", (m, at) => {
      const ref = line.ref(m[1], "col"), c = ref?.cols.find((i) => this.kind(i) === "yesno");
      if (c === undefined || this.by?.column === c) return null;
      // "How much was paid" may only be a way to ask how much.
      if (this.measure?.of === "sum" && SPENDING.has(line.raws[line.marks.indexOf(m[1])]?.toLowerCase())) this.doubt = true;
      return this.where(at, { column: c, is: "any", values: [this.yesno(c, true)] });
    });
    // "The total of open orders": the orders are the rows. So are the people in "the average age of remote people".
    if (this.measure) line.take("C\\d+", (m) => {
      const ref = line.ref(m[0], "col"), raw = single(line.raws[line.marks.indexOf(m[0])]?.toLowerCase() ?? "");
      return ref?.part || (this.measure?.of !== "rows" && this.measure?.of !== "different" && (PEOPLE.has(raw) || MEMBERS.has(raw)) && this.only.length) ? ";" : null;
    });
    // "Started since 2020", "due this week": the word that says which date.
    for (const { filter } of this.only) if (this.kind(filter.column) === "date") {
      const names = splitName(sheet.columns[filter.column].name).map(single).filter((w) => w.length > 2 && !/^(date|day|time)$/.test(w));
      line.take("\\p{Ll}{3,}", (m) => names.some((w) => m[0].startsWith(w)) ? ";" : null);
    }
    // The figure or the group named a second time.
    line.take("C\\d+", (m) => { const cols = line.ref(m[0], "col")?.cols ?? [], used = [this.by?.column, this.measure && "column" in this.measure ? this.measure.column : undefined]; return cols.length === 1 && used.includes(cols[0]) ? ";" : null; });

    const of = this.measure && "column" in this.measure ? this.measure.column : null, rich = sheet.columns.some((_, i) => isMoneyColumn(sheet, i)), counts = !this.measure || this.measure.of === "rows" || this.measure.of === "different", money = of !== null && !counts ? isMoneyColumn(sheet, of) : rich;
    if (this.by) line.take("(?:break|broken|split|breakdown)(?: down)?", () => ";");
    if (counts && rich) line.take("(?:ordered|purchased)", () => ";");
    if (this.measure && money) line.take(`(${SPEND}|money|amount)`, (m) => {
      // "How much was paid", in a table that says what is paid and what is not.
      if (namedInPart(sheet, [m[1]]).some((c) => this.kind(c) === "yesno")) this.doubt = true;
      return ";";
    });
    if (this.measure) line.take("(?:amount|value)(?: of)?", () => ";");
    const name = of === null ? [] : splitName(sheet.columns[of].name).map(single);
    if (this.measure?.of === "sum" || this.measure?.of === "average") line.take("(?:in |of |the )*total(?= (?!C))", () => this.measure?.of === "sum" ? ";" : null);
    if (this.measure?.of === "rows") line.take("in total", () => ";");
    for (const { filter } of this.only) name.push(...splitName(sheet.columns[filter.column].name).map(single));
    if (name.some((w) => /^(hour|hr|time|shift|day)$/.test(w))) line.take("(?:work|worked|working|put in|log|logged)", () => ";");
    if (name.some((w) => ALIKE.some((l) => l.includes("quantity") && l.includes(w)))) line.take("(?:sold|sell|ordered|buy|bought)", () => ";");
    if (this.measure?.of === "rows") {
      line.take(`(?:${ROWS}|times?)`, (m) => this.rowsAre(m[0]) || /^times?$/.test(m[0]) ? ";" : null);
    }
    line.take("(?:(?:that|which|who|what) )(?:(?:is|has|did|do|was) )*(?=F )F", () => "F");
    line.take("(?:where|by|only|with|but|and|per|not only) F", (m) => m[0].startsWith("per") || m[0].startsWith("not") ? null : "F");
    line.take("F (?:only|alone|or) F", (m) => { if (/ or /.test(m[0])) { this.doubt = true; return null; } return "F"; });
    line.take("how(?= (?:is|did|do) )", () => null);
    if (this.which) line.take("which", () => ";");
  }

  /** Whether a condition was typed in the plural: "chairs", where the cells say "Chair". */
  private manyOf(f: Filter): boolean {
    if (f.is !== "any") return false;
    const said = plain(this.typed);
    return f.values.some((v) => { const last = plain(v).pop() ?? ""; return !said.includes(last) && said.some((w) => single(w) === last); });
  }

  private done(typed: string): Reading {
    const { line, sheet } = this, missed = line.marks.flatMap((w, i) => QUIET.has(w) || w === "?" && !line.raws[i] ? [] : [line.raws[i]]).filter((w, i, all) => w && all.indexOf(w) === i);
    const understood = this.measure || this.by || this.only.length;
    if (!understood) return { question: null, sure: false, missed: missed.length ? missed : plain(typed) };
    if (!this.measure) {
      // Something has to be worked out: what the table is about, or how many rows there are. Either is a guess.
      this.doubt = true;
      const f = this.by && this.order ? this.figure(false) : null;
      this.measure = f ? { of: "sum", column: f.col } : { of: "rows" };
    }
    // "Paid" was said, in a table that knows what is paid, and has come to nothing.
    const said = plain(typed);
    sheet.columns.forEach((c, i) => { if (c.kind === "yesno" && this.by?.column !== i && !this.only.some((o) => o.filter.column === i) && splitName(c.name).every((w) => said.includes(w))) this.doubt = true; });
    // "Money in march": the column "Money in", or money, in March?
    if (this.torn) this.doubt = true;
    // "Money out and in": something was still to come.
    if (new RegExp(`(?:^| )(?:and|or|,)(?: (?!; |F )(?:${[...QUIET].filter((w) => /^\p{Ll}+$/u.test(w)).join("|")}))+ *$`, "u").test(line.marks.join(" ")) || /(?:^| )(?:and|or)$/.test(line.marks.join(" "))) this.doubt = true;
    if (this.unsaidLimit && (this.by || this.measure.of === "different")) this.doubt = true;
    const dated = this.by && this.kind(this.by.column) === "date", dates = this.measure.of !== "rows" && this.kind(this.measure.column) === "date";
    if (this.sorted === "latest" || this.sorted === "earliest") {
      if (dates) this.order = this.sorted === "latest" ? "most" : "least";
      else if (dated && this.sorted === "earliest") this.order = "own";
      else missed.push(`${this.sorted} first`);
    } else if (this.sorted) { if (this.by) this.order = this.sorted; else missed.push("first"); }
    // The first five of nothing.
    if (this.top !== undefined && !this.by) missed.push(`top ${this.top}`);
    // Chairs are pieces where a table knows how many pieces a row is.
    if (this.measure.of === "rows" && !/\b(rows?|lines?|entries|records|times|often)\b/.test(this.typed) && this.only.some((o) => o.filter.is === "any" && this.manyOf(o.filter))) {
      const pieces = sheet.columns.flatMap((_, i) => isPieces(sheet, i) ? [i] : []);
      if (pieces.length) { this.doubt = true; this.measure = { of: "sum", column: pieces[0] }; }
    }
    // In a table of money in and money out, spending is what went out.
    const out = outgoing(sheet);
    if (out && this.measure.of !== "rows" && this.measure.of !== "different" && this.measure.column !== out.col && said.some((w) => /^(spen[dt]|spending|costs?|paid|pay)$/.test(w)) && this.by?.column !== out.col && !this.only.some((o) => o.filter.column === out.col)) {
      if (said.some((w) => /^(costs?|paid|pay)$/.test(w))) this.doubt = true;
      this.only.push({ at: -1, filter: { column: out.col, is: "any", values: [out.value] } });
    }
    // "Over 10 and under 50" is one span.
    for (let i = 0; i < this.only.length; i++) for (let k = i + 1; k < this.only.length; k++) {
      const a = this.only[i].filter, b = this.only[k].filter;
      if (a.is !== "between" || b.is !== "between" || a.column !== b.column) continue;
      const [low, high] = a.from !== undefined && a.to === undefined ? [a, b] : [b, a];
      if (low.from === undefined || low.to !== undefined || high.to === undefined || high.from !== undefined || low.from > high.to) continue;
      this.only[i].filter = { column: a.column, is: "between", from: low.from, to: high.to };
      this.only.splice(k, 1);
      k--;
    }
    // The same column cannot be over 10 in one place and under 5 in another without someone having meant "or".
    const spans = this.only.filter((o) => o.filter.is === "between").map((o) => o.filter.column);
    if (new Set(spans).size < spans.length) this.doubt = true;

    const question = fits(sheet, {
      measure: this.measure, ...(this.by ? { by: this.by } : {}), only: this.only.sort((a, b) => a.at - b.at).map((o) => o.filter),
      ...(this.by && this.order ? { order: this.order } : {}), ...(this.by && this.top !== undefined ? { top: this.top } : {}),
    });
    return { question, sure: !!question && !this.doubt && !missed.length, missed };
  }
}

/** Whether a column has a cell with this text in it. */
const valueInside = (sheet: Sheet, col: number, text: string): boolean => {
  const t = text.toLowerCase();
  for (let r = 0; r < sheet.rows; r++) if (sheet.text(r, col).toLowerCase().includes(t)) return true;
  return false;
};
