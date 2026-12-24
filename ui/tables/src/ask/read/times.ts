// Finding times in the words, and turning them into conditions on a column of dates.
import type { Every } from "../../types";
import { once, wordsOf } from "../cells";
import { calendarOf } from "../groups";
import type { Hit } from "../line";
import { monthStart, startOf } from "../show";
import { dayOf, MONTHS, monthOf, placed, type Span, type Step, shifted, whole } from "../time";
import type { Draft } from "./draft";
import { NTH, unitOf } from "./words";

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
    return time({ from: monthStart(d.getUTCFullYear(), d.getUTCMonth() - back, d.getUTCDate()), to: end, unit: "month", doubt: true });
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
  // 2025 is a year where a year can stand, unless it is a number of a column.
  if (dated || draft.yearColumn() !== null) line.take(`${N} (?=(?:and|or|vs|versus|to|-) N\\d+ )`, (m) => isYear(m[1]) && isYear(draft.next2(m[1])) ? time(whole(monthStart(num(m[1]), 0), "year")) : null);
  if (dated || draft.yearColumn() !== null) line.take(`(?<=(?: in| since| during| for| before| after| until| from| to| of| and| or| between| year| vs| by| through| ,| -| compare| T\\d+) )${N}`, (m) => isYear(m[1]) ? time(whole(monthStart(num(m[1]), 0), "year")) : null);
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
  // "Except March" is a span with a hole in it, which a question cannot hold.
  if (line.has(`(?:not|except|without|outside|apart|other)(?: (?:in|for|on|from|than|the|of))* T\\d+`)) { draft.doubt = true; return; }
  const during = (at: number, beside: string, use: (col: number) => { from?: number; to?: number; doubt: boolean } | null): string | null => {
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
      return draft.where(at, { column: year, is: "between", ...(span.from !== undefined ? { from: y(span.from) } : {}), ...(span.to !== undefined ? { to: y(span.to) } : {}) });
    }
    const span = use(col);
    if (!span) return null;
    if (span.doubt) draft.doubt = true;
    return draft.where(at, { column: col, is: "between", ...(span.from !== undefined ? { from: span.from } : {}), ...(span.to !== undefined ? { to: span.to } : {}) });
  };
  const get = (mark: string, col: number, after?: number): { from: number; to: number; doubt: boolean } | null => {
    const t = line.ref(mark, "time");
    if (!t || (col < 0 && !("from" in t.span))) return null;
    return placed(draft.sheet, Math.max(col, 0), t.span, draft.today, after);
  };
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
      const unit = line.ref(m[2], "time")?.span.unit;
      if (list.length > 1 && unit && (line.has("compare") || /versus/.test(m[3])) && !draft.by && col >= 0) { draft.by = { column: col, every: unit }; line.take("compare", () => ";"); }
      return { from: list[0].from, to: list[list.length - 1].to, doubt: list.some((s) => s.doubt) };
    }));
  }
}
