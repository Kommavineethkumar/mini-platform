// The questions worth asking of a table nobody has asked anything of yet. Each has to lead to an answer that says something:
// more than one group, never a group for each row, and never a figure about an order number or a phone number.
import type { Question, Sheet } from "../types";
import { keysOf, NUMBER, once, wordsOf } from "./cells";
import { canAdd, canAverage, fits } from "./fits";
import { calendarOf, everyFor, split } from "./groups";
import { keep, values } from "./rows";
import { isId, isLevel, isMoneyColumn, isWho, outgoing, single, splitName, spread } from "./names";

const MOST = 4, MANY = 12, MANY_ROWS = 20, FEW_ROWS = 8;

export const starters = (sheet: Sheet): Question[] => once(sheet, "starters", () => make(sheet)).map((q) => JSON.parse(JSON.stringify(q)) as Question);

function make(sheet: Sheet): Question[] {
  if (sheet.rows < 2) return [];
  const columns = sheet.columns.map((c, i) => ({ c, i, words: splitName(c.name).map(single) }));
  const named = (i: number, words: RegExp): boolean => columns[i].words.some((w) => words.test(w));

  // The figure most people opened the file for.
  const figures = columns.filter(({ c, i }) => canAverage(c) && !isId(sheet, i) && spread(sheet, i).different > 1).map(({ c, i }) => {
    const { filled } = spread(sheet, i), adds = canAdd(c) && !isLevel(sheet, i);
    let worth = adds ? 10 : 0;
    if (isMoneyColumn(sheet, i)) worth += 5;
    if (named(i, /^(total|amount|spent|revenue|sale|cost|out)$/)) worth += 4;
    if (named(i, /^(total|subtotal)$/)) worth += 2;
    if (named(i, /^(tax|vat|shipping|tip|fee|unit|budget|planned)$/)) worth -= 4;
    if (named(i, /^(balance|year)$/)) worth -= 15;
    if (named(i, /^(hour|quantity|qty|score|rating)$/)) worth += 2;
    // A column that is mostly empty answers for few of the rows.
    return { i, adds, worth: worth * (0.4 + 0.6 * (filled / sheet.rows)) };
  }).sort((a, b) => b.worth - a.worth || a.i - b.i);

  const kinds = columns.filter(({ c, i }) => (c.kind === "text" || c.kind === "yesno") && !isId(sheet, i)).flatMap(({ c, i }) => {
    const { different, filled } = spread(sheet, i);
    // Notes, names met once, and columns that always say the same. In a few rows two cells that repeat are enough: four shops for six rows.
    if (different < 2 || filled < sheet.rows * 0.3 || different >= filled || different > Math.max(filled * 0.6, 2, sheet.rows <= FEW_ROWS ? filled - 2 : 0)) return [];
    let worth = different <= MANY ? 10 : different <= 40 ? 7 : 4;
    if (named(i, /^(category|type|status|kind|department|team|region|stage|group|country|city|source|channel|company|project|class)$/)) worth += 4;
    if (named(i, /^(product|item|person|name|customer|client|employee|who|month|payee|merchant|shop|store|vendor|supplier|by)$/)) worth += 3;
    if (named(i, /^(description|note|comment|detail|remark|address|title)$/)) worth -= 3;
    if (c.kind === "yesno") worth -= 2;
    return [{ i, different, worth: worth * (0.4 + 0.6 * (filled / sheet.rows)) }];
  }).sort((a, b) => b.worth - a.worth || a.i - b.i);

  const everything = Array.from({ length: sheet.rows }, (_, r) => r);
  const dates = columns.filter(({ c, i }) => {
    if (c.kind !== "date") return false;
    const { state } = keysOf(sheet, i);
    let filled = 0;
    for (const s of state) if (s === NUMBER) filled++;
    return filled >= sheet.rows * 0.5 && split(sheet, { column: i }, everything, false).labels.length > 1;
  }).sort((a, b) => Number(named(b.i, /^(date|day|when|created|ordered)$/)) - Number(named(a.i, /^(date|day|when|created|ordered)$/)) || Number(named(a.i, /^(birthday|birth|dob|due|expiry|updated)$/)) - Number(named(b.i, /^(birthday|birth|dob|due|expiry|updated)$/)) || a.i - b.i);

  // Money in and money out added together say little; what went out is what people look for.
  const went = outgoing(sheet), spent: Question["only"] = went && figures[0] && isMoneyColumn(sheet, figures[0].i) ? [{ column: went.col, is: "any", values: [went.value] }] : [];
  const out: Question[] = [], add = (q: Question): void => {
    const checked = fits(sheet, q), by = checked?.by;
    // It is offered in words ("each month"), so it stays by the month when a row more or less would call for another step.
    if (by && sheet.columns[by.column].kind === "date") by.every ??= everyFor(sheet, by.column, keep(sheet, checked.only));
    if (checked && !out.some((o) => JSON.stringify(o) === JSON.stringify(checked))) out.push(checked);
  };
  const by = (k: { i: number; different: number }): Pick<Question, "by" | "order" | "top"> => ({ by: { column: k.i }, ...(calendarOf(sheet, k.i) ? { order: "own" } : { order: "most", ...(k.different > MANY ? { top: 10 } : {}) }) });
  const [first, second, third] = kinds.filter(({ i }) => columns[i].c.kind === "text"), [figure, other] = figures.filter((f) => f.worth >= 0), when = dates[0];
  const measure = figure && { of: figure.adds ? "sum" : "average", column: figure.i } as const;
  /** What is not paid yet, who was not there: the rarer answer of a yes/no column, for each person or kind. */
  const flagged = (m: Question["measure"]): void => {
    const flag = columns.find(({ c, i }) => c.kind === "yesno" && !isId(sheet, i)), who = kinds.find(({ i }) => isWho(sheet, i)) ?? first;
    if (!flag || !who) return;
    const answers = new Map<number, { value: string; count: number }>();
    for (const v of values(sheet, flag.i)) { const at = everything.find((r) => sheet.text(r, flag.i).trim() === v.value), k = at === undefined ? null : sheet.key(at, flag.i); if (k !== null && !answers.has(k)) answers.set(k, v); }
    const [yes, no] = [answers.get(1), answers.get(0)];
    if (!yes || !no) return;
    const { code } = wordsOf(sheet, who.i), q: Question = { measure: m, only: [{ column: flag.i, is: "any", values: [yes.count < no.count ? yes.value : no.value] }], ...by(who) };
    if (new Set(keep(sheet, q.only).map((r) => code[r])).size > 1) add(q);
  };

  if (measure) {
    const only = (k: { i: number }): Question["only"] => k.i === went?.col ? [] : spent;
    if (first) add({ measure, only: only(first), ...by(first) });
    // Salaries by the year people started add up to nothing anyone asks for; how many started does.
    if (when) add({ measure: named(when.i, /^(start|started|end|ended|birth|birthday|hire|hired|join|joined|expiry)$/) ? { of: "rows" } : measure, by: { column: when.i }, only: spent, order: "own" });
    flagged(measure.of === "sum" && isMoneyColumn(sheet, measure.column) ? measure : { of: "rows" });
    // A long list has a few rows that stand out, and they are what people scroll for.
    if (measure.of === "sum" && sheet.rows >= MANY_ROWS) add({ measure: { of: "rows" }, only: spent, pick: { column: measure.column, down: true, top: 5 } });
    if (second) add({ measure, only: only(second), ...by(second) });
    if (other && (when || first)) add({ measure: { of: other.adds ? "sum" : "average", column: other.i }, only: [], ...(when && other.adds ? { by: { column: when.i }, order: "own" } : first ? by(first) : {}) });
    if (first) add({ measure: { of: "rows" }, only: [], ...by(first) });
    add({ measure, only: [] });
    if (measure.of === "sum") add({ measure: { of: "average", column: measure.column }, only: [] });
    add({ measure: { of: "highest", column: measure.column }, only: [] });
  } else {
    if (first) add({ measure: { of: "rows" }, only: [], ...by(first) });
    flagged({ of: "rows" });
    if (second) add({ measure: { of: "rows" }, only: [], ...by(second) });
    if (when) add({ measure: { of: "rows" }, by: { column: when.i }, only: [], order: "own" });
    if (third) add({ measure: { of: "rows" }, only: [], ...by(third) });
    // A list of names has little to add up; how many of them lack something is worth knowing.
    for (const { c, i } of columns) {
      const { filled } = spread(sheet, i);
      if (out.length < MOST && filled < sheet.rows && filled > 0 && c.name && !/^Column \d+$/.test(c.name) && !isId(sheet, i)) add({ measure: { of: "rows" }, only: [{ column: i, is: "empty" }] });
    }
  }
  return out.slice(0, MOST);
}
