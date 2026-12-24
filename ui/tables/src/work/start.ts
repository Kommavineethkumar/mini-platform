// What a table is good for: the kinds of column that can be worked out from it, each with an example of its own columns, and a name
// for the result. A person who has never made one starts from these. Pure.
import { isId, isLevel, isMoneyColumn, isPieces, isWho, splitName } from "../ask/names";
import { values } from "../ask/rows";
import type { Column, Sheet, Test, Work } from "../types";
import { OPS, workWords } from "./say";
import { isCol } from "./terms";

export type KindOf = "sum" | "percent" | "share" | "days" | "part" | "join" | "word" | "when";
export const kindOf = (w: Work): KindOf => (w.do !== "math" ? w.do : (!isCol(w.a) && w.a.percent) || (!isCol(w.b) && w.b.percent) ? "percent" : "sum");

/** -1: the digits are filled in from the numbers (reckon.ts, withDigits). */
const OPEN = -1;
const math = (op: Extract<Work, { do: "math" }>["op"], a: number, b: Extract<Work, { do: "math" }>["b"]): Work => ({ do: "math", op, a: { col: a }, b, digits: OPEN });

function columnsOf(sheet: Sheet) {
  const all = sheet.columns.map((_, c) => c), of = (kind: Column["kind"]): number[] => all.filter((c) => sheet.columns[c].kind === kind && !sheet.columns[c].unnamed);
  const numbers = of("number"), real = numbers.filter((c) => !isId(sheet, c)), money = real.filter((c) => isMoneyColumn(sheet, c)), counts = real.filter((c) => sheet.columns[c].adds);
  return { numbers: real.length ? real : numbers, money, counts, dates: of("date"), texts: of("text"), price: money.filter((c) => isLevel(sheet, c)), pieces: real.filter((c) => isPieces(sheet, c)) };
}
/** Two different ones, `first` among them when it is one of the list. */
const pair = (list: readonly number[], first?: number): [number, number] | null => {
  if (list.length < 2) return null;
  if (first === undefined || !list.includes(first)) return [list[0], list[1]];
  const other = list.find((c) => c !== first) as number;
  return other < first ? [other, first] : [first, other];
};
const wordsIn = (sheet: Sheet, c: number): number => { let n = 0, seen = 0; for (let r = 0; r < Math.min(sheet.rows, 200); r++) { const t = sheet.text(r, c).trim(); if (t) { seen++; if (/\S\s+\S/.test(t)) n++; } } return seen ? n / seen : 0; };
const heads = (sheet: Sheet, c: number, is: RegExp): boolean => is.test(splitName(sheet.columns[c].name).join(" "));

/** A work of this kind to begin with, about `column` where that can be. Null when the table has nothing for it. */
export function startWith(sheet: Sheet, kind: KindOf, column?: number): Work | null {
  const { numbers, money, counts, dates, texts, price, pieces } = columnsOf(sheet), mine = (list: readonly number[]): number | undefined => (column !== undefined && list.includes(column) ? column : undefined);
  switch (kind) {
    case "sum": {
      const each = mine(price) ?? price[0], many = mine(pieces) ?? pieces.find((c) => c !== each);
      if (each !== undefined && many !== undefined && many !== each && (column === undefined || column === each || column === many || mine(numbers) === undefined)) return math("times", each, { col: many });
      const two = pair(mine(numbers) === undefined || mine(counts) !== undefined ? (counts.length > 1 ? counts : numbers) : numbers, mine(numbers));
      if (two) return math("plus", two[0], { col: two[1] });
      const one = mine(numbers) ?? numbers[0];
      return one === undefined ? null : math("times", one, { n: 2 });
    }
    case "percent": { const c = mine(numbers) ?? money[0] ?? counts[0] ?? numbers[0]; return c === undefined ? null : { do: "math", op: "of", a: { n: 10, percent: true }, b: { col: c }, digits: OPEN }; }
    case "share": { const c = mine(counts) ?? money.find((m) => !price.includes(m)) ?? counts[0]; return c === undefined ? null : { do: "share", col: c, digits: 1 }; }
    case "days": {
      const two = pair(dates, mine(dates));
      // "Delivered" stands before "Ordered" in some files: the later one is the second.
      if (!two) return null;
      let later = 0;
      for (let r = 0; r < Math.min(sheet.rows, 200); r++) { const a = sheet.key(r, two[0]), b = sheet.key(r, two[1]); if (a !== null && b !== null) later += Math.sign(b - a); }
      return { do: "days", from: later < 0 ? two[1] : two[0], to: later < 0 ? two[0] : two[1] };
    }
    case "part": { const c = mine(dates) ?? dates[0]; return c === undefined ? null : { do: "part", part: "month", col: c }; }
    case "join": {
      const first = texts.find((c) => heads(sheet, c, /^(?:first|given) ?name$/)), last = texts.find((c) => heads(sheet, c, /^(?:last|family|sur) ?name$/)), two = first !== undefined && last !== undefined && (column === undefined || column === first || column === last || mine(texts) === undefined) ? [first, last] : pair(texts, mine(texts));
      return two ? { do: "join", a: two[0], b: two[1], between: first === two[0] && last === two[1] ? " " : ", " } : null;
    }
    case "word": { const some = texts.filter((c) => wordsIn(sheet, c) > 0.5), c = mine(texts) ?? some.find((x) => isWho(sheet, x)) ?? some[0]; return c === undefined ? null : { do: "word", which: "first", col: c }; }
    case "when": {
      const c = mine(numbers) ?? money[0] ?? counts[0] ?? numbers[0];
      if (c !== undefined && (column === undefined || mine(texts) === undefined)) return { do: "when", col: c, test: { is: "between", from: middleOf(sheet, c), over: true }, then: "High", other: "Low" };
      const t = mine(texts) ?? texts[0];
      return t === undefined ? null : { do: "when", col: t, test: { is: "empty" }, then: "Missing", other: "" };
    }
  }
}
/** What a column is held against until the person says: over its middle, its most common word, a yes. */
export function firstTest(sheet: Sheet, c: number): Test {
  const kind = sheet.columns[c]?.kind;
  if (kind === "number") return { is: "between", from: middleOf(sheet, c), over: true };
  if (kind === "yesno") return { is: "any", values: ["yes"] };
  if (kind === "date") { const days = middleKey(sheet, c); return { is: "between", from: Math.floor((days ?? Date.now()) / 86_400_000) * 86_400_000 }; }
  const first = values(sheet, c).find((v) => v.value.trim());
  return first ? { is: "any", values: [first.value] } : { is: "filled" };
}
/** A round number near the middle of a column, so that an example has rows on both sides of it. */
function middleKey(sheet: Sheet, c: number): number | undefined {
  const some: number[] = [];
  for (let r = 0, step = Math.max(1, Math.floor(sheet.rows / 500)); r < sheet.rows; r += step) { const k = sheet.key(r, c); if (k !== null) some.push(k); }
  return some.sort((a, b) => a - b)[Math.floor(some.length / 2)];
}
function middleOf(sheet: Sheet, c: number): number {
  const m = middleKey(sheet, c) ?? 100, size = 10 ** Math.floor(Math.log10(Math.abs(m) || 1));
  return Math.abs(m) < 1 ? 0 : Math.round(m / size) * size;
}

const KINDS: readonly (readonly [KindOf, string])[] = [["sum", "Plus, minus, times, divided by"], ["percent", "A percentage"], ["share", "A part of the total"], ["days", "Days between two dates"], ["part", "Month, year or weekday"], ["when", "One word or another"], ["join", "Two texts together"], ["word", "First or last word"]];
/** What this table can have, each with an example of its own. */
export function kindsFor(sheet: Sheet, column?: number): { kind: KindOf; label: string; example: string; work: Work }[] {
  return KINDS.flatMap(([kind, label]) => { const work = startWith(sheet, kind, column); return work ? [{ kind, label, work, example: capital(shortWords(sheet, work)) }] : []; });
}
/** The first half of it, where that says enough of what it is. */
const shortWords = (sheet: Sheet, w: Work): string => { const all = workWords(w, (c) => sheet.columns[c]); return w.do === "join" ? all.replace(/ with .*$/, "") : w.do === "when" ? all.replace(/, otherwise .*$/, "") : all; };
/** What to begin with: the one most likely wanted of this table, or of this column. */
export function suggested(sheet: Sheet, column?: number): Work | null {
  const c = column === undefined ? undefined : sheet.columns[column], { price, pieces, dates, texts } = columnsOf(sheet);
  const order: KindOf[] = c?.kind === "date" ? (dates.length > 1 ? ["days", "part"] : ["part"]) : c?.kind === "text" ? (wordsIn(sheet, column as number) > 0.8 && isWho(sheet, column as number) ? ["word"] : texts.length > 1 ? ["join"] : ["when"]) : price.length && pieces.length ? ["sum"] : columnsOf(sheet).counts.length > 1 ? ["sum"] : ["percent", "days", "part", "join"];
  for (const kind of [...order, ...KINDS.map(([k]) => k)]) { const w = startWith(sheet, kind, column); if (w) return w; }
  return null;
}
export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** What the result is called until the person says otherwise. Never a name the table has already. */
export function nameFor(sheet: Sheet, w: Work, but = -1): string {
  const name = (c: number): string => sheet.columns[c]?.name ?? "", taken = new Set(sheet.columns.flatMap((c, i) => (i === but ? [] : [c.name.trim().toLowerCase()])));
  const say = (): string => {
    switch (w.do) {
      case "math": {
        const { a, b } = w;
        if (w.op === "times" && isCol(a) && isCol(b) && (isPieces(sheet, a.col) || isPieces(sheet, b.col)) && (isMoneyColumn(sheet, a.col) || isMoneyColumn(sheet, b.col))) return "Total";
        if (w.op === "by" && isCol(a) && isCol(b)) return `${name(a.col)} per ${name(b.col)}`;
        return capital(workWords(w, (c) => sheet.columns[c]).replace(` ${OPS.by} `, " / "));
      }
      case "share": return `Share of ${name(w.col)}`;
      case "days": return "Days";
      case "part": return { month: "Month", monthyear: "Month and year", year: "Year", weekday: "Weekday" }[w.part];
      case "join": return heads(sheet, w.a, /^(?:first|given) ?name$/) && heads(sheet, w.b, /^(?:last|family|sur) ?name$/) ? "Full name" : `${name(w.a)} and ${name(w.b)}`;
      case "word": return isWho(sheet, w.col) ? (w.which === "first" ? "First name" : "Last name") : `${capital(w.which)} word of ${name(w.col)}`;
      case "when": return [w.then.trim(), w.other.trim()].filter(Boolean).join(" or ") || "Result";
    }
  };
  const said = say().replace(/\s+/g, " ").trim().slice(0, 80);
  if (!taken.has(said.toLowerCase())) return said;
  let n = 2;
  while (taken.has(`${said} ${n}`.toLowerCase())) n++;
  return `${said} ${n}`;
}
