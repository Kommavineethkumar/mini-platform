// The same column as a formula of Excel, one for each row, and back again: a workbook that was saved here is opened with its columns
// still working. Only functions every Excel knows, none whose outcome hangs on the language of the computer (TEXT does). Whether a
// formula would say what is read here depends on what the cells hold, so that is looked at cell by cell first (`whyValues`). Pure.
import type { Column, Raw, Test, Work } from "../types";
import { type Cells, DAYS, MONTHS, onto, shapeOf } from "./reckon";
import { isCol, usesOf } from "./terms";

const DAY = 86_400_000;
/** Where the formulas stand: the letters of each column, and the first and last line of the table. */
export interface Spot { letters(col: number): string; first: number; last: number }

const text = (s: string): string => `"${s.replaceAll('"', '""')}"`;
const number = (n: number): string => (n < 0 ? `(${n})` : String(n)).toUpperCase();
const list = (words: readonly string[]): string => words.map(text).join(",");
const date = (ms: number): string => { const d = new Date(ms); return `DATE(${d.getUTCFullYear()},${d.getUTCMonth() + 1},${d.getUTCDate()})`; };
const either = (all: string[]): string => (all.length === 1 ? all[0] : `OR(${all.join(",")})`);
const YES = ["yes", "y", "true"], NO = ["no", "n", "false"];
/** What SEARCH takes for "any letters" stands for itself. */
const search = (s: string): string => s.replace(/[~*?]/g, "~$&");

/** A test of "" alone, or among others, is about the empty cells too. */
const ofEmpty = (test: Test): boolean => test.is === "empty" || test.is === "filled" || ((test.is === "any" || test.is === "none") && test.values.some((v) => !v.trim()));

function testOf(test: Test, column: Column, at: string): string {
  const n = (v: number): string => number(column.look.percent ? Number((v / 100).toPrecision(15)) : v);
  switch (test.is) {
    case "empty": return `${at}=""`;
    case "filled": return `${at}<>""`;
    case "has": return `ISNUMBER(SEARCH(${text(search(test.text.trim()))},${at}))`;
    case "weekday": return either(test.days.map((d) => `WEEKDAY(${at},2)=${d + 1}`));
    case "any": case "none": {
      const says = column.kind === "number" ? test.values.map((v) => `${at}=${n(Number(v))}`) : column.kind === "yesno" ? test.values.flatMap((v) => (/^yes$/i.test(v) ? [`${at}=TRUE`, ...YES.map((y) => `${at}=${text(y)}`)] : /^no$/i.test(v) ? [`${at}=FALSE`, ...NO.map((n) => `${at}=${text(n)}`)] : [`${at}=${text(v.trim())}`])) : test.values.map((v) => `${at}=${text(v.trim())}`);
      return test.is === "any" ? either(says) : `NOT(${either(says)})`;
    }
    default: {
      const { from, to, over, under } = test, ends: string[] = [];
      if (column.kind === "date") {
        if (from !== undefined) ends.push(`${at}>=${date(from)}`);
        if (to !== undefined) ends.push(`${at}<${date(to + 1)}`);
      } else {
        if (from !== undefined && from === to && !over && !under) ends.push(`${at}=${n(from)}`);
        else { if (from !== undefined) ends.push(`${at}>${over ? "" : "="}${n(from)}`); if (to !== undefined) ends.push(`${at}<${under ? "" : "="}${n(to)}`); }
      }
      const says = ends.length > 1 ? `AND(${ends.join(",")})` : ends[0] ?? "TRUE";
      return test.is === "outside" ? `NOT(${says})` : says;
    }
  }
}

/** The place in a formula where the number of its own line goes. */
const HERE = "\ue001";
/**
 * The formula for any line, without its "=". Nothing where a cell has nothing to go by: that is what every IF around it is for.
 * Put together once, so that a line of 200,000 costs no more than putting its number in.
 */
export function formulasOf(w: Work, from: Cells, spot: Spot): (line: number) => string {
  const pieces = formulaAt(w, from, spot).split(HERE);
  return (line) => pieces.join(String(line));
}
function formulaAt(w: Work, from: Cells, { letters, first, last }: Spot): string {
  const at = (col: number): string => `${letters(col)}${HERE}`, some = (cols: readonly number[], says: string): string => `IF(COUNT(${cols.map(at).join(",")})=${cols.length},${says},"")`;
  switch (w.do) {
    case "math": {
      const term = (t: typeof w.a): string => (isCol(t) ? at(t.col) : `${number(t.n)}${t.percent ? "%" : ""}`), a = term(w.a), b = term(w.b), digits = w.digits + (shapeOf(w, from).look.percent ? 2 : 0), on = onto(w, from);
      const sum = on === "b" ? `${b}*(1+${a})` : on === "a" ? `${a}*(1${w.op === "plus" ? "+" : "-"}${b})` : `${a}${{ plus: "+", minus: "-", times: "*", of: "*", by: "/" }[w.op]}${b}`, says = `ROUND(${sum},${digits})`;
      return some(usesOf(w), w.op === "by" && (isCol(w.b) || !w.b.n) ? `IF(${b}=0,"",${says})` : says);
    }
    case "share": { const c = letters(w.col), whole = `SUM(${c}$${first}:${c}$${last})`; return some([w.col], `IF(ROUND(${whole},10)=0,"",ROUND(${at(w.col)}/${whole},${w.digits + 2}))`); }
    case "days": return some([w.from, w.to], `INT(${at(w.to)})-INT(${at(w.from)})`);
    case "part": {
      const c = at(w.col), month = `CHOOSE(MONTH(${c}),${list(MONTHS)})`;
      return some([w.col], w.part === "year" ? `YEAR(${c})` : w.part === "weekday" ? `CHOOSE(WEEKDAY(${c},2),${list(DAYS)})` : w.part === "month" ? month : `${month}&" "&YEAR(${c})`);
    }
    case "join": { const a = at(w.a), b = at(w.b); return `IF(${a}="",${b}&"",IF(${b}="",${a}&"",${a}&${text(w.between)}&${b}))`; }
    case "word": { const c = at(w.col); return w.which === "first" ? `IF(${c}="","",LEFT(TRIM(${c}),FIND(" ",TRIM(${c})&" ")-1))` : `IF(${c}="","",TRIM(RIGHT(SUBSTITUTE(TRIM(${c})," ",REPT(" ",255)),255)))`; }
    case "when": {
      const c = at(w.col), column = from.column(w.col) as Column, plain = shapeOf(w, from).kind === "number", give = (s: string): string => (s.trim() ? (plain ? number(Number(s)) : text(s.trim())) : '""');
      const says = `IF(${testOf(w.test, column, c)},${give(w.say)},${give(w.other)})`, as = takenAs(w, from);
      return as === "number" || as === "date" ? some([w.col], says) : ofEmpty(w.test) ? says : `IF(${c}="","",${says})`;
    }
  }
}

// ---------------------------------------------------------------------------------------------- would it say the same?

/** Rows of a share, each of which adds up the whole column: past this, opening the file would take Excel minutes. */
const LONG_SHARE = 20_000, LONG_FORMULA = 8_000;
const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a));

/** What each column a work uses is taken for. */
function takenAs(w: Work, from: Cells): "number" | "date" | "words" | "equals" | "there" {
  if (w.do === "math" || w.do === "share") return "number";
  if (w.do === "days" || w.do === "part") return "date";
  if (w.do !== "when") return "words";
  const kind = from.column(w.col)?.kind, { is } = w.test;
  return is === "empty" || is === "filled" ? "there" : is === "weekday" ? "date" : is === "between" || is === "outside" || kind === "number" ? (kind === "date" ? "date" : "number") : "equals";
}

/** Why Excel gets the results themselves and no formula, in a sentence for the person; null where a formula gives the same in every row. */
export function whyValues(w: Work, from: Cells, raw: (row: number, col: number) => Raw, rows: Iterable<number> & { length: number }): string | null {
  const uses = usesOf(w), gone = uses.some((c) => !from.column(c)), as = takenAs(w, from), name = (c: number): string => from.column(c)?.name ?? "";
  if (gone) return "A column it was worked out from is gone, so Excel gets the results and no formula.";
  if (w.do === "share" && rows.length > LONG_SHARE) return "This table is long, so Excel gets the results and no formula.";
  if (w.do === "when" && as === "date" && (w.test.is === "between" || w.test.is === "outside") && [w.test.from ?? 0, (w.test.to ?? -1) + 1].some((ms) => ms % DAY)) return "It goes by a time of day, so Excel gets the results and no formula.";
  if (formulasOf(w, from, { letters: () => "XXX", first: 1_000_000, last: 1_000_000 })(1_000_000).length > LONG_FORMULA || (w.do === "when" && [w.say, w.other, ...("values" in w.test ? w.test.values : "text" in w.test ? [w.test.text] : [])].some((s) => s.length > 200 || s.includes(HERE)))) return "This is too long for a formula, so Excel gets the results.";
  // An error in the column makes the sum of it one too.
  const strict = w.do === "share";
  for (const col of uses) {
    const column = from.column(col) as Column, percent = column.look.percent, yesno = column.kind === "yesno";
    for (const row of rows) {
      const is = raw(row, col), key = from.key(row, col), says = from.text(row, col);
      if (as === "number" || as === "date") {
        const n = typeof is === "number";
        if (!n) { if (key !== null) return `Some cells of “${name(col)}” hold ${as === "date" ? "a date" : "a number"} as text, so Excel gets the results and no formula.`; if (strict && is === undefined && says) return `“${name(col)}” has an error in it, so Excel gets the results and no formula.`; continue; }
        const same = key !== null && (as === "number" ? near(is, percent ? key / 100 : key) : [25_569, 24_107].includes(Math.floor(is) - Math.floor(key / DAY)) && is >= 61);
        if (!same) return `Excel reads some cells of “${name(col)}” in another way, so it gets the results and no formula.`;
        continue;
      }
      if (as === "there") { if (is === undefined ? says.trim() : (is === null || is === "") !== !says.trim()) return `Excel reads some cells of “${name(col)}” in another way, so it gets the results and no formula.`; continue; }
      const words = is === null ? "" : typeof is === "string" ? is : typeof is === "number" && as === "words" && Number.isInteger(is) && Math.abs(is) < 1e11 ? String(is) : null;
      // In a yes/no column TRUE is a yes like any other.
      if (yesno && as === "equals" && typeof is === "boolean") continue;
      if (words === null || words !== says || words !== words.trim() || (w.do === "word" && (/[^\S ]/.test(words) || words.length > 250))) return `Excel reads some cells of “${name(col)}” in another way, so it gets the results and no formula.`;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------- and back

const CELL = "([A-Z]{1,3})\\d+", STR = '"((?:[^"]|"")*)"', NUM = "\\(?(-?\\d+(?:\\.\\d+)?(?:E[-+]?\\d+)?)\\)?";
const un = (s: string): string => s.replaceAll('""', '"');
const strings = (s: string): string[] => [...s.matchAll(new RegExp(STR, "g"))].map((m) => un(m[1]));

/** The work a formula says, if it is one of those `formulasOf` writes. The caller writes it again and compares: this only has to guess well. */
export function workOf(formula: string, colOf: (letters: string) => number, from: Cells): Work | null {
  const get = (re: string, s = formula): RegExpExecArray | null => new RegExp(`^${re}$`).exec(s), col = (m: string): number => colOf(m);
  let m = get(`IF\\(COUNT\\(${CELL}(?:,${CELL})?\\)=[12],([^]*),""\\)`);
  if (m) {
    const inner = m[3].replace(new RegExp(`^IF\\((?:${CELL}|${NUM}%?)=0,"",(ROUND\\([^]*\\))\\)$`), "$3"), one = col(m[1]);
    const share = /^IF\(ROUND\(SUM\(.*,(\d+)\)\)$/.exec(m[3]);
    if (share) return { do: "share", col: one, digits: Number(share[1]) - 2 };
    if (m[2] && /^INT\(/.test(inner)) return { do: "days", from: col(m[1]), to: col(m[2]) };
    if (inner.startsWith("YEAR(")) return { do: "part", part: "year", col: one };
    if (inner.startsWith("CHOOSE(WEEKDAY(")) return { do: "part", part: "weekday", col: one };
    if (inner.startsWith("CHOOSE(MONTH(")) return { do: "part", part: inner.includes("&YEAR(") ? "monthyear" : "month", col: one };
    const sum = /^ROUND\((.*),(\d+)\)$/.exec(inner);
    if (sum) {
      const TERM = `(?:${CELL}|${NUM}(%?))`, term = (l: string | undefined, n: string | undefined, p: string | undefined): Extract<Work, { do: "math" }>["a"] => (l ? { col: col(l) } : { n: Number(n), ...(p ? { percent: true } : {}) });
      const x = get(`${TERM}\\*\\(1([-+])${TERM}\\)`, sum[1]) , y = x ? null : get(`${TERM}([-+*/])${TERM}`, sum[1]), s = x ?? y;
      if (!s) return null;
      const a = term(s[1], s[2], s[3]), b = term(s[5], s[6], s[7]), op = s[4] === "+" ? "plus" : s[4] === "-" ? "minus" : s[4] === "/" ? "by" : !isCol(a) && a.percent ? "of" : "times";
      const w: Work = { do: "math", op, a, b, digits: Number(sum[2]) };
      return shapeOf(w, from).look.percent ? { ...w, digits: w.digits - 2 } : w;
    }
    const when = whenOf(m[3], one, from.column(one));
    return when;
  }
  m = get(`IF\\(${CELL}="",${CELL}&"",IF\\([A-Z]+\\d+="",[A-Z]+\\d+&"",[A-Z]+\\d+&${STR}&[A-Z]+\\d+\\)\\)`);
  if (m) return { do: "join", a: col(m[1]), b: col(m[2]), between: un(m[3]) };
  m = get(`IF\\(${CELL}="","",([^]*)\\)`);
  if (m && /^(?:LEFT|TRIM\(RIGHT)\(/.test(m[2])) return { do: "word", which: m[2].startsWith("LEFT") ? "first" : "last", col: col(m[1]) };
  if (m) { const w = whenOf(m[2], col(m[1]), from.column(col(m[1]))); if (w) return w; }
  const letters = new RegExp(`^IF\\((?:NOT\\()?(?:OR\\()?${CELL}(?:=|<>)`).exec(formula)?.[1];
  return letters ? whenOf(formula, col(letters), from.column(col(letters))) : null;
}

function whenOf(formula: string, col: number, column: Column | undefined): Work | null {
  const GIVE = `(?:${STR}|${NUM})`, m = new RegExp(`^IF\\(([^]*),${GIVE},${GIVE}\\)$`).exec(formula);
  if (!m || !column) return null;
  const give = (s: string | undefined, n: string | undefined): string => (s !== undefined ? un(s) : n ?? ""), not = /^NOT\((.*)\)$/s.exec(m[1]), says = not ? not[1] : m[1], then = give(m[2], m[3]), other = give(m[4], m[5]);
  const made = (test: Test): Work => ({ do: "when", col, test, say: then, other });
  if (/^[A-Z]+\d+<>""$/.test(says)) return made({ is: "filled" });
  if (/^[A-Z]+\d+=""$/.test(says) && !not) return made({ is: "empty" });
  const has = new RegExp(`^ISNUMBER\\(SEARCH\\(${STR},[A-Z]+\\d+\\)\\)$`).exec(says);
  if (has) return made({ is: "has", text: un(has[1]).replace(/~([~*?])/g, "$1") });
  if (says.includes("WEEKDAY(")) return made({ is: "weekday", days: [...says.matchAll(/,2\)=(\d)/g)].map((d) => Number(d[1]) - 1) });
  if (/^(?:OR\()?[A-Z]+\d+=(?:"|TRUE|FALSE)/.test(says)) {
    const all = strings(says), values = column.kind === "yesno" ? [...(says.includes("=TRUE") ? ["yes"] : []), ...(says.includes("=FALSE") ? ["no"] : []), ...(all.includes("") ? [""] : [])] : all;
    return made({ is: not ? "none" : "any", values });
  }
  const scale = (n: string): number => (column.look.percent ? Number((Number(n) * 100).toPrecision(15)) : Number(n));
  if (/^OR\([A-Z]+\d+=[-(\d]/.test(says)) return made({ is: not ? "none" : "any", values: [...says.matchAll(new RegExp(`[A-Z]+\\d+=${NUM}`, "g"))].map((x) => String(scale(x[1]))) });
  let from: number | undefined, to: number | undefined, over = false, under = false;
  for (const e of says.matchAll(new RegExp(`[A-Z]+\\d+(>=|<=|=|>|<)(?:DATE\\((\\d+),(\\d+),(\\d+)\\)|${NUM})`, "g"))) {
    const v = e[2] ? Date.UTC(Number(e[2]), Number(e[3]) - 1, Number(e[4])) : scale(e[5]);
    if (e[1] === "=") { from = to = v; } else if (e[1][0] === ">") { from = v; over = e[1] === ">"; } else { to = e[2] ? v - 1 : v; under = !e[2] && e[1] === "<"; }
  }
  return from === undefined && to === undefined ? null : made({ is: not ? "outside" : "between", ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }), ...(over ? { over } : {}), ...(under ? { under } : {}) });
}
