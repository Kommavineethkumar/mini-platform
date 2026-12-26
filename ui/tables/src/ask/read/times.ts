// Finding times in the words, and turning them into conditions on a column of dates.
import { once, wordsOf } from "../cells";
import { calendarOf, weekdayNamed } from "../groups";
import type { Hit } from "../line";
import { monthStart, nextOf, startOf, WEEKDAYS } from "../show";
import { dayOf, MONTHS, monthOf, placed, type Span, type Step, shifted, whole } from "../time";
import type { Draft } from "./draft";
import { NTH, SPEND, unitOf } from "./words";

export function readTimes(draft: Draft): void {
  const { line, today, sheet } = draft, time = (span: Span | null): string | null => span ? line.mark({ is: "time", span }) : null;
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
    const span = shifted(today, m[2] as Step, /^(this|current)$/.test(m[1]) ? 0 : m[1] === "next" ? 1 : -1);
    // "The past week" may be the seven days up to now.
    return time(m[1] === "past" && "from" in span ? { ...span, doubt: true } : span);
  });
  line.take(`(?:the )?(?:last|past|previous) ${N} (days|weeks|months|quarters|years)`, (m) => {
    const n = num(m[1]), unit = unitOf(m[2]), end = today + 86_399_999;
    if (!Number.isInteger(n) || n < 1 || n > 5_000) return null;
    if (unit === "day" || unit === "week") return time({ from: today - (n * (unit === "week" ? 7 : 1) - 1) * 86_400_000, to: end, unit: "day" });
    // Three months back from today, or the three before this one? People mean both.
    const d = new Date(today), back = n * { month: 1, quarter: 3, year: 12 }[unit];
    // From the 31st to a month of 30 days is to its last, as a calendar does it.
    const first = monthStart(d.getUTCFullYear(), d.getUTCMonth() - back), short = new Date(nextOf(first, "month") - 1).getUTCDate();
    return time({ from: first + (Math.min(d.getUTCDate(), short) - 1) * 86_400_000, to: end, unit: "month", doubt: true });
  });
  line.take("(today|yesterday|tomorrow)", (m) => time(shifted(today, "day", { yesterday: -1, today: 0, tomorrow: 1 }[m[1] as "today"])));
  line.take(`last ${M}`, (m) => { const y = new Date(today).getUTCFullYear(), mo = monthOf(m[1]), here = whole(monthStart(y, mo), "month"); return time("from" in here && here.to < today ? here : whole(monthStart(y - 1, mo), "month")); });

  // A bare month: the word itself when a column of the table is made of months, else a time. "May" has to look like one.
  line.take(M, (m, at) => {
    const i = line.at.indexOf(at), before = line.marks[i - 1] ?? "", vague = /^(may|mar|dec|sun)$/.test(m[1]);
    if (vague && !/^(in|since|before|after|until|till|during|for|from|to|and|or|between|of|by|compare|vs|versus|,|-|is|on|through|not|except)$/.test(before) && line.marks.length > 1) return null;
    const month = monthOf(m[1]), hits = monthValues(draft, month);
    return hits.length ? line.mark({ is: "value", hits }) : time({ month, months: 1, unit: "month" });
  });
  // Days of the week: the word itself where a column of the table is made of them. "On Monday" may be the last one, "on Mondays" is all of them.
  if (dated) line.take(`(${WEEKDAYS.map((d) => d.toLowerCase()).join("|")})(s)?|(weekends?)|(weekdays|working days|work days|business days)`, (m) => {
    if (m[1]) { const day = weekdayNamed(m[1]), hits = dayValues(draft, day); return hits.length ? line.mark({ is: "value", hits }) : line.mark({ is: "days", days: [day], one: !m[2] }); }
    return line.mark({ is: "days", days: m[3] ? [5, 6] : [0, 1, 2, 3, 4], one: m[3] === "weekend" });
  });
  // 2025 is a year where a year can stand, unless it is a number of a column.
  if (dated || draft.yearColumn() !== null) line.take(`${N}(?= (?:and|or|vs|versus|to|-) N\\d+ )`, (m) => isYear(m[1]) && isYear(draft.next2(m[1])) ? time(whole(monthStart(num(m[1]), 0), "year")) : null);
  if (dated || draft.yearColumn() !== null) line.take(`(?<=(?: in| since| during| for| before| after| until| from| to| of| and| or| between| year| vs| by| through| ,| -| compare| T\\d+) )${N}`, (m) => isYear(m[1]) ? time(whole(monthStart(num(m[1]), 0), "year")) : null);
}

/** The cells of a column of weekdays that say this one: "Mon" for Monday. */
function dayValues(draft: Draft, day: number): Hit[] {
  return draft.sheet.columns.flatMap((_, col) => {
    if (!calendarOf(draft.sheet, col)) return [];
    const { labels } = wordsOf(draft.sheet, col), at = labels.findIndex((l, i) => i > 0 && weekdayNamed(l) === day);
    return at > 0 ? [{ col, value: labels[at] }] : [];
  });
}

/** The cells of a column of months that say this one, however short. */
export function monthValues(draft: Draft, month: number): Hit[] {
  const table = once(draft.sheet, "months", () => draft.sheet.columns.map((_, col) => ({ col, places: calendarOf(draft.sheet, col) })).filter((t) => t.places));
  return table.flatMap(({ col, places }) => {
    const { labels } = wordsOf(draft.sheet, col), at = (places ?? []).findIndex((p, i) => i > 0 && p === month && monthOf(labels[i].toLowerCase()) === month && /^\p{L}+\.?$/u.test(labels[i]));
    return at > 0 ? [{ col, value: labels[at] }] : [];
  });
}

export function readWhens(draft: Draft): void {
  const { line } = draft, T = "(T\\d+)", lead = "(?:(?:where|with|only) )?(?:the )?";
  const during = (at: number, beside: string, use: (col: number) => { from?: number; to?: number; doubt: boolean } | null, is: "between" | "outside" = "between"): string | null => {
    // "Orders before 2026": the orders are what is asked for, and only the dates are a condition.
    if (line.ref(beside, "col")?.part) return null;
    const c = beside || undefined, year = draft.yearColumn(), col = draft.dateColumn(c);
    if (col === null) {
      // A table with a column of years and no dates: "since 2024" is about that column.
      if (year === null || (c && !line.ref(c, "col")?.cols.includes(year))) return null;
      const span = use(-1);
      if (!span) return null;
      const y = (ms: number | undefined): number | undefined => ms === undefined ? undefined : new Date(ms).getUTCFullYear();
      if ((span.from !== undefined && span.from !== monthStart(y(span.from) ?? 0, 0)) || (span.to !== undefined && span.to + 1 !== monthStart((y(span.to) ?? 0) + 1, 0))) return null;
      return draft.where(at, { column: year, is, ...(span.from !== undefined ? { from: y(span.from) } : {}), ...(span.to !== undefined ? { to: y(span.to) } : {}) });
    }
    const span = use(col);
    if (!span) return null;
    if (span.doubt) draft.doubt = true;
    return draft.where(at, { column: col, is, ...(span.from !== undefined ? { from: span.from } : {}), ...(span.to !== undefined ? { to: span.to } : {}) });
  };
  const get = (mark: string, col: number, after?: number): { from: number; to: number; doubt: boolean } | null => {
    const t = line.ref(mark, "time");
    if (!t || (col < 0 && !("from" in t.span))) return null;
    return placed(draft.sheet, Math.max(col, 0), t.span, draft.today, after);
  };
  readDays(draft);
  // "Except March", "except from March to May": all the rest. More than one stretch, or an open one, and it is anybody's guess what goes with "not".
  const not = "(?:but )?(?:not|except|without|outside|other than)(?: (?:in|for|on|from|the|of|between))*";
  for (const beside of [`(?:where |only |with )*(C\\d+) (?:is )?`, "()"]) line.take(`${beside}${not} ${T}(?: (?:to|until|-) ${T}|(?! (?:on|onwards?|onward|to|until|-|or|and|,)(?: |$)))`, (m, at) => during(at, m[1], (col) => {
    const a = get(m[2], col), b = m[3] ? a && get(m[3], col, a.from) : a;
    return a && b && b.to >= a.from ? { from: a.from, to: b.to, doubt: a.doubt || b.doubt } : null;
  }, "outside"));
  // "Except March and May" leaves out both.
  line.take(`${not} ${T}((?: (?:,|and|or|, and|, or) T\\d+)+)(?! (?:on|onwards?|onward|to|until|-)(?: |$))`, (m, at) => {
    const all = [m[1], ...(m[2].match(/T\d+/g) ?? [])];
    return all.every((t) => during(at, "", (col) => get(t, col), "outside")) ? "F" : null;
  });
  if (line.has(`${not} ${T}`)) { draft.doubt = true; return; }
  readPeriods(draft, get);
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
    line.take(`${pre}(until|up to|by|through)(?: the)?(?: end of)? ${T}`, (m, at) => { if (m[2] === "by") draft.doubt = true; return during(at, m[1], (col) => { const t = get(m[3], col); return t && { to: t.to, doubt: t.doubt }; }); });
    line.take(`${pre}(?:(?:in|on|during|for|of|within|over|at|from) )*(?:the )?(?:(?:month|week|year|quarter) (?:of )?)?${T}((?: (?:,|or|and|, and|, or|versus|to|with)(?: in| for)? T\\d+)*)`, (m, at) => during(at, m[1], (col) => {
      const spans = [m[2], ...(m[3].match(/T\d+/g) ?? [])].map((t) => get(t, col));
      if (spans.some((s) => !s)) return null;
      const list = (spans as { from: number; to: number; doubt: boolean }[]).sort((a, b) => a.from - b.from);
      // Two months that touch are one span; two that do not cannot be asked for together.
      for (let i = 1; i < list.length; i++) if (list[i].from !== list[i - 1].to + 1) return null;
      return { from: list[0].from, to: list[list.length - 1].to, doubt: list.some((s) => s.doubt) };
    }));
  }
}

/** "On weekends", "on Mondays and Fridays", "except Sundays", "Mondays against Fridays". */
function readDays(draft: Draft): void {
  const { line } = draft, run = "(D\\d+(?: (?:,|or|and|, or|, and|versus)(?: (?:on|the))* D\\d+)*)";
  if (!line.has("D\\d+")) return;
  const both = line.has("versus|compare") && line.marks.filter((w) => w[0] === "D").length === 2;
  for (const beside of ["(?:where |only |with )*(C\\d+) (?:is )?", "()"]) line.take(`${beside}((?:but )?(?:not|except|without|other than) )?(?:(?:only|on|in|at|during|for|over|every|each|all|the|a) )*${run}`, (m, at) => {
    const refs = (m[3].match(/D\d+/g) ?? []).map((w) => line.ref(w, "days")), col = draft.dateColumn(m[1] || undefined), named = new Set(refs.flatMap((r) => r?.days ?? []));
    // "Each Monday" would be a figure for every one of them.
    if (col === null || /(?:each|every) D/.test(m[0]) || draft.only.some((o) => o.filter.is === "weekday")) return null;
    // "On Monday" is most likely the last one; "on a Monday" is any of them.
    if (refs.some((r) => r?.one) && !/ a D/.test(` ${m[0]}`)) draft.doubt = true;
    if (both && (m[2] || !draft.setBy(col, "weekday"))) return null;
    return draft.where(at, { column: col, is: "weekday", days: [0, 1, 2, 3, 4, 5, 6].filter((d) => named.has(d) !== !!m[2]) });
  });
  if (both && draft.by) line.take("compare", () => ";");
}

interface Place { from: number; to: number; doubt: boolean }
type Get = (mark: string, col: number, after?: number) => Place | null;
/** Two stretches of time side by side: "March against April", "more this month than last month", "the difference between Q1 and Q2". */
function readPeriods(draft: Draft, get: Get): void {
  const { line } = draft, T = "(T\\d+)", small = "(?:(?:in|for|on|during|the|of) )*", asks = "compare|difference|change|increase|decrease|growth|rise|drop";
  /** "November against December 2026": the year said of one goes for the other, and in "January 2026 against December" it is the one before. */
  const beside = (mark: string, own: Place, other: Place): void => {
    const span = line.ref(mark, "time")?.span, said = line.marks.map((m) => line.ref(m, "time")?.span).some((s) => s && "from" in s && s.from === other.from);
    if (!span || "from" in span || !said) return;
    const year = new Date(other.from).getUTCFullYear(), at = (y: number): Place => placed(draft.sheet, 0, span, draft.today, monthStart(y, 0) - 1);
    const [best] = [year, year - 1, year + 1].map(at).sort((a, b) => Math.abs(a.from - other.from) - Math.abs(b.from - other.from));
    if (best) Object.assign(own, { from: best.from, to: best.to, doubt: new Date(best.from).getUTCFullYear() !== year && Math.min(Math.abs(best.to + 1 - other.from), Math.abs(other.to + 1 - best.from)) > 0 });
  };
  const both = (one: string, two: string | null, named?: string): string | null => {
    const col = draft.dateColumn(named);
    if (col === null || draft.compare) return null;
    // "Up from last month" is this month beside it.
    const first = get(one, col), unit = line.ref(one, "time")?.span.unit, now = two === null && unit && first ? whole(draft.today, unit) : null;
    const second = two !== null ? get(two, col) : now && "from" in now ? { ...now, doubt: false } : null;
    if (first && second && two !== null) { beside(one, first, second); beside(two, second, first); }
    if (!first || !second || (first.from <= second.to && second.from <= first.to)) return null;
    if (first.doubt || second.doubt) draft.doubt = true;
    // Two months of each category are more than one question.
    if (draft.by || draft.pick || draft.top !== undefined) { draft.doubt = true; return null; }
    const of = [first, second].map(({ from, to }) => ({ from, to })).sort((a, b) => a.from - b.from);
    draft.compare = { column: col, of: [of[0], of[1]] };
    return ";";
  };
  const again = `(?:(?:${SPEND}|C\\d+|total) )*`;
  line.take(`${small}${T} versus ${small}${again}${small}${T}`, (m) => both(m[1], m[2]));
  if (line.has(asks)) line.take(`(?:(?:between|from) )?${small}${T} (?:and|with|to|or) ${small}${T}(?: by (?:the )?(C\\d+))?`, (m) => m[3] && draft.dateColumn(m[3]) === null ? null : both(m[1], m[2], m[3]));
  // "Did we spend more in April than in March", "how much more in March than February", "is spending up from last month".
  if (line.has("(?:more|less) (?:\\S+ )*than")) line.take(`${small}${T} than ${small}${T}`, (m) => both(m[1], m[2]) && "DONE");
  if (line.has("DONE")) { line.take("(?:how much )?(?:more|less)", (m) => /^how/.test(m[0]) ? "total" : ";"); line.take("DONE", () => ";"); }
  line.take(`(?:up|down|more|less|higher|lower) (?:from|than|on|since|versus) ${T}`, (m) => both(m[1], null));
  if (draft.compare) line.take(`(?:the )?(?:${asks})(?: (?:in|of|between))?`, () => ";");
}
