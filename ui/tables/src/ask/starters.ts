// The questions worth asking of a table nobody has asked anything of yet. Each has to lead to an answer that says something:
// more than one group, never a group for each row, and never a figure about an order number or a phone number.
import type { Question, Sheet } from "../types";
import { keysOf, NUMBER, once } from "./cells";
import { canAdd, canAverage, fits } from "./fits";
import { calendarOf, split } from "./groups";
import { values } from "./rows";
import { isId, isLevel, isMoneyColumn, isWho, single, splitName, spread } from "./names";

const MOST = 4, MANY = 12;

export const starters = (sheet: Sheet): Question[] => once(sheet, "starters", () => make(sheet)).map((q) => structuredClone(q));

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
    // Notes, names met once, and columns that always say the same.
    if (different < 2 || filled < sheet.rows * 0.3 || different >= filled || different > Math.max(filled * 0.6, 2) || (sheet.rows > 8 && filled / different < 1.5)) return [];
    let worth = different <= MANY ? 10 : different <= 40 ? 7 : 4;
    if (named(i, /^(category|type|status|kind|department|team|region|stage|group|country|city|source|channel|company|project|class)$/)) worth += 4;
    if (named(i, /^(product|item|person|name|customer|client|employee|who|month|payee|merchant|by)$/)) worth += 3;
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

  const out: Question[] = [], add = (q: Question): void => {
    const checked = fits(sheet, q);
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
    if (yes && no) add({ measure: m, only: [{ column: flag.i, is: "any", values: [yes.count < no.count ? yes.value : no.value] }], ...by(who) });
  };

  if (measure) {
    if (first) add({ measure, only: [], ...by(first) });
    if (when) add({ measure, by: { column: when.i }, only: [], order: "own" });
    flagged(measure.of === "sum" && isMoneyColumn(sheet, measure.column) ? measure : { of: "rows" });
    if (second) add({ measure, only: [], ...by(second) });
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
