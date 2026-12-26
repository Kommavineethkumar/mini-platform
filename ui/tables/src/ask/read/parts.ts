// Questions that do more than work out one figure for each of something: a part of the whole, a look at the biggest few rows, a
// limit on what the groups come to, an average over them. Each of these turns the plain meaning of the words around it: "lunch"
// is no condition in "what percentage is lunch". So they are read before conditions and groups are.
import type { Measure } from "../../types";
import { canAdd, canAverage } from "../fits";
import { keysOf, NUMBER } from "../cells";
import { QUIET, SPENDING } from "../lexicon";
import { isId, isLevel, isMoneyColumn, isPieces, isRowNumber, isWho, single, splitName } from "../names";
import { figureStep } from "../say";
import { namedInPart } from "../vocabulary";
import { LIMITS } from "./conditions";
import type { Draft } from "./draft";
import { ROWS, SPEND, UNIT, unitOf } from "./words";

/** Small words between the parts of a phrase. */
const SOFT = "(?:(?:the|a|an|our|my|your|their|its|we|i|they|you|us|all|in|on|of|for|to|by|from|with|do|did|does|is|has) )*";
const VERB = "(?:spend|spent|bought|buy|paid|pay|ordered|sold|worked|work|logged|made|had|earned)";
/** The same small words after one. */
const THEN = "(?: (?:the|a|an|our|my|your|their|its|we|i|they|you|us|all|in|on|of|for|to|by|from|with|do|did|does|is|has))*";

// ------------------------------------------------------------------------------------------------ shares

/** "What percentage of the spending is lunch", "Lin's share of the food", "share of Amount for each Category". */
export function readShares(draft: Draft): void {
  const { line, sheet } = draft, P = "(?:percent|share)";
  if (!line.has(P)) return;
  // A column of percentages, or of shares in a company: then the word most likely means that.
  if (["percent", "percentage", "share", "proportion"].some((w) => namedInPart(sheet, [w]).length) || line.has(`(?:average|median|highest number of) ${P}`)) { draft.doubt = true; return; }
  draft.share = true;
  line.take(`(?:has|with|gets|makes|is|had|takes|take) ${SOFT}(highest|lowest|most|fewest) ${P}(?: of)?`, (m) => { draft.order = /lowest|fewest/.test(m[1]) ? "least" : "most"; return ";"; });
  line.take(`(?:(?:what|which|how much|how many|as|in|the|a|give|show) )*${P}s?(?: (?:of|for|in))?(?: the total(?= per| ;|$))?`, () => "share");

  /** The group that is asked about. Its column is what the whole is split by. */
  const mark = (column: number, value: string): string | null => {
    if (!draft.setBy(column)) return null;
    draft.mark = [value];
    return ";";
  };
  const strong = "(?:(?:is|goes|go|went|comes|come|came|that|which|did|does|do|was|live|lives) )+(?:(?:on|to|from|for|by|in|with|the|spent|made|up|of|has|a|live|lives|an|done) )*";
  const yes = (m: RegExpExecArray, col: string, not: boolean): string | null => {
    const c = line.ref(m[Number(col)], "col")?.cols.find((i) => draft.kind(i) === "yesno");
    return c === undefined ? null : mark(c, draft.yesno(c, !not));
  };
  const un = (word: string): number | null => { const c = namedInPart(sheet, [word]).filter((i) => draft.kind(i) === "yesno"); return c.length === 1 ? c[0] : null; };
  const value = (v: string): string | null => {
    const ref = line.ref(v, "value");
    if (!ref || ref.has) return null;
    if (ref.hits.length > 1 || ref.doubt) draft.doubt = true;
    return mark(ref.hits[0].col, ref.hits[0].value);
  };
  if (line.has("(?:per|by|across|which)")) { line.take("share", () => ";"); return; }
  // "What percentage of the time was Mia present": Mia says which rows, and "present" is asked about.
  line.take(`(?:is|was|did|has) (V\\d+)(?: is| was| been)* (not )?(C\\d+)`, (m) => { const got = yes(m, "3", !!m[2]); return got && m[1]; });
  if (!draft.mark) line.take(`${strong}(not )?(C\\d+)`, (m) => yes(m, "2", !!m[1]));
  if (!draft.mark) line.take(`${strong}un(\\p{Ll}{3,})`, (m) => { const c = un(m[1]); return c === null ? null : mark(c, draft.yesno(c, false)); });
  if (!draft.mark) line.take(`(?<=share )(?:(?:the|our|all) )*(?:(${ROWS}) )?(not )?(C\\d+)`, (m) => { const got = yes(m, "3", !!m[2]); return got && (m[1] ?? got); });
  // The last one after a verb is what is asked about; those before it say which rows.
  const last = [...line.marks].reverse().find((w) => w[0] === "V") ?? "";
  if (!draft.mark) line.take(`${strong}(V\\d+)(?= (?:(?!V\\d)\\S+ )*$)`, (m) => value(m[1]));
  if (!draft.mark) line.take(`${strong}(V\\d+)`, (m) => draft.mark ? null : value(m[1]));
  if (!draft.mark) line.take(`(V\\d+) share`, (m) => { const got = value(m[1]); return got && "share"; });
  if (!draft.mark && line.marks.filter((w) => w[0] === "V").length === 1) line.take(`(?:from|for|on|by|to) (?:the )?(${last})`, (m) => value(m[1]));
  // "The percentage of food spending" may be of the food, or the food's.
  if (!draft.mark) draft.doubt = true;
  line.take("(?:of |for |in )?(?:the |all the )?times?", () => { if (draft.measure) return null; draft.measure = { of: "rows" }; return ";"; });
  line.take("share", () => ";");
}

/** What the whole is made of, once everything else has been read. */
export function readWhole(draft: Draft): void {
  const { line, sheet } = draft;
  if (!draft.share || draft.measure) return;
  line.take(`(?:total )?(${ROWS})`, (m) => { if (draft.measure || SPENDING.has(m[1]) || m[1] === "sales") return null; if (!draft.rowsAre(m[1])) draft.doubt = true; draft.measure = { of: "rows" }; return ";"; });
  line.take("(C\\d+)", (m) => {
    const ref = line.ref(m[1], "col");
    if (draft.measure || !ref || ref.cols.some((i) => draft.kind(i) === "number" || draft.kind(i) === "yesno")) return null;
    const counted = draft.counted(m[1]);
    if (!counted) return null;
    // Different orders have no parts: one of them can be in two groups. Its rows are the nearest thing.
    if (counted.of !== "rows") draft.doubt = true;
    draft.measure = { of: "rows" };
    return ";";
  });
  if (draft.measure || line.has(`(?:total|C\\d+|sales|revenue|turnover|amount|value|${SPEND})`)) return;
  // Nothing said of what. In a table without amounts only the rows can be meant.
  const adds = sheet.columns.some((c, i) => canAdd(c) && !isId(sheet, i) && !isLevel(sheet, i));
  if (adds) return;
  draft.measure = { of: "rows" };
}

// ------------------------------------------------------------------------------------------------ limits on groups

/** "People who spent over 100 in total", "categories with fewer than 3 rows", "months where we spent more than 150". */
export function readGroupLimits(draft: Draft): void {
  const { line, sheet } = draft;
  for (const [cmp, limits] of LIMITS) line.take(`(?:(?:and|then|keep|only|show) )*results (?:of )?${cmp}`, (m) => {
    const [a, b] = m.slice(1).filter(Boolean).map((n) => line.ref(n, "number"));
    if (!a || draft.results) return null;
    draft.results = (step) => limits(a.n, b?.n ?? a.n, step);
    return ";";
  });
  if (line.has("(?:how|count|number) (?:many )?(?:of )?(?:the )?(?:different )?C\\d+")) return;
  const link = `(?:(?:that|which|who|where|with|when|has|is|having|whose|there|we|i|they|did|do|does|the|their|our|a|in|only) )*`;
  const lead = "(?:which|what|any|all|the|show|list|find|only)";
  for (const [cmp, limits] of LIMITS) {
    if (cmp.startsWith("(?:exactly")) continue;
    line.take(`(?:${lead} )*(C\\d+|${UNIT}) ${link}(?:(average|median|total|number of|count of) ${SOFT})?(?:(C\\d+|ordered|sold|worked|logged|made|${SPEND}|${ROWS}) )?(?:(?:is|of|for|at|on|a|the|to|has) )*${cmp}(?: (?:(?:different|of the) )?(C\\d+|V\\d+|${ROWS}|${SPEND}|times))?( (?:in total|total|altogether|overall|together|combined))?`, (m) => {
      const marks = [...m.slice(1)], [group, sums, before] = marks, whole = marks.pop(), after = marks.pop(), ns = marks.slice(3).filter(Boolean).map((x) => line.ref(x, "number"));
      const [a, b] = ns, steps = !group.startsWith("C");
      if (draft.by || !a || (ns.length > 1 && !b)) return null;
      const measure = figureOf(draft, sums ?? (whole ? "total" : undefined), before, after);
      if (!measure) return null;
      const by = steps ? draft.dateColumn() : draft.grouper(group);
      if (by === null) return null;
      const { from, to } = limits(a.n, b?.n ?? a.n, figureStep(sheet, measure));
      if ((from === undefined && to === undefined) || (from !== undefined && to !== undefined && from > to)) return null;
      // "People who spent over 100" may each have done so in one go. In a month nobody does, nor where no row reaches that far.
      if (measure.of === "sum" && !sums && !whole && !steps && from !== undefined) { const { key, state } = keysOf(sheet, measure.column); if (key.some((k, r) => state[r] === NUMBER && k >= from)) draft.doubt = true; }
      if (measure.of === "sum" && isLevel(sheet, measure.column) && !sums) draft.doubt = true;
      if (ns.some((n) => n?.percent) || (ns.some((n) => n?.money) && !("column" in measure && isMoneyColumn(sheet, measure.column)))) draft.doubt = true;
      // Whatever stood before it asked for something of these groups, and not for the groups.
      const first = line.marks.indexOf(group);
      if (line.marks.slice(0, first).some((w) => !QUIET.has(w) && !new RegExp(`^${lead}$|^(who|list|find)$`).test(w))) draft.doubt = true;
      draft.setBy(by, steps ? unitOf(group) : undefined);
      draft.measure = measure;
      draft.groupsWhere = { ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) };
      return after?.startsWith("V") ? after : ";";
    });
  }
}

/** The figure that "average C over 5", "over 5 C", "3 lunches" or "spent over 100" speaks of. Null when it is one of the rows. */
function figureOf(draft: Draft, sums: string | undefined, before: string | undefined, after: string | undefined): Measure | null {
  const { line, sheet } = draft, isRows = (w: string | undefined): boolean => !!w && new RegExp(`^(?:${ROWS}|times)$`).test(w) && !/^(sales)$/.test(w);
  const counting = /^(number|count)/.test(sums ?? "");
  const column = (mark: string): Measure | null => {
    const ref = line.ref(mark, "col"), will = (i: number): boolean => canAverage(sheet.columns[i]) && !isId(sheet, i);
    if (!ref) return null;
    if (counting || !ref.cols.some(will)) { const counted = draft.counted(mark); if (maybePieces(draft, counted)) draft.doubt = true; return counted; }
    const c = draft.col(mark, will);
    if (c === null) return null;
    if (sums === "average" || sums === "median") return { of: sums === "average" ? "average" : "middle", column: c };
    return canAdd(sheet.columns[c]) ? { of: "sum", column: c } : null;
  };
  const main = (spending: boolean): Measure | null => { const f = draft.figure(true, spending); if (!f) return null; if (!f.sure) draft.doubt = true; return { of: sums === "average" ? "average" : sums === "median" ? "middle" : "sum", column: f.col }; };
  if (after && isRows(after)) { if (after !== "times" && !draft.rowsAre(after)) draft.doubt = true; return { of: "rows" }; }
  if (after?.startsWith("V")) return { of: "rows" };
  if (after?.startsWith("C")) return column(after);
  if (before?.startsWith("C")) return sums ? column(before) : null;
  if (before && isRows(before) && !SPENDING.has(before)) return counting ? { of: "rows" } : null;
  // "Sold over 100": pieces, or money?
  if (before && /^(sold|worked|logged|made)$/.test(before)) draft.doubt = true;
  if (before || sums === "total") return main(SPENDING.has(before ?? ""));
  return null;
}

// ------------------------------------------------------------------------------------------------ the biggest few

const TOPS = "highest|lowest|top|bottom|latest|earliest|youngest|cheapest|most expensive|last|first", THINGS = "things|thing|items|ones|stuff";
/** "The 5 biggest expenses", "latest 10 payments", "the 3 cheapest lunches", "the order with the highest total". */
export function readPicks(draft: Draft): void {
  const { line, sheet } = draft;
  if (draft.by || draft.share || line.has("when")) return;
  /** What the rows are called: null when they are not rows but groups of them. */
  const rows = (noun: string, few: boolean): string | null => {
    if (noun.startsWith("V")) return noun;
    if (new RegExp(`^(?:${THINGS})$`).test(noun)) return ";";
    if (!noun.startsWith("C")) { if (!draft.rowsAre(noun)) draft.doubt = true; return ";"; }
    const counted = draft.counted(noun);
    if (counted?.of === "rows") return ";";
    // Two lines of one order are no two orders; but the one row with the lowest price does name the cheapest product.
    if (!counted || !few) return null;
    return ";";
  };
  /** A noun that names the rows themselves: "order", beside an Order ID or a column that only numbers the orders. */
  const names = (mark: string): boolean => { const ref = line.ref(mark, "col"); return !!ref && (ref.part || (!!ref.cols.length && ref.cols.every((i) => isRowNumber(sheet, i) && draft.kind(i) === "number"))); };
  const plural = (mark: string): boolean => /[^s]s$/i.test(line.raws[line.marks.indexOf(mark)] ?? "");
  const pick = (word: string, n: string | undefined, named: number | null, { whole = false, who = false, many = false } = {}): boolean => {
    const top = n === undefined ? 1 : line.ref(n, "number")?.n ?? 0, timely = /latest|earliest|last|first/.test(word);
    if (draft.pick || !Number.isInteger(top) || top < 1) return false;
    // "The latest expenses" are more than one, and nobody said how many.
    if (n === undefined && many) draft.doubt = true;
    let column = named, down = /highest|top|latest|expensive|last/.test(word);
    // The oldest people are not those who came first.
    if (named === null && (word === "youngest" || (word === "earliest" && who && /\boldest\b/.test(draft.typed)))) {
      const age = (words: RegExp): number => sheet.columns.findIndex((c, i) => (c.kind === "number" || c.kind === "date") && splitName(sheet.columns[i].name).some((w) => words.test(w)));
      const years = age(/^age$/), born = age(/^(birth|birthday|born|dob|birthdate)$/);
      if (years < 0 && born < 0) return false;
      column = years >= 0 ? years : born;
      down = (word !== "youngest") === (years >= 0);
    } else if (column === null && timely) column = draft.dateColumn();
    else if (column === null) {
      // A cheap product has a low price. A cheap order comes to little.
      const each = /cheapest|expensive/.test(word) ? draft.price() : null, f = each && !whole ? each : draft.figure(true);
      if (whole && each && each.col !== f?.col) draft.doubt = true;
      if (!f) return false;
      if (!f.sure) draft.doubt = true;
      column = f.col;
    }
    if (column === null) return false;
    draft.pick = { column, down, top };
    return true;
  };
  const number = (mark: string | undefined, timely = false): number | null => mark ? draft.col(mark, (i) => timely ? draft.kind(i) === "date" : draft.kind(i) === "number") : null;
  /** "The total of the 3 biggest" is about their amounts. */
  const figure = (word: string | undefined): void => { if (word && draft.pick) { const c = draft.pick.column; if (canAverage(sheet.columns[c])) draft.measure = { of: word === "total" ? "sum" : word === "average" ? "average" : "middle", column: c }; else draft.doubt = true; } };
  const of = "(?:(total|average|median) (?:(?:of|for|the|our|amount) )*)?", noun = `C\\d+|V\\d+|${ROWS}|${THINGS}`;

  // "The 3 rows with the highest quantity", "the order with the highest total", "which 3 rows have the largest quantity".
  line.take(`${of}(?:(?:which|what|the) )*(?:(N\\d+) )?(${noun}) (?:(?:with|that|has|is) )+(?:the )?(highest|lowest|most|fewest|latest|earliest) (C\\d+)`, (m) => {
    const timely = /latest|earliest/.test(m[4]), column = number(m[5], timely);
    // "Which product has the highest price" asks for a figure of each, and "the most hours" for sums.
    if (column === null || (!m[2] && (/which|what/.test(m[0]) || (m[3][0] !== "C" && m[3] !== "row"))) || /most|fewest/.test(m[4])) return null;
    const left = rows(m[3], false);
    if (left === null || !pick(m[4], m[2], column)) return null;
    figure(m[1]);
    return left;
  });
  // "5 biggest expenses", "top 3 expenses by amount", "3 cheapest lunches", "the three highest salaries".
  line.take(`${of}(?:the )?(?:(${TOPS}) (N\\d+)|(N\\d+) (${TOPS}))(?: paid)? (${noun})(?: (?:scores?|values?|amounts?|ones))?(?: by (?:the )?(C\\d+))?`, (m) => {
    const word = m[2] ?? m[5], n = m[3] ?? m[4], ref = line.ref(m[6], "col"), timely = /latest|earliest|last|first/.test(word);
    if (ref && !m[7] && ref.cols.some((i) => draft.kind(i) === (timely ? "date" : "number")) && !names(m[6])) { const c = number(m[6], timely); if (c === null || !pick(word, n, c)) return null; figure(m[1]); return ";"; }
    const left = rows(m[6], false);
    if (left === null) return null;
    const by = m[7] ? number(m[7]) : null;
    if ((m[7] && by === null) || !pick(word, n, by, { who: !!ref?.cols.some((i) => isWho(sheet, i)), whole: names(m[6]) || new RegExp(`^(?:${ROWS})$`).test(m[6]) })) return null;
    // The first rows of a file, or the first in time?
    if (/last|first/.test(word)) draft.doubt = true;
    figure(m[1]);
    return left;
  });
  line.take(`which C\\d+ (?:is|are) the (?:(N\\d+) )?(youngest|earliest)|(?:the )?(youngest|earliest) (C\\d+)`, (m) => {
    const person = m[4] ? line.ref(m[4], "col")?.cols.some((i) => isWho(sheet, i)) : true;
    if (!person || (/earliest/.test(m[2] ?? m[3]) && !/\boldest\b/.test(draft.typed)) || (m[4] && draft.counted(m[4])?.of !== "rows")) return null;
    return pick(m[2] ?? m[3], m[1], null, { who: true }) ? ";" : null;
  });
  // "The biggest order": one row, where the table has a row for each.
  line.take(`(?:(?:what|which|the) )*(highest|lowest) (C\\d+)(?! (?:C\\d|number|count))`, (m) => {
    if (!names(m[2]) || plural(m[2]) || draft.counted(m[2])?.of !== "rows") return null;
    return pick(m[1], undefined, null, { whole: true }) ? ";" : null;
  });
  // One thing, that is to be named rather than measured.
  line.take(`(?:(?:what|which|the) )*(cheapest|most expensive) (${THINGS}|C\\d+)`, (m) => { const left = rows(m[2], true); if (left === null) return null; const whole = names(m[2]); if (whole && draft.counted(m[2])?.of !== "rows") draft.doubt = true; return pick(m[1], undefined, null, { whole, many: plural(m[2]) }) ? left : null; });
  line.take(`(?:the )?latest (${ROWS}|C\\d+|V\\d+)`, (m) => { if (line.ref(m[1], "col")?.cols.some((i) => draft.kind(i) === "date" && !line.ref(m[1], "col")?.part)) return null; const left = rows(m[1], false); return left !== null && pick("latest", undefined, null, { many: plural(m[1]) }) ? left : null; });
  if (draft.pick) { if (!draft.measure && !line.has("how much|total|average|median")) draft.measure = { of: "rows" }; line.take(`(?:that )?(?:we |i |they )*${VERB}(?= |$)`, () => ";"); line.take("list|find", () => ";"); }
}

/** Kinds of things, or pieces of them? "More than 2 products" may be three lamps, in a table that knows how many. */
const maybePieces = (draft: Draft, m: Measure | null): boolean => m?.of === "different" && splitName(draft.sheet.columns[m.column].name).some((w) => /^(product|item|article)$/.test(single(w))) && draft.sheet.columns.some((_, i) => isPieces(draft.sheet, i));

// ------------------------------------------------------------------------------------------------ averages over groups

/** "Average spend per month": what each month comes to, averaged. Once it is known what the groups are. */
export function readMeans(draft: Draft): void {
  const { line, sheet } = draft, by = draft.by;
  if (!by || draft.measure || draft.share || draft.pick || draft.which || draft.top !== undefined || !line.has("average")) return;
  const steps = !!by.every && by.every !== "weekday", used = (measure: Measure): string => { draft.measure = measure; draft.mean = true; return ";"; };
  // How many of something, on average: every group has one such number.
  const then = "(?:(?:;|,|the|a|our|we|have|has|is|in|of|for|all) )*";
  line.take(`(?:on )?average ${then}total ${then}(C\\d+)`, (m) => {
    if (draft.measure || (!steps && !m[0].startsWith("on "))) return null;
    const c = draft.col(m[1], (i) => canAdd(sheet.columns[i]));
    return c === null ? null : used({ of: "sum", column: c });
  });
  line.take(`(?:on )?average ${then}(?:number|count) of different (?:values? (?:of|in) )?(C\\d+)`, (m) => { const c = draft.measure ? null : draft.col(m[1]); return c === null ? null : used({ of: "different", column: c }); });
  line.take(`(?:on )?average ${then}(?:number|count)(?: of)? ${SOFT}(C\\d+|V\\d+|${ROWS})|how many ${SOFT}(C\\d+|${ROWS}) (?:(?!average)\\S+ )*?(?:on )?average`, (m) => {
    const noun = m[1] ?? m[2];
    if (draft.measure) return null;
    if (m[2] && / [CVNTF]\d* /.test(m[0].slice(m[0].indexOf(m[2]) + m[2].length))) return null;
    if (noun.startsWith("V")) { used({ of: "rows" }); return noun; }
    if (!noun.startsWith("C")) { if (!draft.rowsAre(noun)) draft.doubt = true; return used({ of: "rows" }); }
    const ref = line.ref(noun, "col"), sums = ref?.cols.filter((i) => canAdd(sheet.columns[i]) && !isId(sheet, i)) ?? [];
    if (sums.length) return steps && sums.length === 1 && !isLevel(sheet, sums[0]) ? used({ of: "sum", column: sums[0] }) : null;
    const counted = draft.counted(noun);
    if (maybePieces(draft, counted)) draft.doubt = true;
    return counted && used(counted);
  });
  if (draft.measure || !steps) return;
  // Money, or whatever the table is about, of each month. An "average amount per month" may well be the average of the rows, so
  // only words that speak of all of it will do: "average spend per month", "how much do we spend a month on average".
  const spends = line.marks.find((w) => SPENDING.has(w));
  if (line.has(`(?:number|count|amount|value|${ROWS.split("|").filter((w) => !SPENDING.has(w)).join("|")}|C\\d+)`)) return;
  // "Average payments per month": how many, or how much?
  if (spends && /^(payments|purchases|pay|costs?|worth)$/.test(spends)) draft.doubt = true;
  const main = draft.figure(!!spends, !!spends);
  if (!main) return;
  if (!main.sure) draft.doubt = true;
  used({ of: "sum", column: main.col });
  line.take(`(?:how much )?${SOFT}(?:on )?average(?: total)?${THEN}`, () => ";");
  line.take(`how much|total|(?:a|the)(?= ;)`, () => ";");
}
