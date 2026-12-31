// What a report on an app's records says (docs/design/builder-app-reports.md): how many, how much and how that changed, split by a
// field or over time. A report is only its choices, never numbers, so it is always worked out from the records as they are now, and
// a shared one shows each person the same. reportsPanel.ts draws it.
//
// `reportTools` is serialised into the page with `toString()`: it may not reference anything outside its own body. Pure: no DOM.
import type { AppRecord, recordTools, TableField, TableSpec } from "./records";
import type { Say } from "./say";

export const REPORT_LIMITS = { reports: 40, parts: 12, title: 80, /** Bars in one chart; the rest is "Other". */ groups: 8, /** The same for shares of a whole. */ shares: 6, /** Points on one time line. */ bins: 60, /** Values one condition may name. */ any: 20 } as const;

export type ReportLook = "figure" | "bars" | "split" | "line" | "table";
/** The last kind is two days of the person's own, "2026-01-01..2026-03-31"; one side may be left open. An app from before this knows neither it nor the quarters and last year, and shows such a report for all time. */
export type ReportSpan = "all" | "week" | "days" | "month" | "last" | "quarter" | "lastquarter" | "year" | "lastyear" | `${string}..${string}`;
export type ReportPer = "day" | "week" | "month" | "year";

export interface ReportPart {
  table: string;
  /** The number that is added up. Missing: the records are counted. */
  of?: string;
  average?: true;
  /** A field, `@added` for the day a record was added, or `@who` for the person who added it. Missing: one figure. */
  by?: string;
  /** Split once more, across: a field that is no day, or `@who`. Shown as a table with a column for each. */
  and?: string;
  /** For a day: how long one step is. Missing: what fits. */
  per?: ReportPer;
  look: ReportLook;
  /** Only the records with this in a field, or with any of these (`in`, two or more). An older app leaves out a part that says `in`, and never shows it as if it said nothing. */
  only?: { field: string; is: string } | { field: string; in: string[] };
}
export interface Report {
  title: string;
  span: ReportSpan;
  parts: ReportPart[];
  /** The archived records are left out. */
  without?: true;
}

/** A report as it is kept: the person's own in the app's storage, a shared one with the workspace's records. */
export interface SavedReport {
  id: string;
  value: unknown;
  /** Who made it. */
  by?: string;
  mine: boolean;
  /** Which version of it this is, given back with a change so that nobody's is written over. */
  rev?: number;
  /** Not with the others yet: the Portal went away while it was saved. */
  waiting?: true;
}
export interface ReportStore {
  list(): Promise<SavedReport[]>;
  /** Rejects, in words for the person, when it did not hold. */
  save(id: string, value: Report, rev?: number): Promise<void>;
  remove(id: string, rev?: number): Promise<void>;
  /** Whether this person may make one, or change this one. */
  may(id?: string): boolean;
  onChange(fn: () => void): () => void;
}
/** Where the person's own reports are in the app's storage, one key each, and the window's file beside the page. */
export const REPORT_PREFIX = "rp:";
export const REPORTS_FILE = "reports.js";
export const REPORTS_NAME = "__mbReports";

export interface ReportRow { label: string; /** The label where there is room for more words. */ long?: string; value: number | null; /** Records behind it. */ many: number }
export interface ReportResult {
  title: string;
  /** What is counted, for a column of the table. */
  measure: string;
  /** What it is split by, for the first column. "" for one figure. */
  split: string;
  look: ReportLook;
  /** Split by a stretch of time, so it is drawn along one. */
  time?: true;
  /** Split twice: a column for each of the second split, a cell for each row and column, and what each column comes to. Null: nothing there. */
  across?: { heads: string[]; cells: (number | null)[][]; feet: (number | null)[]; /** What all of them come to. */ all: number | null; /** What a row comes to is said behind it. */ sums: boolean; /** And a column's under it. */ under: boolean };
  /** Everything, for the table and the file. */
  rows: ReportRow[];
  /** The same with the small ones as one, for a chart. */
  chart: ReportRow[];
  /** All of it as one number. Null: no record has one. */
  total: number | null;
  many: number;
  /** What is counted is an average. */
  average?: true;
  /** How it stands against the time before, in words. */
  change?: string;
  /** What a reader has to know to read it right. */
  notes: string[];
}

/** `say`: how it says things in the app's language (say.ts). Without it, in English. */
export function reportTools(tools: ReturnType<typeof recordTools>, limits: typeof REPORT_LIMITS, tables: readonly TableSpec[], say = ((text, ...put) => text.replace(/\{(\d)\}/g, (_, i) => String(put[Number(i)] ?? ""))) as Say) {
  const ADDED = "@added";
  const WHO = "@who";
  const LOOKS: readonly ReportLook[] = ["figure", "bars", "split", "line", "table"];
  const SPANS: readonly { span: ReportSpan; label: string }[] = [
    { span: "all", label: say("All time") },
    { span: "week", label: say("Last 7 days") },
    { span: "days", label: say("Last 30 days") },
    { span: "month", label: say("This month") },
    { span: "last", label: say("Last month") },
    { span: "quarter", label: say("This quarter") },
    { span: "lastquarter", label: say("Last quarter") },
    { span: "year", label: say("This year") },
    { span: "lastyear", label: say("Last year") },
  ];
  /** The two days of one that the person chose, "" for a side that is left open. Null: it is one of `SPANS`, or no span. */
  const own = (span: unknown): { from: string; to: string } | null => {
    const m = /^(\d{4}-\d{2}-\d{2})?\.\.(\d{4}-\d{2}-\d{2})?$/.exec(String(span));
    if (!m) return null;
    const [from, to] = [m[1] ?? "", m[2] ?? ""];
    return from && to && from > to ? { from: to, to: from } : { from, to };
  };
  const PERS: readonly ReportPer[] = ["day", "week", "month", "year"];
  const plain = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  const num = (n: number) => plain.format(Math.abs(n) < 0.005 ? 0 : n);
  const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const two = (n: number) => String(n).padStart(2, "0");
  const dayKey = (d: Date) => `${String(d.getFullYear()).padStart(4, "0")}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  // At noon: a day with a change of the clocks is still one day.
  const dateOf = (key: string) => {
    const d = new Date(2000, 0, 1, 12);
    // Not by `new Date(26, …)`, which is 1926: a year typed as "26" is kept as 0026.
    d.setFullYear(Number(key.slice(0, 4)), Number(key.slice(5, 7) || 1) - 1, Number(key.slice(8, 10) || 1));
    return d;
  };
  const plus = (key: string, days: number) => {
    const d = dateOf(key);
    d.setDate(d.getDate() + days);
    return dayKey(d);
  };
  const byName = (name: unknown) => tables.find((t) => t.name === String(name).toLowerCase());
  const fieldOf = (t: TableSpec, name: unknown): TableField | undefined => t.fields.find((f) => f.name === name);
  // When something was said or came in is often kept as words, so that a calendar does not show every bit of it. It is a day all the same.
  const moment = (f: TableField | undefined) => f?.type === "text" && /^(at|when|came|began|started|opened|created|received|happened|asked|said(at|on)|ended|closed|finished)$/i.test(f.name);
  const isDay = (t: TableSpec, by: string | undefined) => { const f = by && by !== ADDED ? fieldOf(t, by) : undefined; return by === ADDED || ["date", "datetime"].includes(f?.type ?? "") || moment(f); };
  const groupable = (f: TableField) => !f.works && ["choice", "list", "yesno", "link", "record", "text"].includes(f.type);

  /** The day a record is about: its own first date, unless that is when something is to happen, else the day it was added. */
  const ownDay = (t: TableSpec, rows: readonly AppRecord[]) =>
    (t.fields.find((f) => moment(f) && !/^(end|close|finish)/i.test(f.name) && rows.length > 0 && rows.slice(0, 50).every((r) => dayIn(r, f.name))) ??
      t.fields.find((f) => ["date", "datetime"].includes(f.type) && !/due|deadline|until|^end|expire|expiry|next|again|follow|remind|return|review|renew|fällig|faellig|frist|ablauf|échéance|echeance|prochain|vence|venci|pr[oó]xim|scaden|prossim|verval|förfall|termin|son ?tarih|bitiş|срок|tenggat|hạn|मियाद|期限|到期|截止|마감/i.test(`${f.name} ${f.label ?? ""}`)))?.name ?? ADDED;
  const dayIn = (r: AppRecord, day: string): string => {
    const v = day === ADDED ? r.createdAt : (r as Record<string, unknown>)[day];
    if (typeof v === "number" && v > 0) return dayKey(new Date(v));
    // A moment as a clock in Greenwich says it is another day here for some hours.
    if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})$/.test(v)) { const d = new Date(v); if (!Number.isNaN(d.getTime())) return dayKey(d); }
    return typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : "";
  };

  /** The first and last day of a span, and of the one before it where the two are equally long. */
  const range = (span: ReportSpan, now: Date): { from: string; to: string; was?: { from: string; to: string; words: string } } | null => {
    const today = dayKey(now);
    const y = now.getFullYear();
    const m = now.getMonth();
    const first = (back: number) => dayKey(new Date(y, m - back, 1, 12));
    if (span === "week") return { from: plus(today, -6), to: today, was: { from: plus(today, -13), to: plus(today, -7), words: say("the 7 days before") } };
    if (span === "days") return { from: plus(today, -29), to: today, was: { from: plus(today, -59), to: plus(today, -30), words: say("the 30 days before") } };
    if (span === "month") return { from: first(0), to: plus(first(-1), -1) };
    if (span === "last") return { from: first(1), to: plus(first(0), -1), was: { from: first(2), to: plus(first(1), -1), words: say("the month before") } };
    const q = m % 3;
    if (span === "quarter") return { from: first(q), to: plus(first(q - 3), -1) };
    if (span === "lastquarter") return { from: first(q + 3), to: plus(first(q), -1), was: { from: first(q + 6), to: plus(first(q + 3), -1), words: say("the quarter before") } };
    if (span === "lastyear") return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31`, was: { from: `${y - 2}-01-01`, to: `${y - 2}-12-31`, words: say("the year before") } };
    if (span === "year") return { from: `${y}-01-01`, to: `${y}-12-31` };
    const days = own(span);
    if (!days || !(days.from || days.to)) return null;
    if (!days.from || !days.to) return { from: days.from || "0000", to: days.to || "9999" };
    const long = Math.round((dateOf(days.to).getTime() - dateOf(days.from).getTime()) / 86_400_000) + 1;
    return { ...days, was: { from: plus(days.from, -long), to: plus(days.from, -1), words: long === 1 ? say("the day before") : say("the {0} days before", num(long)) } };
  };
  /** A span in words, for the page and the file. */
  const spanWords = (span: ReportSpan): string => {
    const days = own(span);
    return days ? [days.from, days.to].map((d) => (d ? LONG.format(dateOf(d)) : "…")).join(" – ") : (SPANS.find((s) => s.span === span)?.label ?? "");
  };
  /** The first and last day of a span as they can be changed: of all time, the year so far. */
  const daysOf = (span: ReportSpan, now = new Date()): { from: string; to: string } => {
    const at = own(span) ?? range(span, now) ?? { from: `${now.getFullYear()}-01-01`, to: dayKey(now) };
    return { from: at.from, to: at.to };
  };

  // ---- what can be chosen

  /** All of a number together. A field called "total" says so itself. */
  const summed = (f: TableField) => {
    const name = tools.say(f), total = say("total {0}", "").replace(/^[\sの]+/, "").split(/[\s:：]/)[0]?.toLowerCase() ?? "";
    return (say.other ? name.toLowerCase().includes(total) : /^total\b/i.test(name)) ? name : say("total {0}", name);
  };
  const measures = (t: TableSpec): { label: string; of?: string; average?: true }[] => [
    { label: say("How many {0}", t.many) },
    ...t.fields.filter((f) => f.type === "number").flatMap((f) => [
      { label: capital(summed(f)), of: f.name },
      { label: say("Average {0}", tools.say(f)), of: f.name, average: true as const },
    ]),
  ];
  const splits = (t: TableSpec, shared: boolean): { label: string; by?: string }[] => [
    { label: say("Nothing, one figure") },
    ...t.fields.filter((f) => (groupable(f) || isDay(t, f.name))).map((f) => ({ label: capital(tools.say(f)), by: f.name })),
    { label: say("Day it was added"), by: ADDED },
    ...(shared ? [{ label: say("Who added it"), by: WHO }] : []),
  ];
  /** The ways a part can be drawn, the best one first. */
  const looks = (part: Pick<ReportPart, "table" | "by" | "and" | "average">): ReportLook[] => {
    const t = byName(part.table);
    if (!t || !part.by) return ["figure"];
    if (part.and) return ["table"];
    if (isDay(t, part.by)) return ["line", "bars", "table"];
    // Shares only of a whole: an average has none, and one record can hold several of a list.
    return part.average || fieldOf(t, part.by)?.type === "list" ? ["bars", "table"] : ["bars", "split", "table"];
  };

  // ---- reading what was saved

  /** The field a saved report means, by the name it has now: it may have been called something else when the report was made. */
  const meant = (t: TableSpec, name: unknown) => fieldOf(t, name) ?? t.fields.find((f) => f.moved?.some((o) => o.name === name));
  /** What a report asks for, as it is said now: a choice may have got another word. */
  const saidNow = (f: TableField | undefined, is: string) => Object.entries(f?.was ?? {}).find(([was]) => was.toLowerCase() === is)?.[1].toLowerCase() ?? is;

  /** A condition, and what it asks for. One value is kept as it always was, so that an older app reads it. */
  const onlyOf = (field: string, any: readonly string[]): NonNullable<ReportPart["only"]> => { const all = [...new Set(any)]; return all.length === 1 ? { field, is: all[0] as string } : { field, in: all }; };
  const asked = (only: ReportPart["only"]): string[] => (!only ? [] : "in" in only ? only.in : [only.is]);
  /** A report as it can be drawn in this app now, or null. What the app no longer keeps is left out. */
  const read = (x: unknown): Report | null => {
    const v = x && typeof x === "object" ? (x as Record<string, unknown>) : null;
    if (!v || typeof v.title !== "string" || !Array.isArray(v.parts)) return null;
    const parts: ReportPart[] = [];
    for (const p of v.parts.slice(0, limits.parts) as unknown[]) {
      const g = p && typeof p === "object" ? (p as Record<string, unknown>) : {};
      const t = typeof g.table === "string" ? byName(g.table) : undefined;
      if (!t) continue;
      const part: ReportPart = { table: t.name, look: "figure" };
      if (g.of !== undefined) {
        const f = meant(t, g.of);
        if (f?.type !== "number") continue;
        part.of = f.name;
        if (g.average === true) part.average = true;
      }
      if (g.by !== undefined) {
        const f = meant(t, g.by);
        if (g.by !== ADDED && g.by !== WHO && !(f && (groupable(f) || isDay(t, f.name)))) continue;
        part.by = f?.name ?? String(g.by);
        if (isDay(t, part.by) && PERS.includes(g.per as ReportPer)) part.per = g.per as ReportPer;
        // Without its second split it still says something true.
        const and = g.and === undefined || g.and === g.by ? undefined : g.and === WHO ? WHO : meant(t, g.and);
        if (and === WHO || (and && and !== f && groupable(and) && !isDay(t, and.name))) part.and = and === WHO ? WHO : and.name;
      }
      const only = g.only && typeof g.only === "object" ? (g.only as Record<string, unknown>) : null;
      if (only) {
        const f = meant(t, only.field);
        // Without its condition a figure would say something else.
        const any = Array.isArray(only.in) ? only.in.filter((v): v is string => typeof v === "string").slice(0, limits.any) : typeof only.is === "string" ? [only.is] : [];
        if ((only.field !== WHO && !(f && groupable(f))) || any.length === 0) continue;
        part.only = onlyOf(f?.name ?? String(only.field), any.map((v) => saidNow(f, v.slice(0, 200))));
      }
      const can = looks(part);
      part.look = LOOKS.includes(g.look as ReportLook) && can.includes(g.look as ReportLook) ? (g.look as ReportLook) : (can[0] as ReportLook);
      parts.push(part);
    }
    return { title: v.title.replace(/\s+/g, " ").trim().slice(0, limits.title) || say("Report"), span: SPANS.some((s) => s.span === v.span) || own(v.span) ? (v.span as ReportSpan) : "all", parts, ...(v.without === true ? { without: true as const } : {}) };
  };

  // ---- working it out

  /** The records behind each number, for whoever asks which ones those are: beside the result, which stays plain numbers. */
  const behind = new WeakMap<object, AppRecord[]>();
  const inside = new WeakMap<object, (row: number, col: number) => AppRecord[]>();
  const knows = <T extends object>(row: T, rows: AppRecord[]): T => {
    behind.set(row, rows);
    return row;
  };

  type RowsOf = (table: string) => AppRecord[];
  /** What a record holds of a field, as the groups it falls in: a key, and how it is said. "" is none. */
  const grouper = (t: TableSpec, by: string, rowsOf: RowsOf) => {
    const f = fieldOf(t, by);
    const to = f?.type === "link" ? byName(f.table) : undefined;
    const names = new Map(to ? rowsOf(to.name).map((r): [string, string] => [r.id, tools.title(to, r)]) : []);
    const none = by === WHO ? say("Not known") : f ? say("No {0}", tools.say(f)) : say("No answer");
    return {
      none,
      of: (r: AppRecord): { key: string; label: string }[] => {
        let v = by === WHO ? (r as Record<string, unknown>).addedBy : (r as Record<string, unknown>)[by];
        // A record of another app goes by the name kept with it: the app it is in may not be here.
        if (f?.type === "record") v = (v as { name?: unknown } | null)?.name;
        if (f?.type === "yesno") return [{ key: v === true ? "yes" : "no", label: say(v === true ? "Yes" : "No") }];
        const list = (Array.isArray(v) ? [...new Set(v.map(String))] : [v === null || v === undefined ? "" : String(v)]).map((s) => s.trim()).filter((s, _i, all) => s || all.length === 1);
        if (list.length === 0) list.push("");
        return list.map((s) => {
          if (to) return names.has(s) ? { key: s, label: names.get(s) || say("Without a name") } : { key: "", label: none };
          // The same word in other letters is the same group.
          return s ? { key: s.toLowerCase(), label: s } : { key: "", label: none };
        }).filter((x, i, all) => all.findIndex((o) => o.key === x.key) === i);
      },
    };
  };

  const what = (t: TableSpec, part: ReportPart) => {
    const f = part.of ? fieldOf(t, part.of) : undefined;
    return !f ? t.many : part.average ? say("average {0}", tools.say(f)) : summed(f);
  };
  /** How one value of a field is said, also one that no record has now. */
  const valueWords = (t: TableSpec, field: string, is: string, rowsOf: RowsOf): string => {
    const f = fieldOf(t, field), g = grouper(t, field, rowsOf);
    if (f?.type === "yesno") return say(is === "yes" ? "Yes" : "No");
    if (!is) return say.other ? g.none : g.none.toLowerCase();
    for (const r of rowsOf(t.name)) for (const x of g.of(r)) if (x.key === is) return x.label;
    return f?.options?.find((o) => o.toLowerCase() === is) ?? (f?.type === "link" ? say("one that was removed") : is);
  };
  const onlyWords = (t: TableSpec, part: ReportPart, rowsOf: RowsOf): string => {
    if (!part.only) return "";
    const f = fieldOf(t, part.only.field), all = asked(part.only);
    if (f?.type === "yesno" && all.length === 1) return all[0] === "yes" ? tools.say(f) : say("not {0}", tools.say(f));
    const said = all.map((is) => valueWords(t, part.only?.field ?? "", is, rowsOf));
    // A long list of them would push everything else out of the title.
    return said.length > 4 ? [...said.slice(0, 3), say("Other ({0})", num(said.length - 3))].join(", ") : say.or ? say.or(said) : tools.or(said);
  };
  const titleOf = (part: ReportPart, rowsOf: RowsOf, per?: ReportPer): string => {
    const t = byName(part.table);
    if (!t) return "";
    const f = part.by ? fieldOf(t, part.by) : undefined;
    const main = what(t, part), step = part.by && isDay(t, part.by) ? per ?? part.per : undefined, only = onlyWords(t, part, rowsOf);
    // What each split goes by, in one sentence: "by month and owner".
    const word = (by: string) => { const g = fieldOf(t, by); return by === WHO ? say("Person") : g ? tools.say(g) : say("date"); };
    const both = (a: string, b: string) => (say.and ? say.and([a, b]) : `${a} and ${b}`);
    const small = (x: string) => (say.other ? x : x.toLowerCase());
    const whole = !part.by ? main
      : part.and ? say("{0} by {1}", main, both(step ? small(say(step === "day" ? "Day" : step === "week" ? "Week" : step === "month" ? "Month" : "Year")) : part.by === WHO ? small(word(WHO)) : word(part.by), part.and === WHO ? small(word(WHO)) : word(part.and)))
      : part.by === WHO ? say("{0} by who added it", main)
      : step ? say(step === "day" ? "{0} by day" : step === "week" ? "{0} by week" : step === "month" ? "{0} by month" : "{0} by year", main)
      : !f ? say("{0} by day added", main)
      : f.type === "yesno" ? say("{0}, {1} or not", main, tools.say(f)) : say("{0} by {1}", main, tools.say(f));
    return capital(only ? say("{0}, {1}", whole, only) : whole);
  };

  const measureOf = (part: ReportPart, rows: AppRecord[]): { value: number | null; many: number } => {
    if (!part.of) return { value: rows.length, many: rows.length };
    const of = part.of;
    const given = rows.map((r) => (r as Record<string, unknown>)[of]).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    // Cents add up to whole cents, and what cancels out to 0 and not to "-0".
    const sum = Math.round(given.reduce((n, v) => n + v, 0) * 1e6) / 1e6 + 0;
    return { value: !part.average ? sum : given.length > 0 ? sum / given.length : null, many: given.length };
  };

  const binOf = (day: string, per: ReportPer): string => {
    if (per === "day") return day;
    if (per === "month") return day.slice(0, 7);
    if (per === "year") return day.slice(0, 4);
    return plus(day, -((dateOf(day).getDay() + 6) % 7));
  };
  const nextBin = (bin: string, per: ReportPer): string => {
    if (per === "day") return plus(bin, 1);
    if (per === "week") return plus(bin, 7);
    if (per === "year") return String(Number(bin) + 1).padStart(4, "0");
    const [y, m] = [Number(bin.slice(0, 4)), Number(bin.slice(5, 7))];
    return m === 12 ? `${String(y + 1).padStart(4, "0")}-01` : `${bin.slice(0, 4)}-${two(m + 1)}`;
  };
  const DAY = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
  const LONG = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", year: "numeric" });
  const MONTH = new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric" });
  const binWords = (bin: string, per: ReportPer): { label: string; long: string } => {
    if (per === "year") return { label: bin, long: bin };
    const d = dateOf(bin);
    if (per === "month") return { label: MONTH.format(d), long: MONTH.format(d) };
    return { label: DAY.format(d), long: per === "week" ? say("Week of {0}", LONG.format(d)) : LONG.format(d) };
  };

  /** The records in the groups of a field, in the order they are shown: `none` last, whatever its size. */
  const parted = (t: TableSpec, by: string, part: ReportPart, rows: AppRecord[], rowsOf: RowsOf) => {
    const f = fieldOf(t, by);
    const g = grouper(t, by, rowsOf);
    const groups = new Map<string, { label: string; rows: AppRecord[] }>();
    // Asked for by some of its own words: the others are no empty stage, they were left out.
    const any = part.only?.field === by ? asked(part.only) : null;
    // The options in the order the app gives them, also those nobody chose: an empty stage says something.
    for (const o of f?.type === "choice" || f?.type === "list" ? (f.options ?? []) : []) if (!any || any.includes(o.toLowerCase())) groups.set(o.toLowerCase(), { label: o, rows: [] });
    const ordered = groups.size > 0 && groups.size <= limits.groups;
    for (const r of rows) for (const x of g.of(r)) {
      const at = groups.get(x.key);
      if (at) at.rows.push(r);
      else groups.set(x.key, { label: x.label, rows: [r] });
    }
    const said = [...groups].map(([key, x]) => ({ key, label: x.label, rows: x.rows, ...measureOf(part, x.rows) }));
    const kept = ordered ? said : said.filter((x) => x.many > 0 || x.key === "").sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || a.label.localeCompare(b.label));
    return { list: [...kept.filter((x) => x.key !== ""), ...kept.filter((x) => x.key === "")], several: f?.type === "list" && rows.some((r) => g.of(r).length > 1) };
  };
  /** The second split of a result: `groups` are the records of its rows. */
  const across = (t: TableSpec, part: ReportPart, and: string, rows: AppRecord[], groups: AppRecord[][], rowsOf: RowsOf, sums: boolean, under: boolean): { across: NonNullable<ReportResult["across"]>; several: boolean } => {
    const { list, several } = parted(t, and, part, rows, rowsOf);
    const most = limits.groups;
    const top = list.length <= most ? list : list.filter((x) => x.key !== "").sort((a, b) => (b.value ?? 0) - (a.value ?? 0)).slice(0, most - 1);
    const rest = list.filter((x) => !top.includes(x));
    const cols = [...list.filter((x) => top.includes(x)), ...(rest.length > 0 ? [{ label: say("Other ({0})", num(rest.length)), rows: [...new Set(rest.flatMap((x) => x.rows))] }] : [])];
    const value = (some: AppRecord[]) => { const got = measureOf(part, some); return got.many > 0 ? got.value : null; };
    const held = cols.map((c) => new Set(c.rows));
    const got = { heads: cols.map((c) => c.label), cells: groups.map((g) => held.map((set) => value(g.filter((r) => set.has(r))))), feet: cols.map((c) => value(c.rows)), all: value(rows), sums, under };
    // Past the last column is what a row comes to, past the last row what a column does.
    inside.set(got, (row, col) => (groups[row] ?? rows).filter((r) => held[col]?.has(r) ?? true));
    return { several, across: got };
  };

  const result = (part: ReportPart, span: ReportSpan, rowsOf: RowsOf, now = new Date(), without = false): ReportResult => {
    const t = byName(part.table);
    if (!t) return { title: "", measure: "", split: "", look: part.look, rows: [], chart: [], total: null, many: 0, notes: [] };
    const notes: string[] = [];
    let all = rowsOf(t.name).filter((r) => !without || !tools.old(r)).map((r) => tools.work(t, r) as AppRecord);
    if (part.only) {
      const g = grouper(t, part.only.field, rowsOf), any = new Set(asked(part.only));
      all = all.filter((r) => g.of(r).some((x) => any.has(x.key)));
    }
    const day = isDay(t, part.by) ? String(part.by) : ownDay(t, all);
    const when = range(span, now);
    const within = (at: { from: string; to: string }) => all.filter((r) => { const d = dayIn(r, day); return d >= at.from && d <= at.to; });
    const rows = when ? within(when) : all;
    const dayField = fieldOf(t, day);
    const left = (n: number) => void notes.push(say(n === 1 ? "{0} without a {1} is left out." : "{0} without a {1} are left out.", num(n), dayField ? tools.say(dayField) : say("date")));
    if (when) {
      const without = day === ADDED ? 0 : all.filter((r) => !dayIn(r, day)).length;
      if (without > 0) left(without);
    }
    const whole = measureOf(part, rows);
    if (part.of && whole.many < rows.length) notes.push(say(rows.length - whole.many === 1 ? "{0} of {1} {2} has no {3}." : "{0} of {1} {2} have no {3}.", num(rows.length - whole.many), num(rows.length), rows.length === 1 ? t.one : t.many, tools.say(fieldOf(t, part.of) as TableField)));
    // Euros and rupees make no sum: whoever reads one has to know.
    const money = tools.moneyIn(t), amount = part.of ? fieldOf(t, part.of) : undefined;
    let mixed = false;
    if (money && amount && tools.isMoney(t, amount) && part.by !== money.name) {
      const kinds = grouper(t, money.name, rowsOf), used = new Map(rows.filter((r) => typeof (r as Record<string, unknown>)[amount.name] === "number").flatMap((r) => kinds.of(r)).filter((x) => x.key).map((x) => [x.key, x.label] as const));
      mixed = used.size > 1;
      if (mixed && part.and !== money.name) notes.push(say(used.size > 4 ? "These are in {0} currencies ({1} and more) and are added up as they are. Split them by {2} to see each." : "These are in {0} currencies ({1}) and are added up as they are. Split them by {2} to see each.", num(used.size), [...used.values()].sort().slice(0, 4).join(", "), tools.say(money)));
    }
    const out: ReportResult = { title: "", measure: capital(what(t, part)), split: "", look: part.look, rows: [], chart: [], total: whole.value, many: rows.length, ...(part.average ? { average: true as const } : {}), notes };

    if (when?.was) {
      const before = measureOf(part, within(when.was));
      if (whole.value !== null && before.value !== null) {
        const by = Math.round((whole.value - before.value) * 100) / 100;
        const n = num(Math.abs(by)), then = when.was.words;
        out.change = by === 0 ? say("The same as {0}", then)
          : by > 0 ? say(part.average ? "{0} higher than {1}" : "{0} more than {1}", n, then)
          : say(part.average ? "{0} lower than {1}" : part.of ? "{0} less than {1}" : "{0} fewer than {1}", n, then);
      }
    }
    if (!part.by) {
      out.title = titleOf(part, rowsOf);
      out.rows = out.chart = [knows({ label: out.title, value: whole.value, many: whole.many }, rows)];
      return out;
    }

    if (isDay(t, part.by)) {
      const dated = rows.map((r): [string, AppRecord] => [dayIn(r, day), r]).filter(([d]) => d);
      if (!when && dated.length < rows.length) left(rows.length - dated.length);
      const days = dated.map(([d]) => d).sort();
      const today = dayKey(now);
      const last = days[days.length - 1] ?? today;
      // Up to today, so that a quiet end shows, and further only where there is something.
      const from = when && when.from !== "0000" ? when.from : (days[0] ?? today);
      const to = when ? [when.to, [last, today].sort()[1] as string].sort()[0] as string : day === ADDED && today > last ? today : last;
      const long = Math.round((dateOf(to).getTime() - dateOf(from).getTime()) / 86_400_000) + 1;
      // In steps so small that they come to thousands the latest would find no place: such a stretch is told in larger ones.
      const per = part.per && part.per !== "year" && long > 120_000 ? "year" : (part.per === "day" && long > 4000) || (part.per === "week" && long > 28_000) ? "month" : part.per ?? (long <= 31 ? "day" : long <= 183 ? "week" : long <= 1100 ? "month" : "year");
      const bins = new Map<string, AppRecord[]>();
      for (let b = binOf(from, per), n = 0, end = binOf(to, per); b <= end && n < 5000; b = nextBin(b, per), n++) bins.set(b, []);
      for (const [d, r] of dated) bins.get(binOf(d, per))?.push(r);
      out.title = titleOf(part, rowsOf, per);
      out.split = say(per === "day" ? "Day" : per === "week" ? "Week" : per === "month" ? "Month" : "Year");
      out.time = true;
      out.rows = [...bins].map(([b, list]) => knows({ ...binWords(b, per), ...measureOf(part, list) }, list));
      if (part.and) {
        const more = across(t, part, part.and, dated.map(([, r]) => r), [...bins.values()], rowsOf, !(mixed && part.and === money?.name), true);
        out.across = more.across;
        if (more.several) notes.push(say("{0} with several counts in each.", capital(t.one)));
        out.chart = out.rows;
        return out;
      }
      out.chart = out.rows.slice(-limits.bins);
      if (out.chart.length < out.rows.length) notes.push(say(per === "day" ? "The last {0} days are drawn. The table has all of them." : per === "week" ? "The last {0} weeks are drawn. The table has all of them." : per === "month" ? "The last {0} months are drawn. The table has all of them." : "The last {0} years are drawn. The table has all of them.", num(limits.bins)));
      return out;
    }

    const f = fieldOf(t, part.by);
    const most = part.look === "split" ? limits.shares : limits.groups;
    const { list, several } = parted(t, part.by, part, rows, rowsOf);
    out.title = titleOf(part, rowsOf);
    out.split = part.by === WHO ? say("Person") : capital(f ? tools.say(f) : "");
    out.rows = list.map(({ label, value, many, rows }) => knows({ label, value, many }, rows));
    // Amounts in several currencies come to nothing together: not along a row of them, and not down a column.
    const more = part.and ? across(t, part, part.and, rows, list.map((x) => x.rows), rowsOf, !(mixed && part.and === money?.name), !(part.by === money?.name && amount && tools.isMoney(t, amount) && list.length > 1)) : null;
    if (several || more?.several) notes.push(say("{0} with several counts in each.", capital(t.one)));
    if (more) {
      out.across = more.across;
      out.chart = out.rows;
      return out;
    }
    if (list.length <= most) out.chart = out.rows;
    else {
      const top = list.filter((x) => x.key !== "").sort((a, b) => (b.value ?? 0) - (a.value ?? 0)).slice(0, most - 1);
      const rest = list.filter((x) => !top.includes(x));
      out.chart = top.map(({ label, value, many, rows }) => knows({ label, value, many }, rows));
      if (part.average) notes.push(say("The {0} highest are drawn. The table has all of them.", num(top.length)));
      else {
        // One that is in several of them is there once, in the number as in the list behind it.
        const once = [...new Set(rest.flatMap((x) => x.rows))];
        out.chart.push(knows({ label: say("Other ({0})", num(rest.length)), ...measureOf(part, once) }, once));
      }
    }
    return out;
  };

  /** What a condition can be: the values there are, most used first. */
  const valuesOf = (t: TableSpec, field: string, rowsOf: RowsOf): { label: string; is: string }[] => {
    const f = fieldOf(t, field);
    if (f?.type === "yesno") return [{ label: say("Yes"), is: "yes" }, { label: say("No"), is: "no" }];
    const g = grouper(t, field, rowsOf);
    const count = new Map<string, { label: string; n: number }>((f?.options ?? []).map((o) => [o.toLowerCase(), { label: o, n: 0 }]));
    for (const r of rowsOf(t.name)) for (const x of g.of(r)) { const c = count.get(x.key); if (c) c.n++; else count.set(x.key, { label: x.label, n: 1 }); }
    const list = [...count].map(([is, c]) => ({ is, ...c }));
    if (!f?.options) list.sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
    return [...list.filter((x) => x.is), ...list.filter((x) => !x.is)].slice(0, 200).map(({ label, is }) => ({ label, is }));
  };

  /** The report every app has from the start, from what its tables hold: the figures first, then what they are made of. */
  const starting = (rowsOf: RowsOf, shared = false): Report => {
    const figures: ReportPart[] = [];
    const charts: ReportPart[] = [];
    const full = tables.filter((t) => rowsOf(t.name).length > 0);
    // The table with the most in it is what the app is about.
    const main = [...full].sort((a, b) => rowsOf(b.name).length - rowsOf(a.name).length || tables.indexOf(a) - tables.indexOf(b));
    main.slice(0, 3).forEach((t, i) => {
      const rows = rowsOf(t.name).map((r) => tools.work(t, r) as Record<string, unknown>);
      const table = t.name;
      figures.push({ table, look: "figure" });
      const numbers = t.fields.filter((f) => tools.adding(t, f) && rows.some((r) => typeof r[f.name] === "number"));
      const mean = (f: TableField) => tools.adding(t, f) === "average";
      // One that is worked out is the one the person cares for: a line's total rather than its price.
      const main_ = numbers.find((f) => f.works && !mean(f)) ?? numbers.find((f) => !mean(f)) ?? numbers[0];
      const sum: Pick<ReportPart, "of" | "average"> = main_ ? { of: main_.name, ...(mean(main_) ? { average: true as const } : {}) } : {};
      // Amounts of more than one currency: a figure for each of the most used, and what is split otherwise is counted.
      const coin = tools.moneyIn(t);
      const money = main_ && tools.isMoney(t, main_) && !mean(main_) ? coin : undefined;
      const used = money ? valuesOf(t, money.name, rowsOf).filter((x) => x.is && rows.some((r) => String(r[money.name] ?? "").trim().toLowerCase() === x.is && typeof r[main_?.name ?? ""] === "number")) : [];
      const apart = used.length > 1 ? money : undefined;
      if (apart) for (const x of used.slice(0, 3)) figures.push({ table, ...sum, look: "figure", only: { field: apart.name, is: x.is } });
      else if (main_) figures.push({ table, ...sum, look: "figure" });
      if (i > 1) return;
      // How often a record comes back is no kind of it.
      const kinds = t.fields.filter((f) => f.type === "choice" && !f.repeat);
      const kind = kinds.find((f) => /status|stage|state/i.test(f.name)) ?? kinds[0];
      const other = apart && apart !== kind ? apart : kinds.find((f) => f !== kind && f !== coin) ?? (kind ? undefined : t.fields.find((f) => ["yesno", "list"].includes(f.type)));
      const link = t.fields.find((f) => ["link", "record"].includes(f.type) && rows.some((r) => r[f.name]));
      const day = ownDay(t, rows as unknown as AppRecord[]);
      const days = new Set(rows.map((r) => dayIn(r as unknown as AppRecord, day)).filter(Boolean));
      if (days.size > 2) charts.push({ table, ...(main_ && !mean(main_) && !apart ? sum : {}), by: day, look: "line" });
      if (kind) charts.push({ table, by: kind.name, look: "bars" });
      if (other) charts.push({ table, ...(kind && main_ ? sum : {}), by: other.name, look: looks({ table, by: other.name, ...(kind && main_ ? sum : {}) })[0] as ReportLook });
      if (link && i === 0) charts.push({ table, ...(apart ? {} : sum), by: link.name, look: "bars" });
      if (shared && i === 0) charts.push({ table, by: WHO, look: "bars" });
    });
    return { title: say("Overview"), span: "all", parts: [...figures.slice(0, 4), ...charts.slice(0, 6)] };
  };

  /** One result as lines of cells, for the file and the table on the screen. */
  const lines = (r: ReportResult): (string | number)[][] => {
    const cell = (v: number | null) => (v === null ? "" : Math.round(v * 100) / 100 + 0);
    const { across } = r;
    if (!across) return [[r.split, r.measure], ...r.rows.map((x) => [x.long ?? x.label, cell(x.value)])];
    // The last row and the last column say what the others come to; of an average, the average of all.
    const all = say(r.average ? "All" : "Total");
    return [
      [r.split, ...across.heads, ...(across.sums ? [all] : [])],
      ...r.rows.map((x, i) => [x.long ?? x.label, ...(across.cells[i] ?? []).map(cell), ...(across.sums ? [cell(x.many > 0 ? x.value : null)] : [])]),
      ...(across.under ? [[all, ...across.feet.map(cell), ...(across.sums ? [cell(across.all)] : [])]] : []),
    ];
  };
  /** The numbers of a whole report as a spreadsheet file. No text in it runs as a formula there. */
  const csv = (title: string, results: ReportResult[], words: string): string => {
    const cell = (v: string | number) => {
      let s = String(v);
      if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return /[",;\n\r\t]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const out: (string | number)[][] = [[title], [words]];
    const figures = results.filter((r) => !r.split);
    if (figures.length > 0) out.push([], ...figures.map((r) => [r.title, r.total === null ? "" : Math.round(r.total * 100) / 100 + 0]));
    for (const r of results) if (r.split) out.push([], [r.title], ...lines(r));
    return `\ufeff${out.map((l) => l.map(cell).join(",")).join("\r\n")}\r\n`;
  };

  /** One result for the clipboard: a sheet takes it as cells. Numbers as this person's sheet reads them, and no text runs as a formula. */
  const cells = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2, useGrouping: false });
  /** A sheet takes a quotation mark in front for the start of a longer cell, and all that follows for that cell. */
  const quoted = (s: string) => (s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s);
  const tabbed = (r: ReportResult): string => lines(r).map((l) => l.map((c) => (typeof c === "number" ? cells.format(c) : quoted(c.replace(/\s+/g, " ").replace(/^(?=[=+\-@])/, "'")))).join("\t")).join("\n");
  /** The records behind a number, as a list says them: with what each adds to it the largest first, else the latest day first. */
  const listed = (part: ReportPart, rows: readonly AppRecord[]): { id: string; name: string; value?: number | null; day: string }[] => {
    const t = byName(part.table);
    if (!t) return [];
    const of = part.of, day = part.by && isDay(t, part.by) ? part.by : ownDay(t, rows);
    return rows.map((r) => {
      const v = of ? (r as Record<string, unknown>)[of] : undefined;
      return { id: r.id, name: tools.called(t, r) || say("Without a name"), ...(of ? { value: typeof v === "number" && Number.isFinite(v) ? v : null } : {}), key: dayIn(r, day) };
    }).sort((a, b) => (of ? (b.value ?? -Infinity) - (a.value ?? -Infinity) || 0 : 0) || b.key.localeCompare(a.key) || a.name.localeCompare(b.name)).map(({ key, ...x }) => ({ ...x, day: key ? LONG.format(dateOf(key)) : "" }));
  };

  /** Archived records among what a report counts, whether it counts them or not. */
  const archived = (r: Report, rowsOf: RowsOf): number => [...new Set(r.parts.map((p) => p.table))].reduce((n, table) => n + rowsOf(table).filter((x) => tools.old(x)).length, 0);

  return { read, result, behind: (row: object) => behind.get(row) ?? [], inside: (across: object, row: number, col: number) => inside.get(across)?.(row, col) ?? [], listed, tabbed, onlyOf, asked, valueWords, archived, titleOf, starting, measures, splits, looks, valuesOf, csv, lines, num, spans: SPANS, own, spanWords, daysOf, fieldOf, byName, isDay, ownDay, WHO, ADDED, groupable };
}
