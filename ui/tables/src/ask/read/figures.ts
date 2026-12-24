// The figure that is asked for: adding up, averages, the largest, counting.
import { canAdd, canAverage } from "../fits";
import { ROW_OF, SPENDING } from "../lexicon";
import { isId, isLevel, isMoneyColumn, isWho, single } from "../names";
import { namedInFull } from "../vocabulary";
import { valueIs } from "./conditions";
import type { Draft } from "./draft";
import { LED, ROWS, SPEND, THE } from "./words";

/** "Compare Lin and Sam": the values become the groups. */
export function readCompared(draft: Draft): void {
  const { line } = draft, V = "V\\d+";
  if (!line.has("compare|versus")) return;
  line.take(`(?:between |for |of |in )*(${V}(?: (?:,|and|, and|with|to|versus|or) (?:the |for |in )*${V})+)`, (m, at) => {
    const marks = m[1].match(/V\d+/g) ?? [], refs = marks.map((v) => line.ref(v, "value"));
    const cols = refs[0]?.hits.map((h) => h.col).filter((c) => refs.every((r) => r?.hits.some((h) => h.col === c))) ?? [];
    if (!cols.length || (draft.by && draft.by.column !== cols[0])) return null;
    if (cols.length > 1) draft.doubt = true;
    draft.by ??= { column: cols[0] };
    line.take("compare", () => ";");
    return valueIs(draft, at, cols[0], marks, false);
  });
  if (draft.by) line.take("compare", () => ";");
  // "Compare people by hours", "compare categories".
  if (!draft.by) line.take("compare (?:the )?(C\\d+)", (m) => { const c = draft.col(m[1], (i) => draft.kind(i) !== "number"); if (c === null) return null; draft.by = { column: c }; return ";"; });
}

export function readFigure(draft: Draft): void {
  const { line } = draft, C = "(C\\d+)";
  if (draft.measure) { if (draft.measure.of === "sum") line.take("(?:how much|total)", () => ";"); if (draft.measure.of === "rows") line.take("how many", () => ";"); return; }
  const main = (money: boolean, spending = false): number | null => { const f = draft.figure(money, spending); if (f && !f.sure) draft.doubt = true; return f?.col ?? null; };
  const has = (): boolean => draft.measure !== null;

  line.take(`(?:(?:how many|count|number of|the) )*different (?:values? (?:of|in) )?(?:the )?${C}(?: is there)?`, (m) => { if (has()) return null; const c = draft.col(m[1]); if (c === null) return null; draft.measure = { of: "different", column: c }; return ";"; });

  // Averages. "Average orders per customer" is an average of counts, and "average spending per month" one of sums: neither can be asked.
  for (const of of ["average", "median"] as const) line.take(`(?:how much |on )?${of}(?: value)?${LED}(?: (${ROWS}|${SPEND}|amount|number|count)(?: of)?)?(?:${LED} ${C})?(?! (?:${ROWS}|number|count) )|${C}(?: on)? ${of}`, (m) => {
    if (has()) return null;
    if (/^(number|count)$/.test(m[1] ?? "")) return null;
    const mark = m[2] ?? m[3];
    if (m[1] && !mark && !SPENDING.has(m[1]) && !draft.rowsAre(m[1])) return null;
    // "Average order" is an amount; "average orders" may be how many.
    if (m[1] && !mark && /s$/.test(m[1]) && ROW_OF.has(single(m[1]))) draft.doubt = true;
    const c = mark ? draft.col(mark, (i) => canAverage(draft.sheet.columns[i])) : draft.onlyFigure()?.col ?? main(!!m[1] && SPENDING.has(m[1]), !!m[1] && SPENDING.has(m[1]));
    if (c === null) return null;
    if (draft.by?.every && of === "average" && !isLevel(draft.sheet, c)) draft.doubt = true;
    // "Average quantity per order": of its lines, or of what the orders come to?
    if (draft.by && of === "average" && isId(draft.sheet, draft.by.column) && !isLevel(draft.sheet, c)) draft.doubt = true;
    // "Average per person" may be each person's average, or the average of what the people add up to.
    if (draft.by && !mark) draft.doubt = true;
    draft.measure = { of: of === "average" ? "average" : "middle", column: c };
    return ";";
  });
  line.take("middle (?:value )?(?:of )?(?:the )?(C\\d+)", (m) => { if (has()) return null; const c = draft.col(m[1], (i) => canAverage(draft.sheet.columns[i])); if (c === null) return null; draft.measure = { of: "middle", column: c }; return ";"; });

  // The largest cell, or the latest day.
  line.take(`(?:the )?(highest|lowest|fewest|most|latest|earliest|first|last) (?:value (?:of|in) )?(?:single |ever )?(?:the )?${C}`, (m) => {
    if (has()) return null;
    const timely = /latest|earliest|first|last/.test(m[1]), c = draft.col(m[2], (i) => (draft.kind(i) === "date") === timely && /number|date/.test(draft.kind(i)));
    if (c === null || /most|fewest/.test(m[1])) return null;
    // "The latest orders" are to be shown, not to be given a date.
    if (timely && line.ref(m[2], "col")?.part && /s$/i.test(line.raws[line.marks.indexOf(m[2])] ?? "")) draft.doubt = true;
    draft.measure = { of: /highest|latest|last/.test(m[1]) ? "highest" : "lowest", column: c };
    return ";";
  });
  line.take(`(?:the )?(highest|lowest|most expensive|cheapest) (?:single |ever )?((?:F ?)+|${ROWS}|${SPEND}|amount)`, (m) => {
    if (has() || draft.which) return null;
    const each = /cheapest|expensive/.test(m[1]) && m[2][0] === "F" ? draft.price() : null, c = each?.sure ? each.col : main(true, SPENDING.has(m[2]));
    if (c === null) return null;
    if (m[2] !== "amount" && m[2][0] !== "F" && !draft.rowsAre(m[2]) && !SPENDING.has(m[2])) draft.doubt = true;
    draft.measure = { of: /lowest|cheapest/.test(m[1]) ? "lowest" : "highest", column: c };
    return ";";
  });
  line.take(`when (?:is |did )?(?=;)`, () => draft.measure && "column" in draft.measure && draft.kind(draft.measure.column) === "date" ? ";" : null);
  line.take(`when (?:is|did) (?:the )?(latest|earliest|first|last) (${ROWS}|C\\d+)`, (m) => {
    if (has()) return null;
    const c = draft.dateColumn();
    if (c === null || (!line.ref(m[2], "col") && !draft.rowsAre(m[2]))) return null;
    draft.measure = { of: /latest|last/.test(m[1]) ? "highest" : "lowest", column: c };
    return ";";
  });

  // Counting. Hours are added up even when they are asked for as "how many".
  const many = "(?:(?:what is the |the )?(?:total )?(?:how many|how often|number(?: of)?|count(?: up)?(?: of)?|counting))(?: (?:the|all|total|of|different))*";
  line.take(`${many}(?: F)* ${C}`, (m) => {
    if (has()) return null;
    const ref = line.ref(m[1], "col"), sums = ref?.cols.filter((i) => canAdd(draft.sheet.columns[i]) && !isId(draft.sheet, i) && !isMoneyColumn(draft.sheet, i)) ?? [];
    if (sums.length && !/count/.test(m[0])) { const c = draft.col(m[1], (i) => sums.includes(i)); if (c === null) return null; draft.measure = { of: "sum", column: c }; return ";"; }
    if (ref?.cols.some((i) => draft.kind(i) === "yesno")) { draft.measure = { of: "rows" }; return m[1]; }
    const counted = draft.counted(m[1]);
    if (!counted) return null;
    if (/^count (?!of )/.test(m[0]) && counted.of === "different" && single(line.raws[line.marks.indexOf(m[1])].toLowerCase()) === line.raws[line.marks.indexOf(m[1])].toLowerCase()) draft.doubt = true;
    // "Count the statuses" by status is the rows of each.
    draft.measure = counted.of === "different" && draft.by?.column === counted.column ? { of: "rows" } : counted;
    return ";";
  });
  line.take(`${many}(?: F)* (${ROWS})`, (m) => { if (has()) return null; if (!draft.rowsAre(m[1])) draft.doubt = true; draft.measure = { of: "rows" }; return ";"; });
  line.take(`${many}(?: times?)?`, () => { if (has()) return null; draft.measure = { of: "rows" }; return ";"; });

  const sum = (mark: string): string | null => {
    const ref = line.ref(mark, "col");
    if (has()) return null;
    if (!ref?.cols.some((i) => canAdd(draft.sheet.columns[i]))) {
      // Percentages have no total. Their average is the nearest thing that means something.
      const c = draft.col(mark, (i) => canAverage(draft.sheet.columns[i]));
      if (c === null) return null;
      draft.doubt = true;
      draft.measure = { of: "average", column: c };
      return ";";
    }
    const c = draft.col(mark, (i) => canAdd(draft.sheet.columns[i]));
    if (c === null) return null;
    // "Total price" is seldom the prices of one piece added up.
    if (isLevel(draft.sheet, c)) draft.doubt = true;
    draft.measure = { of: "sum", column: c };
    return ";";
  };
  // "The total value of stock" is no number of pieces.
  line.take(`total ${THE}(value|cost|amount|price|worth) ${THE}(C\\d+)`, (m) => { if (!line.ref(m[2], "col")?.cols.every((i) => isMoneyColumn(draft.sheet, i))) draft.doubt = true; return null; });
  line.take(`(?:add (?:up )?|total ${THE}(?:amount |value |cost )?(?:of )?${THE}|how much ${THE}(?:total )?(?:is )?${THE})${THE}${C}`, (m) => sum(m[1]));
  line.take(`${C} (?:in )?total`, (m) => sum(m[1]));
  line.take(`total ${THE}(?:number of )?${C}`, (m) => {
    const counted = has() ? null : draft.counted(m[1]);
    if (!counted) return null;
    if (!/ number /.test(m[0])) draft.doubt = true;
    draft.measure = counted;
    return ";";
  });
  // "Total orders" are counted; "total sales" is money.
  line.take(`total ${THE}(?:number of )?(${ROWS})`, (m) => {
    if (has() || SPENDING.has(m[1]) || m[1] === "sales") return null;
    if (!draft.rowsAre(m[1])) draft.doubt = true;
    draft.measure = { of: "rows" };
    return ";";
  });
  line.take(`(?:how much|total|add up)(?: ${THE}(?:in )?(total|sales|amount|money|value|${SPEND}))?`, (m, at) => {
    if (has()) return null;
    const spends = line.has(SPEND) || SPENDING.has(m[1] ?? ""), all = m[0].startsWith("how") ? [] : namedInFull(draft.sheet, ["total"]), named = all.filter((i) => canAdd(draft.sheet.columns[i]));
    // A column of that name is there and has no figures: another one added up in its place would look like the answer.
    if (/total/.test(m[0]) && all.length && !named.length) draft.hollow.push(line.raws[line.at.indexOf(at)] ?? "total");
    // What something costs, and what is left, are other questions than what was spent.
    if (/^how much/.test(m[0]) && /\bhow (much|many) of (the|our|my|this|it|that|all)\b|\b(does|do) .*\bcosts?\b|\bhave\W*$|\bdo (i|we|you|they) have\b/.test(draft.typed)) draft.doubt = true;
    const c = named.length === 1 && !m[1] ? named[0] : main(spends || /^(sales|money)$/.test(m[1] ?? ""), spends);
    if (c === null) return null;
    draft.measure = { of: "sum", column: c };
    return ";";
  });

  // No word for a figure, only its column: "amount by category", "Lin's hours".
  if (!has()) line.take(C, (m) => {
    const ref = line.ref(m[1], "col");
    if (has() || !ref?.cols.some((i) => draft.kind(i) === "number")) return null;
    const c = draft.col(m[1], (i) => canAverage(draft.sheet.columns[i]));
    if (c === null) return null;
    const adds = canAdd(draft.sheet.columns[c]) && !isLevel(draft.sheet, c);
    // A single word may only have been typed to find it.
    if (!adds || (!draft.by && !draft.only.length && !draft.compare)) draft.doubt = true;
    draft.measure = { of: adds ? "sum" : "average", column: c };
    return ";";
  });
  // "Spending by person", "expenses by month".
  if (draft.by || draft.only.length || draft.compare || line.has("compare")) line.take(`(${SPEND}|sales|revenue|turnover|amount|value)`, (m) => {
    if (has()) return null;
    const c = main(true, SPENDING.has(m[1]));
    if (c === null) return null;
    if (!SPENDING.has(m[1]) || !(draft.by || draft.compare) || /^(buy|bought|purchases|payments|pay|paid)$/.test(m[1])) draft.doubt = true;
    draft.measure = { of: "sum", column: c };
    return ";";
  });
  // "Orders by month", "people by group": how many there are of them.
  if (draft.by) line.take(C, (m) => {
    if (has()) return null;
    const ref = line.ref(m[1], "col"), counted = draft.counted(m[1]);
    if (!counted) return null;
    if (!ref?.part && !ref?.cols.some((i) => isWho(draft.sheet, i))) draft.doubt = true;
    draft.measure = counted;
    return ";";
  });
  if (!has() && (draft.by || draft.only.length)) line.take(`(${ROWS})`, (m) => { if (has()) return null; if (!draft.rowsAre(m[1]) || !draft.by) draft.doubt = true; draft.measure = { of: "rows" }; return ";"; });
}
