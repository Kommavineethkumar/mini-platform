// What is left over in the end, and whether the whole is sure enough to say so.
import type { Filter, Question } from "../../types";
import { codeOf, keysOf, NUMBER, wordsOf } from "../cells";
import { fits } from "../fits";
import { canBeLatest, orderOf } from "../groups";
import { ALIKE, COMMON, MEMBERS, PEOPLE, QUIET, ROW, ROW_OF, SPENDING } from "../lexicon";
import { plain } from "../line";
import { isMoneyColumn, isPieces, outgoing, qualityOf, single, splitName } from "../names";
import { keep } from "../rows";
import { figureStep, stepOf } from "../say";
import { DAY } from "../show";
import { namedInPart } from "../vocabulary";
import type { Draft } from "./draft";
import { ROWS, SPEND } from "./words";

export interface Reading { question: Question | null; sure: boolean; missed: string[]; /** A column that was asked for as well, where the question already has one answer for each of another. */ second?: number }

export function settle(draft: Draft): void {
  const { line, sheet } = draft;
  // "Paid orders", "how many are present": a yes/no column named on its own is a yes.
  line.take("(?:(?:that|which|where|if|when|is|has|with) )*(C\\d+)", (m, at) => {
    const ref = line.ref(m[1], "col"), c = ref?.cols.find((i) => draft.kind(i) === "yesno");
    if (c === undefined || draft.by?.column === c) return null;
    // "How much was paid" may only be a way to ask how much.
    if (draft.measure?.of === "sum" && SPENDING.has(line.raws[line.marks.indexOf(m[1])]?.toLowerCase())) draft.doubt = true;
    return draft.where(at, { column: c, is: "any", values: [draft.yesno(c, true)] });
  });
  // "The total of open orders": the orders are the rows. So are the people in "the average age of remote people".
  if (draft.measure) line.take("C\\d+", (m) => {
    // "People who spent over 100" are not just any people: what is said of them is still to be told apart from the rows.
    if (draft.unsaidLimit) draft.doubt = true;
    const ref = line.ref(m[0], "col"), raw = single(line.raws[line.marks.indexOf(m[0])]?.toLowerCase() ?? "");
    return ref?.part || (draft.measure?.of !== "rows" && draft.measure?.of !== "different" && (PEOPLE.has(raw) || MEMBERS.has(raw)) && draft.only.length) ? ";" : null;
  });
  // "Unpaid orders from Leeds", where each row has an order number of its own: those rows.
  else if (draft.only.length && !draft.by && !draft.pick && !draft.compare) line.take("C\\d+", (m) => {
    const raw = line.raws[line.marks.indexOf(m[0])]?.toLowerCase() ?? "";
    const counted = raw.endsWith("s") && !line.ref(m[0], "col")?.doubt ? draft.counted(m[0]) : null;
    if (!counted) return null;
    // "Suppliers in Leeds": each of them once, though they have many rows.
    if (counted.of !== "rows") draft.doubt = true;
    draft.measure ??= counted;
    return ";";
  });
  // "Started since 2020", "due this week": the word that says which date.
  for (const { filter } of draft.only) if (draft.kind(filter.column) === "date") {
    const names = splitName(sheet.columns[filter.column].name).map(single).filter((w) => w.length > 2 && !/^(date|day|time)$/.test(w));
    line.take("\\p{Ll}{3,}", (m) => names.some((w) => m[0].startsWith(w)) ? ";" : null);
  }
  // The figure or the group named a second time.
  line.take("C\\d+", (m) => { const cols = line.ref(m[0], "col")?.cols ?? [], used = [draft.by?.column, draft.measure && "column" in draft.measure ? draft.measure.column : undefined]; return cols.length === 1 && used.includes(cols[0]) ? ";" : null; });

  const of = draft.measure && "column" in draft.measure ? draft.measure.column : null, rich = sheet.columns.some((_, i) => isMoneyColumn(sheet, i)), counts = !draft.measure || draft.measure.of === "rows" || draft.measure.of === "different", money = of !== null && !counts ? isMoneyColumn(sheet, of) : rich;
  // Groups are drawn as bars anyway, so "as a chart" asks for nothing more. A line or a pie is not what comes, and stays named.
  if (draft.by) line.take("(?:(?:bar|column|as|in|on|with|make|draw|plot|a|an) )*(?:chart|graph|plot|bars)(?: of)?", () => ";");
  if (draft.by) line.take("(?:break|broken|split|breakdown)(?: down)?", () => ";");
  if (counts && rich) line.take("(?:ordered|purchased)", () => ";");
  if (draft.measure && money) line.take(`(${SPEND}|money|amount)`, (m) => {
    // "How much was paid", in a table that says what is paid and what is not.
    if (namedInPart(sheet, [m[1]]).some((c) => draft.kind(c) === "yesno")) draft.doubt = true;
    return ";";
  });
  if (draft.measure) line.take("(?:amount|value)(?: of)?", () => ";");
  const name = of === null ? [] : splitName(sheet.columns[of].name).map(single);
  if (draft.measure?.of === "sum" || draft.measure?.of === "average") line.take("(?:in |of |the )*total(?= (?!C))", () => draft.measure?.of === "sum" ? ";" : null);
  if (draft.measure?.of === "rows") line.take("in total", () => ";");
  for (const { filter } of draft.only) name.push(...splitName(sheet.columns[filter.column].name).map(single));
  if (name.some((w) => /^(hour|hr|time|shift|day)$/.test(w))) line.take("(?:work|worked|working|put in|log|logged)", () => ";");
  if (name.some((w) => ALIKE.some((l) => l.includes("quantity") && l.includes(w)))) line.take("(?:sold|sell|ordered|buy|bought)", () => ";");
  if (draft.measure?.of === "rows") {
    line.take(`(?:${ROWS}|times?)`, (m) => draft.rowsAre(m[0]) || /^times?$/.test(m[0]) ? ";" : null);
  }
  line.take("(?:(?:that|which|who|what) )(?:(?:is|has|did|do|was) )*(?=F )F", () => "F");
  line.take("(?:where|by|only|with|but|and|per|not only) F", (m) => m[0].startsWith("per") || m[0].startsWith("not") ? null : "F");
  line.take("F (?:only|alone|or) F", (m) => { if (/ or /.test(m[0])) { draft.doubt = true; return null; } return "F"; });
  line.take("how(?= (?:is|did|do) )", () => null);
  if (draft.which) line.take("which", () => ";");
}

/** Whether a condition was typed in the plural: "chairs", where the cells say "Chair". */
export function manyOf(draft: Draft, f: Filter): boolean {
  if (f.is !== "any") return false;
  const said = plain(draft.typed);
  return f.values.some((v) => { const last = plain(v).pop() ?? ""; return !said.includes(last) && said.some((w) => single(w) === last); });
}

/** Words that speak of money going out, and of no other. */
const GOING_OUT = /^(spen[dt]|spendings?|costs?|costed|paid|paying|expenses?|expensive|cheap|cheapest|payments?|purchases?|buy|bought)$/;
/**
 * A bank's list has money in above nought and money out below it, in one column. Spending is then what lies below: when only such rows
 * are kept, that is all there is to know, and "the most" is the lowest figure. Otherwise the ones below are the closest reading, and
 * the word is named. Where most rows lie above, those below are money given back, and nobody can say whether they count.
 */
function readOutgoing(draft: Draft, said: readonly string[], missed: string[]): void {
  const { sheet, measure } = draft, col = draft.pick?.column ?? (measure && measure.of !== "rows" && measure.of !== "different" ? measure.column : null), word = said.find((w) => GOING_OUT.test(w));
  if (col === null || word === undefined || !isMoneyColumn(sheet, col)) { if (draft.bothWays) draft.doubt = true; return; }
  const { key, state } = keysOf(sheet, col), side = (rows: readonly number[]): { above: number; below: number } => { let above = 0, below = 0; for (const r of rows) if (state[r] === NUMBER) { if (key[r] > 0) above++; else if (key[r] < 0) below++; } return { above, below }; };
  const all = side(Array.from({ length: sheet.rows }, (_, r) => r));
  if (!all.above || !all.below) return;
  const name = (): void => { draft.doubt = true; const raw = draft.line.raws.find((r) => plain(r).includes(word)); if (raw && !missed.length) missed.push(raw.split(" ").find((r) => plain(r).includes(word)) ?? raw); };
  if (all.below <= all.above) { name(); return; }
  const kept = side(keep(sheet, draft.only.map((o) => o.filter)));
  if (kept.above) { draft.only.push({ at: Number.MAX_SAFE_INTEGER, filter: { column: col, is: "between", to: -stepOf(sheet, col) } }); name(); }
  if (draft.order === "most" || draft.order === "least") draft.order = draft.order === "most" ? "least" : "most";
  else if (draft.by && !draft.order && draft.kind(draft.by.column) === "text" && orderOf(sheet, { measure: { of: "rows" }, only: [], by: draft.by }) === "most") draft.order = "least";
  if (measure?.of === "highest" || measure?.of === "lowest") draft.measure = { of: measure.of === "highest" ? "lowest" : "highest", column: col };
  if (draft.pick) draft.pick = { ...draft.pick, down: !draft.pick.down };
  // "Over 100" of what went out is under −100, and "more than in March" is less.
  if (draft.groupsWhere || draft.compare) name();
}

export function finish(draft: Draft, typed: string): Reading {
  const { line, sheet } = draft, missed = line.marks.flatMap((w, i) => QUIET.has(w) || w === "?" && !line.raws[i] ? [] : [line.raws[i]]).filter((w, i, all) => w && all.indexOf(w) === i);
  const understood = draft.measure || draft.by || draft.only.length || draft.pick || draft.compare;
  if (!understood) return { question: null, sure: false, missed: missed.length ? strange(draft, missed) : plain(typed) };
  if (!draft.measure) {
    // Something has to be worked out: what the table is about, or how many rows there are. Either is a guess.
    // "Expenses in January against February": which rows were named by what goes out or comes in, so it is their money.
    const whole = draft.share || draft.compare || draft.mean, went = outgoing(sheet), f = whole || (draft.by && draft.order) ? draft.figure(false) : null;
    if (!whole || !f?.sure || !draft.only.some((o) => o.filter.column === went?.col)) draft.doubt = true;
    // The best student has the best marks, not the most absences.
    const good = draft.by && draft.order && !draft.share && /\b(best|worst|top)\b/.test(draft.typed) ? qualityOf(sheet) : null;
    draft.measure = good !== null ? { of: "average", column: good } : f ? { of: "sum", column: f.col } : { of: "rows" };
  }
  // "Paid" was said, in a table that knows what is paid, and has come to nothing.
  const said = plain(typed);
  sheet.columns.forEach((c, i) => { if (c.kind === "yesno" && draft.by?.column !== i && !draft.only.some((o) => o.filter.column === i) && splitName(c.name).every((w) => said.includes(w))) draft.doubt = true; });
  // "Money in march": the column "Money in", or money, in March?
  if (draft.torn) draft.doubt = true;
  // "Money out and in": something was still to come.
  if (new RegExp(`(?:^| )(?:and|or|,)(?: (?!; |F )(?:${[...QUIET].filter((w) => /^\p{Ll}+$/u.test(w)).join("|")}))+ *$`, "u").test(line.marks.join(" ")) || /(?:^| )(?:and|or)$/.test(line.marks.join(" "))) draft.doubt = true;
  if (draft.unsaidLimit && (draft.by || draft.measure.of === "different")) draft.doubt = true;
  const dated = draft.by && draft.kind(draft.by.column) === "date", dates = (draft.measure.of === "highest" || draft.measure.of === "lowest") && draft.kind(draft.measure.column) === "date";
  if (draft.sorted === "latest" || draft.sorted === "earliest") {
    if (dates) draft.order = draft.sorted === "latest" ? "most" : "least";
    else if (draft.sorted === "latest" ? canBeLatest(sheet, draft.by ?? undefined) : dated) draft.order = draft.sorted === "latest" ? "latest" : "own";
    else missed.push(`${draft.sorted} first`);
  } else if (draft.sorted) { if (draft.by) draft.order = draft.sorted; else missed.push("first"); }
  if (draft.results) { if (draft.by && !draft.groupsWhere) draft.groupsWhere = draft.results(figureStep(sheet, draft.measure)); else draft.doubt = true; }
  // Of each category the five biggest, or the categories of the five biggest?
  if (draft.pick && (draft.by || draft.compare || draft.top !== undefined)) draft.doubt = true;
  if (draft.compare && draft.by) draft.doubt = true;
  // A share of an average, or of how many different ones there are, is no share.
  if (draft.share && draft.measure.of !== "sum" && draft.measure.of !== "rows") { draft.doubt = true; draft.share = false; }
  // "Average spend on Mondays": of the purchases made then, or of the Mondays?
  if (draft.measure.of === "average" && !draft.by && draft.only.some((o) => o.filter.is === "weekday")) draft.doubt = true;
  // The first five of nothing.
  if (draft.top !== undefined && !draft.by) missed.push(`top ${draft.top}`);
  // Chairs are pieces where a table knows how many pieces a row is.
  if (draft.measure.of === "rows" && !/\b(rows?|lines?|entries|records|times|often)\b/.test(draft.typed) && draft.only.some((o) => o.filter.is === "any" && manyOf(draft, o.filter))) {
    const pieces = sheet.columns.flatMap((_, i) => isPieces(sheet, i) ? [i] : []);
    if (pieces.length) { draft.doubt = true; draft.measure = { of: "sum", column: pieces[0] }; }
  }
  // In a table of money in and money out, spending is what went out.
  const out = outgoing(sheet);
  if (out && draft.measure.of !== "rows" && draft.measure.of !== "different" && draft.measure.column !== out.col && said.some((w) => /^(spen[dt]|spending|costs?|paid|pay)$/.test(w)) && draft.by?.column !== out.col && !draft.only.some((o) => o.filter.column === out.col)) {
    if (said.some((w) => /^(costs?|paid|pay)$/.test(w))) draft.doubt = true;
    draft.only.push({ at: -1, filter: { column: out.col, is: "any", values: [out.value] } });
  }
  // "Over 10 and under 50" is one span.
  for (let i = 0; i < draft.only.length; i++) for (let k = i + 1; k < draft.only.length; k++) {
    const a = draft.only[i].filter, b = draft.only[k].filter;
    if (a.is !== "between" || b.is !== "between" || a.column !== b.column) continue;
    const [low, high] = a.from !== undefined && a.to === undefined ? [a, b] : [b, a];
    if (low.from === undefined || low.to !== undefined || high.to === undefined || high.from !== undefined || low.from > high.to) continue;
    draft.only[i].filter = { column: a.column, is: "between", from: low.from, to: high.to };
    draft.only.splice(k, 1);
    k--;
  }
  // The same column cannot be over 10 in one place and under 5 in another without someone having meant "or".
  readOutgoing(draft, said, missed);
  const spans = draft.only.filter((o) => o.filter.is === "between").map((o) => o.filter.column);
  if (new Set(spans).size < spans.length) draft.doubt = true;

  // "What percentage of income goes on rent": no rent is in the income, so that is no part of it but one beside the other.
  if (draft.mark && draft.by) {
    const { code } = wordsOf(sheet, draft.by.column), marks = new Set(draft.mark.map((v) => codeOf(sheet, draft.by?.column ?? 0, v)));
    if (!keep(sheet, draft.only.map((o) => o.filter)).some((r) => marks.has(code[r]))) draft.doubt = true;
  }
  // A day without a purchase counts as nought here. Whoever asks for an average day may only mean the days there were any.
  if (draft.mean && draft.by?.every === "day" && quietDays(draft)) draft.doubt = true;

  const question = fits(sheet, {
    measure: draft.measure, ...(draft.by ? { by: draft.by } : {}), only: draft.only.sort((a, b) => a.at - b.at).map((o) => o.filter),
    ...(draft.by && draft.order ? { order: draft.order } : {}), ...(first(draft) ? { first: true } : {}), ...(draft.by && draft.top !== undefined ? { top: draft.top } : {}),
    ...(draft.share ? { share: true } : {}), ...(draft.mark ? { mark: draft.mark } : {}), ...(draft.pick ? { pick: draft.pick } : {}), ...(draft.groupsWhere ? { groupsWhere: draft.groupsWhere } : {}),
    ...(draft.compare ? { compare: draft.compare } : {}), ...(draft.mean ? { mean: true } : {}),
  });
  missed.push(...draft.hollow.filter((w) => !missed.includes(w)));
  const second = question?.by && missed.length === 1 ? line.ref(line.marks[line.raws.indexOf(missed[0])], "col")?.cols.find((c) => c !== question.by?.column && draft.grouper(line.marks[line.raws.indexOf(missed[0])]) === c) : undefined;
  return { question, sure: !!question && !draft.doubt && !missed.length, missed: strange(draft, missed), ...(second === undefined ? {} : { second }) };
}
/** Whether one of the groups is what is asked for, and nothing else was asked of them. */
const first = (draft: Draft): boolean => !!draft.by && (draft.which || draft.one) && !draft.sorted && (draft.order === "most" || draft.order === "least") && draft.top === undefined && !draft.share && !draft.mean && !draft.groupsWhere && !draft.pick && !draft.compare;

/** What to name as not understood: the words nobody knows here, when there are any. "Where" and a heading in "where the job is zebra" are not at fault. */
function strange({ line, hollow }: Draft, missed: string[]): string[] {
  const odd = new Set(line.marks.flatMap((w, i) => /^\p{L}/u.test(w) && !/^[CVNTQD]\d+$/.test(w) && !COMMON.has(w) && !QUIET.has(w) && !ROW.has(single(w)) && !ROW_OF.has(single(w)) ? [line.raws[i]] : []));
  const left = missed.filter((w) => odd.has(w) || hollow.includes(w));
  return left.length ? left : missed;
}

/** Whether there are days between the first and the last that no kept row is on. */
function quietDays({ sheet, by, only }: Draft): boolean {
  if (!by) return false;
  const { key, state } = keysOf(sheet, by.column), days = new Set<number>();
  for (const r of keep(sheet, only.map((o) => o.filter))) if (state[r] === NUMBER) days.add(Math.floor(key[r] / DAY));
  let low = Number.POSITIVE_INFINITY, high = Number.NEGATIVE_INFINITY;
  for (const d of days) { if (d < low) low = d; if (d > high) high = d; }
  return days.size > 0 && high - low + 1 > days.size;
}
