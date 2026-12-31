// Which rows: what is said of a column, a value on its own, a limit on a number.
import type { Sheet } from "../../types";
import { fold, keysOf, NUMBER, wordsOf } from "../cells";
import { canAdd } from "../fits";
import { COMMON } from "../lexicon";
import { plain } from "../line";
import { isId, isLevel, isMoneyColumn, isRowNumber } from "../names";
import { stepOf } from "../say";
import { namedInPart } from "../vocabulary";
import type { Draft } from "./draft";
import { ROWS } from "./words";

/** What kind of number it is, said in a word behind it: "50 dollars", "20 percent". */
export function readUnits(draft: Draft): void {
  const { line } = draft;
  line.take("(N\\d+) (?:dollars?|euros?|pounds?|rupees?|yen|usd|eur|gbp|inr|cents?|bucks)", (m) => m[1]);
  line.take("(N\\d+) percent", (m) => { const n = line.ref(m[1], "number"); return n && line.mark({ ...n, percent: true }); });
}

/** What is said of a column that is named: "status is open", "amount over 500", "no category", "what contains lunch". */
export function readConditions(draft: Draft): void {
  const { line } = draft, C = "(C\\d+)", V = "(V\\d+)", intro = "(?:(?:where|only|with|whose|if|when|that|which|and) )?(?:the )?";
  // "Average order total" is a total; "order" only says of what.
  line.take(`${C}(?= C\\d+ )`, (m) => { const ref = line.ref(m[1], "col"), next = line.ref(draft.next(m[1]), "col"); return ref?.part && next?.cols.some((i) => draft.kind(i) === "number") ? "the" : null; });
  line.take(`${C} (?:value|amount|worth)`, (m) => line.ref(m[1], "col")?.part ? "amount" : null);

  line.take(`${intro}${C} (not )?(?:do(?:es)? (not )?)?(?:contains|has|with|says?)(?: the word)? (Q\\d+|V\\d+|\\p{L}+)`, (m, at) => {
    const col = draft.line.ref(m[1], "col"), text = line.ref(m[4], "quote")?.text ?? line.ref(m[4], "value")?.has ?? (line.ref(m[4], "value") ? line.raws[line.marks.indexOf(m[4])] : /^\p{Ll}/u.test(m[4]) && !COMMON.has(m[4]) ? m[4] : undefined);
    if (!text || !col) return null;
    // "People who had lunch" are not people called Lunch.
    if (/ (has|with) /.test(m[0]) && m[4][0] !== "Q") return null;
    const c = draft.col(m[1]);
    if (c === null) return null;
    partOfWords(draft, c, text, m[4][0] === "Q");
    if (m[2] || m[3]) return hasNot(draft, at, c, text);
    return draft.where(at, { column: c, is: "has", text });
  });
  line.take(`(?:with |has )?(Q\\d+) in (?:the )?${C}`, (m, at) => { const q = line.ref(m[1], "quote"), c = draft.col(m[2]); return q && c !== null ? draft.where(at, { column: c, is: "has", text: q.text }) : null; });
  line.take(`(?:with |contains |that |which )*(Q\\d+)`, (m, at) => {
    const text = line.ref(m[1], "quote")?.text ?? "", cols = draft.sheet.columns.flatMap((c, i) => c.kind === "text" && valueInside(draft.sheet, i, text) ? [i] : []);
    if (cols.length !== 1) return null;
    return draft.where(at, { column: cols[0], is: "has", text });
  });
  line.take(`(?:do(?:es)? )?(not )?contains ${V}`, (m, at) => {
    const v = line.ref(m[2], "value");
    if (v?.hits.length !== 1) return m[1] ? "?" : null;
    const { col, value } = v.hits[0], text = v.has ?? value;
    partOfWords(draft, col, text);
    if (m[1]) return hasNot(draft, at, col, text);
    return draft.where(at, { column: col, is: "has", text });
  });

  // "Out of stock": none of it left.
  line.take(`(?:(?:is|are|what|which|all) )*out of ${C}`, (m, at) => { const c = draft.col(m[1], (i) => canAdd(draft.sheet.columns[i]) && !isRowNumber(draft.sheet, i)); return c === null ? null : draft.where(at, { column: c, is: "between", to: 0 }); });

  // "Status is empty or open" is one condition: as two, no row could ever hold both.
  line.take(`${intro}${C} (?:is )?(not )?(?:empty (?:or|nor) ${V}|${V} (?:or|nor) empty)`, (m, at) => {
    const hit = line.ref(m[3] ?? m[4], "value")?.hits.find((h) => line.ref(m[1], "col")?.cols.includes(h.col));
    return hit ? draft.where(at, { column: hit.col, is: m[2] ? "none" : "any", values: [hit.value, ""] }) : null;
  });
  // Its column beside it settles which value is meant.
  line.take(`${intro}${C} (?:is )?(not |except )?(?:is )?(?:in |for )?${V}((?: (?:,|or|and|nor|, or|, and) V\\d+)*)`, (m, at) => {
    const col = line.ref(m[1], "col"), hits = [m[3], ...(m[4].match(/V\d+/g) ?? [])].map((v) => ({ v, hit: line.ref(v, "value")?.hits.find((h) => col?.cols.includes(h.col)) }));
    const c = hits[0].hit?.col;
    if (c === undefined || hits.some((h) => h.hit?.col !== c)) return null;
    // "By country, excluding France" still asks for the countries.
    if (m[2] && /^(by|per|which|what|across)$/.test(draft.beforeAny(at))) return null;
    return valueIs(draft, at, c, hits.map((h) => h.v), !!m[2]);
  });
  line.take(`${intro}(?:in |for )?(?:the )?(V\\d+(?: (?:,|or|and|, or|, and) V\\d+)*) ${C}`, (m, at) => {
    const c = line.ref(m[2], "col"), marks = m[1].match(/V\d+/g) ?? [], col = line.ref(marks[0], "value")?.hits.find((h) => c?.cols.includes(h.col))?.col;
    if (col === undefined || !marks.every((v) => line.ref(v, "value")?.hits.some((h) => h.col === col))) return null;
    return /^(over|under|more|less|between)$/.test(draft.next(m[2])) ? null : valueIs(draft, at, col, marks, false);
  });

  line.take(`${intro}${C} (?:is )?(not )?(yes|no|true|false)`, (m, at) => {
    const c = line.ref(m[1], "col")?.cols.find((i) => draft.kind(i) === "yesno");
    return c === undefined ? null : draft.where(at, { column: c, is: "any", values: [draft.yesno(c, /yes|true/.test(m[3]) !== !!m[2])] });
  });
  line.take(`${intro}${C} is (not )?(empty|filled(?: in)?|given|set)`, (m, at) => { const c = draft.col(m[1]); return c === null ? null : draft.where(at, { column: c, is: (m[3] === "empty") !== !!m[2] ? "empty" : "filled" }); });
  line.take(`not (?:has|with)(?: (?:a|an|any))? ${C}`, (m, at) => { const c = draft.col(m[1], (i) => draft.kind(i) !== "yesno"); return c === null ? null : draft.where(at, { column: c, is: "empty" }); });
  line.take(`(?:(?:with|has) )?(no|without|not|empty|un|except)(?: (?:a|an|any|the))? ${C}`, (m, at) => {
    const ref = line.ref(m[2], "col"), yesno = ref?.cols.find((i) => draft.kind(i) === "yesno");
    if (yesno !== undefined && m[1] !== "empty") return draft.where(at, { column: yesno, is: "any", values: [draft.yesno(yesno, false)] });
    if (/^(not|un|except)$/.test(m[1])) return null;
    const c = draft.col(m[2]);
    return c === null ? null : draft.where(at, { column: c, is: "empty" });
  });
  line.take(`(?:with|has) (?:a|an|any|some) ${C}(?! (?:over|under|more|less|between|of|is|atleast|atmost|N\\d+))`, (m, at) => {
    const c = draft.col(m[1], (i) => draft.kind(i) !== "yesno");
    return c === null ? null : draft.where(at, { column: c, is: "filled" });
  });
  // "Unpaid", where a column says whether it is paid.
  line.take("un(\\p{Ll}{3,})", (m, at) => {
    const c = namedInPart(draft.sheet, [m[1]]).filter((i) => draft.kind(i) === "yesno");
    return c.length === 1 ? draft.where(at, { column: c[0], is: "any", values: [draft.yesno(c[0], false)] }) : null;
  });

  // "Amount is negative", "negative amounts".
  for (const pattern of [`${intro}${C} (?:is )?(not )?(negative|positive)`, `(?:only )?(not )?(negative|positive) ${C}`]) line.take(pattern, (m, at) => {
    const c = draft.col(m.slice(1).find((x) => x?.startsWith("C")), (i) => draft.kind(i) === "number"), below = m.includes("negative");
    if (c === null) return null;
    draft.unsaidLimit = true;
    const past = stepOf(draft.sheet, c), not = m.includes("not ");
    return draft.where(at, { column: c, is: "between", ...(below === not ? { from: not ? 0 : past } : { to: not ? 0 : -past }) });
  });
  limitPatterns(draft, (cmp) => [`${intro}${C} (?:is )?(?:of )?${cmp}`, `${intro}${cmp} ${C}`]);
}

/** "Tea" is also in "team" and "steak". Unless it was put in quotation marks, finding those is not what was meant. */
export function partOfWords(draft: Draft, col: number, text: string, quoted = false): void {
  const { folds } = wordsOf(draft.sheet, col), t = text.toLowerCase();
  if (!folds.some((f) => f.includes(t))) draft.doubt = true;
  if (!quoted && folds.some((f) => f.includes(t) && !` ${plain(f).join(" ")} `.includes(` ${plain(t).join(" ")} `))) draft.doubt = true;
}

/** "Does not contain lunch": not one of the things that do, by their names. Of very many no sentence could say that, and it is better not understood than turned round. */
function hasNot(draft: Draft, at: number, col: number, text: string): string {
  const { folds, labels } = wordsOf(draft.sheet, col), t = fold(text), values = labels.filter((_, i) => i > 0 && folds[i].includes(t));
  if (draft.kind(col) !== "text" || !values.length || values.length > 50) return "?";
  return draft.where(at, { column: col, is: "none", values });
}

const N = "(N\\d+)";
/** The ways to put a limit in words, and the span each stands for. `step`: how far "over 5" is from 5. */
export const LIMITS: [pattern: string, span: (a: number, b: number, step: number) => { from?: number; to?: number }][] = [
  [`(?:between ${N} and|from ${N} to) ${N}`, (a, b) => ({ from: Math.min(a, b), to: Math.max(a, b) })],
  [`${N} to ${N}`, (a, b) => ({ from: a, to: b })],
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

/** What a number must not be. Only rows can be kept that way, not groups. */
const NOT: typeof LIMITS = [
  [`outside ${N} (?:and|to|or) ${N}`, LIMITS[0][1]],
  [`(?:not|except) (?:exactly |to )*${N}`, (a) => ({ from: a, to: a })],
];

/** Limits on numbers. `shape` puts a column before or after the limit, or neither. */
export function limitPatterns(draft: Draft, shape: (cmp: string) => string[]): void {
  const { line } = draft;
  for (const [cmp, limits] of [...NOT, ...LIMITS]) for (const pattern of shape(cmp)) line.take(pattern, (m, at) => {
    const marks = m.slice(1).filter(Boolean), c = marks.find((x) => x[0] === "C"), ns = marks.filter((x) => x[0] === "N").map((x) => line.ref(x, "number"));
    const [a, b] = ns;
    if (!a || (ns.length > 1 && !b)) return null;
    const last = marks[marks.length - 1];
    if (last[0] === "N" && /^(to|-)$/.test(draft.next(last))) return null;
    const percent = ns.some((n) => n?.percent), money = ns.some((n) => n?.money), not = NOT.some(([pattern]) => pattern === cmp), bare = cmp.includes("(?:exactly");
    // "Top 5 categories" and "5 hours" are not "category is 5".
    if (bare && (!c || (!m[0].includes(`${c} `) && !/exactly/.test(m[0])) || /^(top|bottom|first|last|highest|lowest|most|fewest)$/.test(draft.before(marks[1] ?? "")))) return null;
    let col: number | null;
    if (c) {
      col = draft.col(c, (i) => draft.kind(i) === "number");
      // More than ten of something is a count of rows, not a cell that holds over ten.
      if (col === null) return null;
      // "Orders over 500" are orders that come to more than 500, and not those numbered from 501 on.
      if (!bare && isRowNumber(draft.sheet, col) && /[^s]s$/i.test(line.raws[line.marks.indexOf(c)] ?? "")) {
        const main = draft.onlyFigure() ?? draft.figure(money), span = main && limits(a.n, b?.n ?? a.n, stepOf(draft.sheet, main.col));
        if (main && span && parts(draft.sheet, main.col, span)) {
          if (!main.sure || parts(draft.sheet, col, limits(a.n, b?.n ?? a.n, 1))) draft.doubt = true;
          col = main.col;
        }
      }
    } else {
      if (/^(rows?|entries|records?|times?|days?|weeks?|months?|years?)$/.test(draft.next(marks[marks.length - 1])) || new RegExp(`^(${ROWS})$`).test(draft.next(marks[marks.length - 1]))) return null;
      // "At least 2 lunches" is a number of rows too.
      if (/^V/.test(draft.next(marks[marks.length - 1]))) return null;
      const main = draft.onlyFigure() ?? draft.figure(money);
      if (!main) return null;
      // Without a sign on it, 5 may be dollars or pieces.
      if (!main.sure || (!money && draft.sheet.columns.some((k, i) => i !== main.col && canAdd(k) && !isId(draft.sheet, i)))) draft.doubt = true;
      // "Students below 50", where nobody was absent that often: the one column that 50 lies within is meant.
      const { from, to } = limits(a.n, b?.n ?? a.n, stepOf(draft.sheet, main.col)), span = { from, to };
      const within = parts(draft.sheet, main.col, span) ? [] : draft.sheet.columns.flatMap((k, i) => i !== main.col && k.kind === "number" && !isRowNumber(draft.sheet, i) && (!money || isMoneyColumn(draft.sheet, i)) && parts(draft.sheet, i, span) ? [i] : []);
      col = within.length === 1 ? within[0] : main.col;
      if (within.length === 1) draft.doubt = true;
    }
    const column = draft.sheet.columns[col];
    if ((percent && !column.look.percent) || (money && column.look.percent)) draft.doubt = true;
    const { from, to } = limits(a.n, b?.n ?? a.n, stepOf(draft.sheet, col));
    if ((from === undefined && to === undefined) || (from !== undefined && to !== undefined && from > to)) return null;
    if (cmp.includes(` or (N`) && keysOf(draft.sheet, col).digits !== 0) return null;
    // "Which people spent over 500" is about each person's sum, and "customers over 500" may be: only a plain "where" is about the rows.
    const said = line.raws.filter((_, i) => line.at[i] <= at).join(" ").toLowerCase();
    const opens = c ? draft.beforeAny(at) : "";
    if (!/\b(where|only|whose|if)\b(?!.*\b(which|who|what)\b)/.test(`${said} ${m[0]}`) && !(c && opens === "for" && !draft.which)) draft.unsaidLimit = true;
    // "How many hours over 7": the hours past the seventh, or the rows with more than seven?
    if (/^(many|much)$/.test(opens) && !/^(where|only|with|that|which)/.test(m[0]) && !isLevel(draft.sheet, col)) draft.doubt = true;
    return draft.where(at, { column: col, is: not ? "outside" : "between", ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) });
  });
}

export function readLimits(draft: Draft): void { limitPatterns(draft, (cmp) => [`(?:(?:where|only|with|that|which) )?(?:is |costs? |cost |of )?${cmp}`]); }

/** Conditions on what a column says. Several values of one column are "or", whichever word stood between them. */
export function valueIs(draft: Draft, at: number, col: number, marks: string[], not: boolean): string {
  const refs = marks.map((m) => draft.line.ref(m, "value"));
  if (refs.some((r) => r?.doubt)) draft.doubt = true;
  const part = refs.find((r) => r?.has);
  if (part?.has) {
    // Part of a word, together with others or turned round, is more than one condition can say.
    if (refs.length > 1 || not) draft.doubt = true;
    return draft.where(at, { column: col, is: "has", text: part.has });
  }
  const values = [...new Set(refs.map((r) => (r?.hits.find((h) => h.col === col) ?? r?.hits[0])?.value ?? ""))];
  const same = draft.only.find((o) => o.filter.column === col && o.filter.is === (not ? "none" : "any"));
  if (same && (same.filter.is === "any" || same.filter.is === "none")) {
    // "Lin on lunch and Sam on the train" are two questions: together they would also count Sam's lunch.
    draft.doubt = true; same.filter.values = [...new Set([...same.filter.values, ...values])]; return "F"; }
  return draft.where(at, { column: col, is: not ? "none" : "any", values });
}

export function readValues(draft: Draft): void {
  const { line } = draft, V = "V\\d+";
  const pick = (marks: string[], not: boolean, at: number): string | null => {
    const refs = marks.map((m) => line.ref(m, "value")).filter((r) => r !== null);
    // One column that every one of them is in; several such columns are a doubt.
    const cols = refs[0]?.hits.map((h) => h.col).filter((c) => refs.every((r) => r.hits.some((h) => h.col === c))) ?? [];
    if (!cols.length) return null;
    const already = cols.filter((c) => draft.only.some((o) => o.filter.column === c));
    if (new Set(cols).size > 1) draft.doubt = true;
    return valueIs(draft, at, already[0] ?? cols[0], marks, not);
  };
  const run = `(${V}(?: (?:,|or|and|, or|, and|nor|versus|plus) (?:for |in |the |by )*${V})*)`;
  const all = (s: string): string[] => s.match(/V\d+/g) ?? [];
  line.take(`(?:but )?(?:is |do |did |was )?(?:not|except|without|excluding|other than|apart from|leaving out|no)(?: (?:in|from|by|for|on|the|is|with|at|to))* ${run}`, (m, at) => {
    const marks = all(m[1]);
    // "Except food in March": all of March but the food, or all but March's food?
    if (/^(?:but )?(?:except|without|excluding|other|apart|leaving)/.test(m[0]) && draft.next(marks[marks.length - 1]) === "F" && draft.only.some((o) => o.at === line.at[line.marks.indexOf(marks[marks.length - 1]) + 1] && draft.kind(o.filter.column) === "date")) draft.doubt = true;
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
  if (line.has("F (?:, )?or(?: \\S+){0,2} F")) draft.doubt = true;
}

/** Whether a span keeps some of a column's numbers and leaves others out. */
function parts(sheet: Sheet, col: number, { from = Number.NEGATIVE_INFINITY, to = Number.POSITIVE_INFINITY }: { from?: number; to?: number }): boolean {
  const { key, state } = keysOf(sheet, col);
  let kept = false, left = false;
  for (let r = 0; r < sheet.rows; r++) if (state[r] === NUMBER) { if (key[r] >= from && key[r] <= to) kept = true; else left = true; }
  return kept && left;
}
/** Whether a column has a cell with this text in it. */
const valueInside = (sheet: Sheet, col: number, text: string): boolean => {
  const t = text.toLowerCase();
  for (let r = 0; r < sheet.rows; r++) if (sheet.text(r, col).toLowerCase().includes(t)) return true;
  return false;
};
