// Plain words read into a work, by rules alone: "price times stock", "amount plus 18% tax", "'High' when amount is over 100, otherwise
// 'Low'". The words only fill the sentence in, where the person sees what was understood. What is not understood is said and never
// guessed at in silence; one step at a time, for this is no language of formulas. Pure.
import { NUMBERS, SAME } from "../ask/lexicon";
import { plain } from "../ask/line";
import { read as readQuestion } from "../ask/read";
import { misspelt, namedAlike, namedInFull, namedInPart } from "../ask/vocabulary";
import type { Kind, Sheet, Term, Test, Work } from "../types";
import { workWords, testFrom } from "./say";
import { capital, startWith } from "./start";
import { isCol } from "./terms";

export interface Asked {
  work: Work | null;
  /** The name that was typed with it: "Total = price times stock". */
  name?: string;
  /** False: the closest reading, to be looked at. */
  sure: boolean;
  /** One plain sentence for the person when there is something to say. */
  note?: string;
}
interface Found { work: Work; sure: boolean }

const no = (note: string): Asked => ({ work: null, sure: false, note });
class Said extends Error {}
const LONGEST = 300;
const ONE_STEP = "One step at a time. Add a column for the first part, then work out another one from it.";

// ---------------------------------------------------------------------------------------------- one side of a sum

const FRONT = /^(?:(?:the|a|an|each|every|its|their|my|our|column|value of|values of) )+/, BACK = /(?: (?:column|columns|field|for each row|in each row|per row|of each row|for every row))+$/;
/** Words that may stand after a percentage without meaning a column. */
const EXTRA = "tax|taxes|vat|gst|sales tax|discount|fee|fees|tip|commission|interest|markup|mark-up|margin|surcharge|service charge|service|deposit|extra|more|off";
const LESS = /\b(?:discount|off|rebate)\b/;
/** "1,250" and "1,00,000" are thousands; "12,50" is how much of Europe writes 12.50. */
const AMOUNT = /^([-−])?\s?(?:\p{Sc}|rs\.?|inr|usd|eur|gbp)?\s?([1-9]\d{0,2}(?:,\d{2,3})*,\d{3}|\d+)?(\.\d+|(?<=\d),\d\d|(?<=(?<!\d)0),\d+)?\s?(k|%|percent|per cent)?\s?(?:\p{Sc})?$/iu;

function numberIn(phrase: string): { n: number; percent?: boolean } | null {
  const s = phrase.trim(), words = NUMBERS.get(s.toLowerCase()), m = AMOUNT.exec(s);
  if (words !== undefined) return { n: words };
  if (!m || (m[2] === undefined && m[3] === undefined)) return null;
  const n = Number(`${(m[2] ?? "0").replace(/,/g, "")}${m[3]?.replace(",", ".") ?? ""}`) * (m[4]?.toLowerCase() === "k" ? 1000 : 1) * (m[1] ? -1 : 1);
  return Number.isFinite(n) ? { n, ...(m[4] && m[4].toLowerCase() !== "k" ? { percent: true } : {}) } : null;
}

/** The column a few words mean, of the wanted kinds where there is a choice. Null when they mean none. */
function columnIn(sheet: Sheet, phrase: string, want?: Kind): { col: number; sure: boolean } | null {
  const said = phrase.trim().replace(/^["“'‘]|["”'’]$/g, ""), tries = [said, said.replace(FRONT, "").replace(BACK, "")];
  for (const t of tries) {
    const words = plain(t.replace(/['’]s\b/g, ""));
    if (!words.length || words.length > 12) continue;
    const pick = (list: readonly number[]): { col: number; sure: boolean } | null => { const fit = want ? list.filter((c) => sheet.columns[c].kind === want) : list; return fit.length ? { col: fit[0], sure: fit.length === 1 } : list.length ? { col: list[0], sure: list.length === 1 } : null; };
    const full = pick(namedInFull(sheet, words));
    if (full) return full;
    if (t !== tries[1]) continue;
    const some = pick(namedInPart(sheet, words)) ?? (words.length === 1 ? pick(namedAlike(sheet, words[0])) : null);
    if (some) return some;
    const slip = words.length === 1 ? misspelt(sheet, words[0]) : null;
    if (slip?.is === "col") return { col: slip.cols[0], sure: !slip.doubt && slip.cols.length === 1 };
  }
  return null;
}
const bare = (sheet: Sheet, col: number): boolean => { for (let r = 0; r < Math.min(sheet.rows, 1_000); r++) if (sheet.text(r, col).trim()) return false; return true; };
const wrong = (sheet: Sheet, col: number, needs: string): Said => new Said(bare(sheet, col) ? `“${sheet.columns[col].name}” has nothing in it to work with yet.` : `“${sheet.columns[col].name}” holds ${KIND[sheet.columns[col].kind]}, and this needs ${needs}.`);
const KIND: Record<Kind, string> = { text: "words", number: "numbers", date: "dates", yesno: "yes or no" };
function columnOf(sheet: Sheet, phrase: string, want: Kind): { col: number; sure: boolean } | null {
  const c = columnIn(sheet, phrase, want);
  if (c && sheet.columns[c.col].kind !== want && want !== "text") throw wrong(sheet, c.col, want === "date" ? "dates" : "numbers");
  return c;
}
/** A number, a percentage or a column. */
function termIn(sheet: Sheet, phrase: string): { term: Term; sure: boolean; less?: boolean } | null {
  const s = phrase.trim().replace(FRONT, ""), n = numberIn(s), extra = new RegExp(`^(.+?(?:%|percent|per cent))(?: (?:of|for|as))? (?:${EXTRA})$`, "i").exec(s) ?? new RegExp(`^(?:${EXTRA})(?: (?:of|at))? (.+(?:%|percent))$`, "i").exec(s);
  if (n) return { term: n, sure: true };
  // "Price minus 10% of tax", where there is a Tax, is a percentage of that and not of the price.
  const its = /^(.+(?:%|percent|per cent)) of (.+)$/i.exec(s);
  if (its && numberIn(its[1]) && columnIn(sheet, its[2], "number")) throw new Said(ONE_STEP);
  const e = extra && numberIn(extra[1]);
  if (e) return { term: e, sure: true, less: LESS.test(s) };
  const c = columnIn(sheet, s, "number");
  return c && { term: { col: c.col }, sure: c.sure };
}

// ---------------------------------------------------------------------------------------------- sums

type Op = Extract<Work, { do: "math" }>["op"];
const OPS: readonly (readonly [Op, RegExp])[] = [
  ["times", /\s+(?:times|multiplied by|multiplied with|x)\s+|\s*[*×]\s*/giu],
  ["by", /\s+(?:divided by|per|split by|shared by|over)\s+|\s*[/÷]\s*/giu],
  ["plus", /\s+(?:plus|added to|and then add|with|including|incl\.?|increased by|and)\s+|\s*\+\s*/giu],
  ["minus", /\s+(?:minus|less|without|take away|reduced by|decreased by|after|excluding)\s+|\s+[-−–]\s*/giu],
];
const math = (op: Op, a: Term, b: Term): Work => ({ do: "math", op, a, b, digits: -1 });

/** Two sides put together, whatever they are: numbers are added up, words joined, and days counted. */
function together(sheet: Sheet, op: Op, left: string, right: string, how: string): Found | null {
  const a = termIn(sheet, left), b = termIn(sheet, right);
  if (!a || !b) return null;
  if (!isCol(a.term) && !isCol(b.term)) return null;
  // Two halves of one column's name ("Cost - fixed") are that column, and not it less itself.
  if (isCol(a.term) && isCol(b.term) && a.term.col === b.term.col && plain(left.replace(FRONT, "")).join() !== plain(right.replace(FRONT, "")).join()) return null;
  const kinds = [a.term, b.term].map((t) => (isCol(t) ? sheet.columns[t.col].kind : "number")), sure = a.sure && b.sure;
  if (kinds.every((k) => k === "number")) {
    // "Amount with tax" would be a guess, "amount with 18% tax" is none. And "without 18%" is not 18% less.
    if (/^(?:with|and|including|incl\.?|over|after)$/.test(how) && !(!isCol(b.term) && b.term.percent)) return how === "after" ? null : { work: math(op, a.term, b.term), sure: false };
    if (/^(?:without|excluding)$/.test(how)) return null;
    if (op === "minus" && how === "after" && !b.less) return b.term ? { work: math("plus", a.term, b.term), sure: false } : null;
    if (op === "times" && !isCol(a.term) && a.term.percent) return { work: math("of", a.term, b.term), sure };
    return { work: math(op === "plus" && b.less ? "minus" : op, a.term, b.term), sure };
  }
  if (isCol(a.term) && isCol(b.term)) {
    if (kinds.every((k) => k === "date") && op === "minus") return { work: { do: "days", from: b.term.col, to: a.term.col }, sure };
    if (kinds.includes("text") && op === "plus") return { work: { do: "join", a: a.term.col, b: b.term.col, between: " " }, sure };
  }
  const odd = [a.term, b.term].find((_, i) => kinds[i] !== "number") as { col: number };
  throw wrong(sheet, odd.col, "numbers");
}
function sums(sheet: Sheet, s: string): Found | null {
  let best: Found | null = null;
  // A column's own name may have such a word in it, so every place to cut is tried.
  for (const [op, at] of OPS) for (const m of s.matchAll(at)) {
    const f = together(sheet, op, s.slice(0, m.index), s.slice(m.index + m[0].length), m[0].trim().toLowerCase());
    if (f && (f.sure || !best)) { if (f.sure) return f; best = f; }
  }
  return best;
}
const steps = (s: string): number => OPS.reduce((n, [, at]) => n + [...s.matchAll(at)].length, 0);

const P = "(\\d[\\d,.]*\\s?(?:%|percent|per cent))", X = "(.+)", EX = `(?: (?:of|for|in|as))?(?: (${EXTRA}))?`;
type Rule = readonly [RegExp, (m: RegExpExecArray, sheet: Sheet) => Found | null];
const rule = (re: string, make: Rule[1]): Rule => [new RegExp(`^${re}$`, "iu"), make];
const percentOf = (sheet: Sheet, p: string, x: string, op: "of" | "plus" | "minus"): Found | null => {
  const n = numberIn(p), c = n && columnOf(sheet, x, "number");
  return n && c ? { work: op === "of" ? math("of", n, { col: c.col }) : math(op, { col: c.col }, n), sure: c.sure } : null;
};
const both = (sheet: Sheet, op: Op, a: string, b: string): Found | null => together(sheet, op, a, b, "");
const half = (sheet: Sheet, x: string, term: Term, op: Op): Found | null => { const c = columnOf(sheet, x, "number"); return c && { work: op === "of" ? math("of", term, { col: c.col }) : math(op, { col: c.col }, term), sure: c.sure }; };

/** The two columns of "A and B", wherever the "and" is that parts them. */
function two(sheet: Sheet, s: string, want: Kind, at = /\s+(?:and|to|until|till|&|with)\s+|\s*,\s*/giu): { a: number; b: number; sure: boolean } | null {
  for (const m of s.matchAll(at)) { const a = columnOf(sheet, s.slice(0, m.index), want), b = columnOf(sheet, s.slice(m.index + m[0].length), want); if (a && b) return { a: a.col, b: b.col, sure: a.sure && b.sure }; }
  return null;
}
const share = (sheet: Sheet, x: string | undefined): Found | null => {
  const c = x?.trim() ? columnOf(sheet, x, "number") : null;
  if (c) return { work: { do: "share", col: c.col, digits: 1 }, sure: c.sure };
  const start = x?.trim() ? null : startWith(sheet, "share");
  return start && { work: start, sure: sheet.columns.filter((k) => k.kind === "number" && k.adds).length === 1 };
};
/** One column as a part of another in the same row. It comes out as 0.25 and not as 25%, so it is only the closest there is. */
const ratio = (sheet: Sheet, x: string, y: string): Found | null => { const a = columnOf(sheet, x, "number"), b = columnOf(sheet, y, "number"); return a && b && a.col !== b.col ? { work: math("by", { col: a.col }, { col: b.col }), sure: false } : null; };
/** "Tax as a percentage of total" is of all of Tax, unless a column is called Total: then it is that one, in the same row. */
const partOfWhole = (sheet: Sheet, x: string, whole: string, rest: string | undefined): Found | null => {
  const called = (s: string): number | undefined => namedInFull(sheet, plain(s.replace(FRONT, ""))).find((c) => sheet.columns[c].kind === "number");
  if (called(whole) !== undefined) { const r = ratio(sheet, x, whole); if (r) return r; }
  const f = share(sheet, x), of = rest === undefined ? undefined : called(rest);
  // "Of the total for each customer" is not of the whole column, and "of total price" is of another one.
  if (!f || rest === undefined || (f.work.do === "share" && of === f.work.col) || /^(?:(?:for|of|in|from|over|across) )?(?:(?:all|the|every|this|whole) )*(?:rows?|table|column|sheet|file|it|them)?$/i.test(rest)) return f;
  return of === undefined ? { ...f, sure: false } : null;
};
const days = (sheet: Sheet, s: string): Found | null => { const t = two(sheet, s, "date"); return t && { work: { do: "days", from: t.a, to: t.b }, sure: t.sure }; };
const part = (sheet: Sheet, which: Extract<Work, { do: "part" }>["part"], x: string | undefined): Found | null => {
  const all = sheet.columns.flatMap((c, i) => (c.kind === "date" ? [i] : [])), c = x?.trim() ? columnOf(sheet, x, "date") : all.length ? { col: all[0], sure: all.length === 1 } : null;
  return c && { work: { do: "part", part: which, col: c.col }, sure: c.sure };
};
const partOf = (w: string): Extract<Work, { do: "part" }>["part"] => (/year/i.test(w) ? (/month/i.test(w) ? "monthyear" : "year") : /month/i.test(w) ? "month" : "weekday");
const word = (sheet: Sheet, which: string, x: string): Found | null => { const c = columnIn(sheet, x, "text"); return c && { work: { do: "word", which: /^(?:first|given)$/i.test(which) ? "first" : "last", col: c.col }, sure: c.sure }; };
const GAPS: readonly (readonly [RegExp, string])[] = [[/ (?:with|and|by|using) (?:a |one )?(?:space|blank)(?: between(?: them)?| in between)?$/i, " "], [/ (?:with|by|using) (?:a )?comma(?: between(?: them)?| in between)?$/i, ", "], [/ (?:with|by|using) (?:a )?(?:dash|hyphen)(?: between(?: them)?| in between)?$/i, " - "], [/ (?:with (?:nothing|no space)|without (?:a )?space)(?: between(?: them)?| in between)?$/i, ""]];
const join = (sheet: Sheet, s: string): Found | null => {
  const gap = GAPS.find(([re]) => re.test(s)), t = two(sheet, gap ? s.replace(gap[0], "") : s, "text", /\s+(?:and|then|followed by|with|to|&)\s+|\s*,\s*|\s*\+\s*/giu);
  return t && { work: { do: "join", a: t.a, b: t.b, between: gap?.[1] ?? " " }, sure: t.sure };
};
const joinOrAdd = (sheet: Sheet, s: string): Found | null => { const t = two(sheet, s, "text"); return !t ? join(sheet, s) : (sheet.columns[t.a].kind === "number" && sheet.columns[t.b].kind === "number" ? { work: math("plus", { col: t.a }, { col: t.b }), sure: t.sure } : join(sheet, s)); };

const TOTAL = "(?:the )?(?:grand |whole |overall )?(?:total|whole|sum|all)", PER = "(?:%|percent|percentage|per cent|share|part|proportion|fraction)";
const RULES: readonly Rule[] = [
  // Percentages
  rule(`${P}${EX} (?:of|on|from) ${X}`, (m, s) => (m[2]?.toLowerCase() === "off" ? null : percentOf(s, m[1], m[3], "of"))),
  rule(`${P} (?:off|discount on|less than|discount off) ${X}`, (m, s) => percentOf(s, m[1], m[2], "minus")),
  rule(`(?:add|put|increase by|charge) ${P}${EX} (?:to|on|on top of) ${X}`, (m, s) => percentOf(s, m[1], m[3], "plus")),
  rule(`(?:take|subtract|deduct|remove|knock) ${P}${EX} (?:from|off|off of) ${X}`, (m, s) => percentOf(s, m[1], m[3], "minus")),
  rule(`(?:increase|raise|mark up) ${X} by ${P}`, (m, s) => percentOf(s, m[2], m[1], "plus")),
  rule(`(?:decrease|reduce|lower|discount|cut) ${X} by ${P}`, (m, s) => percentOf(s, m[2], m[1], "minus")),
  rule(`${X} (?:increased|raised|marked up) by ${P}`, (m, s) => percentOf(s, m[2], m[1], "plus")),
  rule(`${X} (?:decreased|reduced|discounted|cut) by ${P}`, (m, s) => percentOf(s, m[2], m[1], "minus")),
  rule(`half(?: of)? ${X}`, (m, s) => half(s, m[1], { n: 50, percent: true }, "of")),
  rule(`(?:a |one )?quarter of ${X}`, (m, s) => half(s, m[1], { n: 25, percent: true }, "of")),
  rule(`(?:double|twice) ${X}|${X} doubled`, (m, s) => half(s, m[1] ?? m[2], { n: 2 }, "times")),
  // A part of the whole
  rule(`${X} (?:as|as a|as an) (?:a )?${PER} of (${TOTAL}(?: (.+))?)`, (m, s) => partOfWhole(s, m[1], m[2], m[3])),
  rule(`(?:what )?${PER} of ${TOTAL}(?: (?:is )?${X})?`, (m, s) => share(s, m[1] ?? (columnIn(s, "total") ? "total" : undefined))),
  rule(`${X} (?:as|as a|as an) (?:a )?${PER} of ${X}`, (m, s) => ratio(s, m[1], m[2])),
  rule(`(?:share|proportion|part) of ${X}`, (m, s) => share(s, m[1].replace(/^(?:all|total|the total|the whole) /i, ""))),
  rule(`${X} (?:share|percentage)`, (m, s) => share(s, m[1])),
  rule(`${X} (?:divided by|out of|/) (?:the )?(?:total|sum)(?: of)? ${X}`, (m, s) => { const a = columnIn(s, m[1], "number"), b = columnIn(s, m[2], "number"); return a && b && a.col === b.col ? share(s, m[1]) : null; }),
  // Days
  rule(`(?:(?:the )?(?:number|amount|count) of |how many )?days (?:passed |it took )?(?:between|from|for) ${X}`, (m, s) => days(s, m[1])),
  rule(`(?:the )?(?:difference|time|gap|length) (?:in days )?(?:between|from) ${X}`, (m, s) => { const t = two(s, m[1].replace(/ in days$/i, ""), "text"); return t && s.columns[t.a].kind === "number" ? { work: math("minus", { col: t.a }, { col: t.b }), sure: t.sure } : days(s, m[1].replace(/ in days$/i, "")); }),
  rule(`(?:the )?(?:weeks|months|years|hours|minutes|working days|weekdays) (?:between|from) .+`, () => { throw new Said("Only whole days can be counted between two dates. Try “days between” and the two."); }),
  rule(`${X} in days`, (m, s) => days(s, m[1])),
  // Parts of a date
  rule(`(?:the )?(?:name of (?:the )?)?(month and year|year and month|month|year|weekday|day of (?:the )?week|day name|week day)(?: (?:of|from|in|for|on) ${X})?`, (m, s) => part(s, partOf(m[1]), m[2])),
  rule(`(?:what|which) (month|year|weekday|day of the week|day) ${X} (?:is|was|falls)(?: in| on)?`, (m, s) => part(s, partOf(m[1]), m[2])),
  rule(`${X}(?:['’]s?)? (month|year|weekday)`, (m, s) => part(s, partOf(m[2]), m[1])),
  // Words
  rule(`(first|last) word (?:of|in|from) ${X}`, (m, s) => word(s, m[1], m[2])),
  rule(`(first|given|last|family|sur) ?name (?:of|from|in|out of) ${X}`, (m, s) => word(s, m[1], m[2])),
  rule(`(?:join|combine|merge|concatenate|put together|put|glue) ${X}`, (m, s) => joinOrAdd(s, m[1].replace(/ (?:together|into one|in one)$/i, "").replace(/ together(?= with)/i, ""))),
  rule(`${X} (?:together|joined|combined|in one)( with .+)?`, (m, s) => joinOrAdd(s, `${m[1]}${m[2] ?? ""}`)),
  rule(`${X} followed by ${X}`, (m, s) => join(s, `${m[1]} and ${m[2]}`)),
  // Sums said the other way round
  rule(`(?:sum of|add|add up|total of) ${X}`, (m, s) => { const t = two(s, m[1].replace(/ (?:up|together)$/i, ""), "number"); return t && { work: math("plus", { col: t.a }, { col: t.b }), sure: t.sure }; }),
  rule(`(?:product of|multiply) ${X} (?:and|by|with) ${X}`, (m, s) => both(s, "times", m[1], m[2])),
  rule(`(?:divide|split|share) ${X} by ${X}`, (m, s) => both(s, "by", m[1], m[2])),
  rule(`ratio of ${X} to ${X}`, (m, s) => both(s, "by", m[1], m[2])),
  rule(`(?:subtract|take|deduct) ${X} (?:from|away from) ${X}`, (m, s) => both(s, "minus", m[2], m[1])),
];

// ---------------------------------------------------------------------------------------------- one thing or another

const N = "((?:\\p{Sc}|rs\\.? ?)?-?\\d[\\d,]*(?:\\.\\d+)?\\s?(?:k|%|percent)?)", IS = "(?: (?:is|are|was|were|=))?";
const LIMITS: readonly (readonly [string, (a: number, b: number) => Test])[] = [
  [`(?:over|above|more than|greater than|bigger than|higher than|larger than|exceeds|>) ?${N}`, (a) => ({ is: "between", from: a, over: true })],
  [`(?:under|below|less than|lower than|smaller than|fewer than|<) ?${N}`, (a) => ({ is: "between", to: a, under: true })],
  [`(?:at least|no less than|not less than|not under|not below|from|>=|≥) ?${N}`, (a) => ({ is: "between", from: a })],
  [`(?:at most|no more than|not more than|not over|not above|up to|<=|≤) ?${N}`, (a) => ({ is: "between", to: a })],
  [`${N} (?:or|and) (?:more|over|above|up|higher)`, (a) => ({ is: "between", from: a })],
  [`${N} (?:or|and) (?:less|under|below|fewer|lower)`, (a) => ({ is: "between", to: a })],
  [`(?:between|from) ${N} (?:and|to) ${N}`, (a, b) => ({ is: "between", from: Math.min(a, b), to: Math.max(a, b) })],
  [`(?:exactly |equal to |equals )?${N}`, (a) => ({ is: "between", from: a, to: a })],
  [`not (?:equal to )?${N}`, (a) => ({ is: "outside", from: a, to: a })],
];
function testIn(sheet: Sheet, words: string): { col: number; test: Test; sure: boolean } | null {
  const s = words.trim().replace(/[,;]$/, "").replace(FRONT, "");
  for (const [limit, make] of LIMITS) {
    const m = new RegExp(`^(.+?)${IS} ?${limit}$`, "iu").exec(s), c = m && columnIn(sheet, m[1], "number");
    if (!m || !c || sheet.columns[c.col].kind !== "number") continue;
    const a = numberIn(m[2]), b = m[3] ? numberIn(m[3]) : { n: 0 };
    if (a && b) return { col: c.col, test: make(a.n, b.n), sure: c.sure };
  }
  const there = /^(.+?) (?:is|are) (?:not )?(empty|blank|missing|filled(?: in)?|there)$/i.exec(s) ?? /^(?:there is )?(no) (.+)$/i.exec(s);
  if (there) {
    const none = /^no$/i.test(there[1]), c = columnIn(sheet, none ? there[2] : there[1]);
    if (c) return { col: c.col, test: { is: none || /^(?:empty|blank|missing)$/i.test(there[2]) !== / not /i.test(s) ? "empty" : "filled" }, sure: c.sure };
  }
  // Values of the table and times are read as they are in a question.
  const { question: q, sure } = readQuestion(sheet, `count rows where ${s}`), f = q?.only[0];
  if (!q || !f) return null;
  if (q.only.length > 1) throw new Said("One condition at a time. Add a column for the first, then another one that uses it.");
  const test = testFrom(sheet, f);
  return test && { col: f.column, test, sure: sure && !q.by };
}
const ELSE = "(?:otherwise|or else|else|if not|and if not)", bareWords = (s: string): string => s.trim().replace(/^(?:say|show|write|put|give|mark (?:it )?as|call it|it is|then) /i, "").replace(/[.,;]+$/, "").trim();
function when(sheet: Sheet, s: string, quotes: readonly string[]): Found | null {
  const give = (t: string | undefined): string | null => {
    const w = bareWords(t ?? "").replace(FRONT, ""), q = /^\ue000(\d+)\ue000$/.exec(w);
    if (q) return quotes[Number(q[1])] ?? "";
    if (!w || /^(?:nothing|empty|blank|leave (?:it )?(?:empty|blank))$/i.test(w)) return "";
    // Longer than a few words is a sentence that was not understood.
    return w.split(" ").length > 5 ? null : capital(w);
  };
  const back = (t: string): string => t.replace(/\ue000(\d+)\ue000/g, (_, i: string) => `"${quotes[Number(i)]}"`);
  const m = new RegExp(`^(.+?),? (?:when|if|where|whenever) (.+?)(?:,? ${ELSE},? (.+))?$`, "iu").exec(s), n = new RegExp(`^(?:when|if|where) (.+?)(?:,? then |, )(.+?)(?:,? ${ELSE},? (.+))?$`, "iu").exec(s) ?? new RegExp(`^(?:when|if|where) (.+) (\\S+),? ${ELSE},? (.+)$`, "iu").exec(s);
  const [test, then, other] = n ? [n[1], n[2], n[3]] : m ? [m[2], m[1], m[3]] : [];
  if (test === undefined) return null;
  const t = testIn(sheet, back(test)), a = give(then), b = give(other);
  if (!t) { const c = notKnown(sheet, back(test)); throw new Said(c.length ? unknown(c) : "Not sure when that is. Try “when”, a column and what it is, such as “is over 100”."); }
  return a === null || b === null || (!a && !b) ? null : { work: { do: "when", col: t.col, test: t.test, say: a, other: b }, sure: t.sure };
}

// ---------------------------------------------------------------------------------------------- all of it

const LEAD = /^(?:(?:please|can you|could you|i want|i need|i'd like|show me|show|give me|work out|figure out|calculate|compute|count|find|get|make|create|insert|a (?:new )?column (?:with|for|of|that (?:is|shows|has))|column (?:with|for|of)|new column|add (?:a )?(?:new )?column (?:with|for|of|that (?:is|shows|has))|it is|it's|the) )+/i;
const KNOWN = new Set([...SAME.keys(), ..."the a an of in on at to from and or with by for each every row rows is are as part all it its this that when if otherwise else then plus minus times divided multiplied add subtract take multiply divide join combine together between days day month year weekday week word first last name share total whole percent percentage half double per over under more less without than least most not no tax vat gst discount off fee tip new column please want need show give me work out calculate x say".split(" ")]);
function notKnown(sheet: Sheet, s: string): string[] { return [...new Set(plain(s).filter((w) => !KNOWN.has(w) && !/^\d/.test(w) && !NUMBERS.has(w) && !columnIn(sheet, w)))]; }
const unknown = (words: readonly string[]): string => `Not sure what ${words.slice(0, 2).map((w) => `“${w}”`).join(" and ")} ${words.length > 1 ? "mean" : "means"} here.`;

function understand(sheet: Sheet, typed: string): Found | null {
  const quotes: string[] = [];
  // Quotation marks inside a column's own name are its own.
  const marked = sheet.columns.filter((c) => /["“”]/.test(c.name) && plain(c.name).length > 0);
  for (const { name } of marked) { const at = typed.toLowerCase().indexOf(name.toLowerCase()); if (at >= 0) typed = `${typed.slice(0, at)}${plain(name).join(" ")}${typed.slice(at + name.length)}`; }
  const s = typed.replace(/"([^"]*)"|“([^”]*)”|(?<=^|[\s,])['‘]([^'’]*)['’](?=$|[\s,.;])/gu, (all, a?: string, b?: string, c?: string) => {
    const text = (a ?? b ?? c ?? "").trim();
    // A name in quotation marks is the column, unless something is to be written.
    return !/\b(?:when|if|where)\b/i.test(typed) && namedInFull(sheet, plain(text)).length ? ` ${text} ` : all ? `\ue000${quotes.push(text) - 1}\ue000` : all;
  }).replace(/\s+/g, " ").trim();
  if (/\b(?:when|if|whenever|otherwise)\b/i.test(s)) return when(sheet, s, quotes);
  const tries = [...new Set([s, s.replace(LEAD, "")])];
  let best: Found | null = null, said: Said | null = null;
  for (const t of tries) for (const step of [...RULES.map(([re, make]) => () => { const m = re.exec(t); return m ? make(m, sheet) : null; }), () => sums(sheet, t)]) {
    // Another way to read it may still fit; if none does, the first thing that was in the way is what to say.
    try { const f = step(); if (f?.sure) return f; best ??= f; } catch (e) { if (!(e instanceof Said)) throw e; said ??= e; }
  }
  if (!best && said) throw said;
  return best;
}

export function read(sheet: Sheet, typed: string): Asked {
  const s = typed.slice(0, LONGEST).replace(/\s+/g, " ").trim().replace(/[.!?;,]+$/, "").replace(/,? (?:please|pls|thanks|thank you)$/i, "");
  if (!s) return { work: null, sure: false };
  const example = (): string => { const w = startWith(sheet, "sum") ?? startWith(sheet, "part") ?? startWith(sheet, "join"); return w ? ` Try something like “${workWords(w, (c) => sheet.columns[c])}”.` : ""; };
  if (/^=/.test(s) || /\b[A-Z]{1,2}\d+\b.*[*+/(-]|\b(?:SUM|IF|ROUND|VLOOKUP|AVERAGE|COUNT)\(/.test(s)) return no(`Say it in words instead of a formula.${example()}`);
  const done = (f: Found, name?: string): Asked => ({ work: f.work, sure: f.sure, ...(name ? { name: capital(name) } : {}), ...(f.sure ? {} : { note: "This is the closest reading of your words. Press a word to change it." }) });
  let told: string | undefined;
  try { const f = understand(sheet, s); if (f) return done(f); } catch (e) { if (!(e instanceof Said)) throw e; told = e.message; }
  // "Total = price times stock", "price times stock, call it Total".
  const named = /^["“']?([^=:"”]{1,60}?)["”']?\s*(?:=|:| is | equals )\s*(.+)$/i.exec(s), after = /^(.+?),? (?:called|named|and call it|call it|name it|and name it) ["“']?(.+?)["”']?$/i.exec(s);
  for (const [name, rest] of [after && [after[2], after[1]], named && [named[1], named[2]]].filter((x): x is string[] => !!x)) {
    try { const f = understand(sheet, rest); if (f) return done(f, name.replace(LEAD, "").trim()); } catch (e) { if (!(e instanceof Said)) throw e; told ??= e.message; }
  }
  if (told) return no(told);
  if (/^(?:what is |what's |the |show |show me )*(?:average|mean|median|highest|lowest|biggest|smallest|largest|max|maximum|min|minimum|total|sum|count|how many|how much|number of)\b/i.test(s)) return no("That is one figure for all the rows. Ask for it in the field over the table instead.");
  const lost = notKnown(sheet, s);
  if (lost.length) return no(`${unknown(lost)}${example()}`);
  if (steps(s) > 1) return no(ONE_STEP);
  return no(`Not sure what you mean.${example()}`);
}
