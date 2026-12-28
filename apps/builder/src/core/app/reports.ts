// What a report on an app's records says (docs/design/builder-app-reports.md): how many, how much and how that changed, split by a
// field or over time. A report is only its choices, never numbers, so it is always worked out from the records as they are now, and
// a shared one shows each person the same. reportsPanel.ts draws it.
//
// `reportTools` is serialised into the page with `toString()`: it may not reference anything outside its own body. Pure: no DOM.
import type { AppRecord, recordTools, TableField, TableSpec } from "./records";

export const REPORT_LIMITS = { reports: 40, parts: 12, title: 80, /** Bars in one chart; the rest is "Other". */ groups: 8, /** The same for shares of a whole. */ shares: 6, /** Points on one time line. */ bins: 60 } as const;

export type ReportLook = "figure" | "bars" | "split" | "line" | "table";
export type ReportSpan = "all" | "week" | "days" | "month" | "last" | "year";
export type ReportPer = "day" | "week" | "month" | "year";

export interface ReportPart {
  table: string;
  /** The number that is added up. Missing: the records are counted. */
  of?: string;
  average?: true;
  /** A field, `@added` for the day a record was added, or `@who` for the person who added it. Missing: one figure. */
  by?: string;
  /** For a day: how long one step is. Missing: what fits. */
  per?: ReportPer;
  look: ReportLook;
  only?: { field: string; is: string };
}
export interface Report {
  title: string;
  span: ReportSpan;
  parts: ReportPart[];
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
  /** Everything, for the table and the file. */
  rows: ReportRow[];
  /** The same with the small ones as one, for a chart. */
  chart: ReportRow[];
  /** All of it as one number. Null: no record has one. */
  total: number | null;
  many: number;
  /** How it stands against the time before, in words. */
  change?: string;
  /** What a reader has to know to read it right. */
  notes: string[];
}

export function reportTools(tools: ReturnType<typeof recordTools>, limits: typeof REPORT_LIMITS, tables: readonly TableSpec[]) {
  const ADDED = "@added";
  const WHO = "@who";
  const LOOKS: readonly ReportLook[] = ["figure", "bars", "split", "line", "table"];
  const SPANS: readonly { span: ReportSpan; label: string }[] = [
    { span: "all", label: "All time" },
    { span: "week", label: "Last 7 days" },
    { span: "days", label: "Last 30 days" },
    { span: "month", label: "This month" },
    { span: "last", label: "Last month" },
    { span: "year", label: "This year" },
  ];
  const PERS: readonly ReportPer[] = ["day", "week", "month", "year"];
  const plain = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  const num = (n: number) => plain.format(n);
  const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const two = (n: number) => String(n).padStart(2, "0");
  const dayKey = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  // At noon: a day with a change of the clocks is still one day.
  const dateOf = (key: string) => new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7) || 1) - 1, Number(key.slice(8, 10) || 1), 12);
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
  /** Choices that are all kinds of money, whatever the field is called: "EUR", "₹", "USD ($)". */
  const moneys = (options: readonly string[] | undefined) => {
    const known = new Intl.DisplayNames("en", { type: "currency", fallback: "none" });
    return (options?.length ?? 0) > 1 && options?.every((o) => { const m = /^(?:\p{Sc}|([A-Z]{3})(?:\s*\(?\p{Sc}\)?)?|\p{Sc}\s*\(?([A-Z]{3})\)?)$/u.exec(o.trim()), code = m?.[1] ?? m?.[2]; return m !== null && (!code || known.of(code) !== undefined); }) === true;
  };
  /** The field that says which money a record's amounts are in, where an app keeps more than one kind. */
  const moneyIn = (t: TableSpec) => t.fields.find((f) => ["choice", "text"].includes(f.type) && !f.works && ([f.name, f.label ?? ""].some((n) => /(?:currency|währung|waehrung|devise|moneda|moeda|valuta|waluta|para ?birimi|валюта|mata ?uang|loại tiền|tiền tệ|मुद्रा|நாணயம்|కరెన్సీ|عملة|通貨|통화|币种|货币)$/i.test(n.trim())) || moneys(f.options)));
  /** Whether a number is an amount of money: not how many, how long or how good. */
  const isMoney = (f: TableField) => f.works || /price|amount|cost|total|value|fee|budget|sum|paid|pay|revenue|income|expense|salary|rent|bill|invoice|deposit|balance|spen[dt]|charge|tax|preis|betrag|kosten|summe|umsatz|gebühr|miete|rechnung|prix|montant|co[uû]t|valeur|loyer|facture|precio|importe|monto|valor|factura|pre[cç]o|custo|fatura|prezzo|importo|fattura|bedrag|prijs|pris(?!m|o)|belopp|kostnad|cena|kwota|koszt|fiyat|tutar|ücret|цен|сумм|стоим|harga|biaya|giá|tiền|कीमत|राशि|मूल्य|விலை|தொகை|ధర|సొమ్ము|سعر|مبلغ|تكلفة|金額|価格|料金|费用|金额|价|가격|금액|비용/i.test(`${f.name} ${f.label ?? ""}`);
  const groupable = (f: TableField) => !f.works && ["choice", "list", "yesno", "link", "record", "text"].includes(f.type);

  /** The day a record is about: its own first date, unless that is when something is to happen, else the day it was added. */
  const ownDay = (t: TableSpec, rows: readonly AppRecord[]) =>
    (t.fields.find((f) => moment(f) && !/^(end|close|finish)/i.test(f.name) && rows.length > 0 && rows.slice(0, 50).every((r) => dayIn(r, f.name))) ??
      t.fields.find((f) => ["date", "datetime"].includes(f.type) && !/due|deadline|until|^end|expire|expiry|next|again|follow|remind|return|review|renew|fällig|faellig|frist|ablauf|échéance|echeance|prochain|vence|venci|pr[oó]xim|scaden|prossim|verval|förfall|termin|son ?tarih|bitiş|срок|tenggat|hạn|मियाद|期限|到期|截止|마감/i.test(`${f.name} ${f.label ?? ""}`)))?.name ?? ADDED;
  const dayIn = (r: AppRecord, day: string): string => {
    const v = day === ADDED ? r.createdAt : (r as Record<string, unknown>)[day];
    if (typeof v === "number" && v > 0) return dayKey(new Date(v));
    return typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : "";
  };

  /** The first and last day of a span, and of the one before it where the two are equally long. */
  const range = (span: ReportSpan, now: Date): { from: string; to: string; was?: { from: string; to: string; words: string } } | null => {
    const today = dayKey(now);
    const y = now.getFullYear();
    const m = now.getMonth();
    const first = (back: number) => dayKey(new Date(y, m - back, 1, 12));
    if (span === "week") return { from: plus(today, -6), to: today, was: { from: plus(today, -13), to: plus(today, -7), words: "the 7 days before" } };
    if (span === "days") return { from: plus(today, -29), to: today, was: { from: plus(today, -59), to: plus(today, -30), words: "the 30 days before" } };
    if (span === "month") return { from: first(0), to: plus(first(-1), -1) };
    if (span === "last") return { from: first(1), to: plus(first(0), -1), was: { from: first(2), to: plus(first(1), -1), words: "the month before" } };
    return span === "year" ? { from: `${y}-01-01`, to: `${y}-12-31` } : null;
  };

  // ---- what can be chosen

  /** All of a number together. A field called "total" says so itself. */
  const summed = (f: TableField) => (/^total\b/i.test(tools.say(f)) ? tools.say(f) : `total ${tools.say(f)}`);
  const measures = (t: TableSpec): { label: string; of?: string; average?: true }[] => [
    { label: `How many ${t.many}` },
    ...t.fields.filter((f) => f.type === "number").flatMap((f) => [
      { label: capital(summed(f)), of: f.name },
      { label: `Average ${tools.say(f)}`, of: f.name, average: true as const },
    ]),
  ];
  const splits = (t: TableSpec, shared: boolean): { label: string; by?: string }[] => [
    { label: "Nothing, one figure" },
    ...t.fields.filter((f) => (groupable(f) || isDay(t, f.name))).map((f) => ({ label: capital(tools.say(f)), by: f.name })),
    { label: "Day it was added", by: ADDED },
    ...(shared ? [{ label: "Who added it", by: WHO }] : []),
  ];
  /** The ways a part can be drawn, the best one first. */
  const looks = (part: Pick<ReportPart, "table" | "by" | "average">): ReportLook[] => {
    const t = byName(part.table);
    if (!t || !part.by) return ["figure"];
    if (isDay(t, part.by)) return ["line", "bars", "table"];
    // Shares only of a whole: an average has none, and one record can hold several of a list.
    return part.average || fieldOf(t, part.by)?.type === "list" ? ["bars", "table"] : ["bars", "split", "table"];
  };

  // ---- reading what was saved

  /** The field a saved report means, by the name it has now: it may have been called something else when the report was made. */
  const meant = (t: TableSpec, name: unknown) => fieldOf(t, name) ?? t.fields.find((f) => f.moved?.some((o) => o.name === name));
  /** What a report asks for, as it is said now: a choice may have got another word. */
  const saidNow = (f: TableField | undefined, is: string) => Object.entries(f?.was ?? {}).find(([was]) => was.toLowerCase() === is)?.[1].toLowerCase() ?? is;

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
      }
      const only = g.only && typeof g.only === "object" ? (g.only as Record<string, unknown>) : null;
      if (only) {
        const f = meant(t, only.field);
        // Without its condition a figure would say something else.
        if ((only.field !== WHO && !(f && groupable(f))) || typeof only.is !== "string") continue;
        part.only = { field: f?.name ?? String(only.field), is: saidNow(f, only.is.slice(0, 200)) };
      }
      const can = looks(part);
      part.look = LOOKS.includes(g.look as ReportLook) && can.includes(g.look as ReportLook) ? (g.look as ReportLook) : (can[0] as ReportLook);
      parts.push(part);
    }
    return { title: v.title.replace(/\s+/g, " ").trim().slice(0, limits.title) || "Report", span: SPANS.some((s) => s.span === v.span) ? (v.span as ReportSpan) : "all", parts };
  };

  // ---- working it out

  type RowsOf = (table: string) => AppRecord[];
  /** What a record holds of a field, as the groups it falls in: a key, and how it is said. "" is none. */
  const grouper = (t: TableSpec, by: string, rowsOf: RowsOf) => {
    const f = fieldOf(t, by);
    const to = f?.type === "link" ? byName(f.table) : undefined;
    const names = new Map(to ? rowsOf(to.name).map((r): [string, string] => [r.id, tools.title(to, r)]) : []);
    const none = by === WHO ? "Not known" : `No ${f ? tools.say(f) : "answer"}`;
    return {
      none,
      of: (r: AppRecord): { key: string; label: string }[] => {
        let v = by === WHO ? (r as Record<string, unknown>).addedBy : (r as Record<string, unknown>)[by];
        // A record of another app goes by the name kept with it: the app it is in may not be here.
        if (f?.type === "record") v = (v as { name?: unknown } | null)?.name;
        if (f?.type === "yesno") return [{ key: v === true ? "yes" : "no", label: v === true ? "Yes" : "No" }];
        const list = (Array.isArray(v) ? [...new Set(v.map(String))] : [v === null || v === undefined ? "" : String(v)]).map((s) => s.trim()).filter((s, _i, all) => s || all.length === 1);
        if (list.length === 0) list.push("");
        return list.map((s) => {
          if (to) return names.has(s) ? { key: s, label: names.get(s) || "Without a name" } : { key: "", label: none };
          // The same word in other letters is the same group.
          return s ? { key: s.toLowerCase(), label: s } : { key: "", label: none };
        });
      },
    };
  };

  const what = (t: TableSpec, part: ReportPart) => {
    const f = part.of ? fieldOf(t, part.of) : undefined;
    return !f ? t.many : part.average ? `average ${tools.say(f)}` : summed(f);
  };
  const onlyWords = (t: TableSpec, part: ReportPart, rowsOf: RowsOf): string => {
    if (!part.only) return "";
    const f = fieldOf(t, part.only.field);
    const is = part.only.is;
    if (f?.type === "yesno") return `, ${is === "yes" ? "" : "not "}${tools.say(f)}`;
    const g = grouper(t, part.only.field, rowsOf);
    if (!is) return `, ${g.none.toLowerCase()}`;
    for (const r of rowsOf(t.name)) for (const x of g.of(r)) if (x.key === is) return `, ${x.label}`;
    return `, ${f?.options?.find((o) => o.toLowerCase() === is) ?? (f?.type === "link" ? "one that was removed" : is)}`;
  };
  const titleOf = (part: ReportPart, rowsOf: RowsOf, per?: ReportPer): string => {
    const t = byName(part.table);
    if (!t) return "";
    const f = part.by ? fieldOf(t, part.by) : undefined;
    const by = !part.by ? "" : part.by === WHO ? " by who added it" : isDay(t, part.by) ? ` by ${per ?? part.per ?? (f ? tools.say(f) : "day added")}` : f?.type === "yesno" ? `, ${tools.say(f)} or not` : ` by ${f ? tools.say(f) : ""}`;
    return capital(`${what(t, part)}${by}${onlyWords(t, part, rowsOf)}`);
  };

  const measureOf = (part: ReportPart, rows: AppRecord[]): { value: number | null; many: number } => {
    if (!part.of) return { value: rows.length, many: rows.length };
    const of = part.of;
    const given = rows.map((r) => (r as Record<string, unknown>)[of]).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    const sum = given.reduce((n, v) => n + v, 0);
    if (part.average) return { value: given.length > 0 ? sum / given.length : null, many: given.length };
    // Cents add up to whole cents.
    return { value: Math.round(sum * 1e6) / 1e6, many: given.length };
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
    return { label: DAY.format(d), long: per === "week" ? `Week of ${LONG.format(d)}` : LONG.format(d) };
  };

  const result = (part: ReportPart, span: ReportSpan, rowsOf: RowsOf, now = new Date()): ReportResult => {
    const t = byName(part.table);
    if (!t) return { title: "", measure: "", split: "", look: part.look, rows: [], chart: [], total: null, many: 0, notes: [] };
    const notes: string[] = [];
    let all = rowsOf(t.name).map((r) => tools.work(t, r) as AppRecord);
    if (part.only) {
      const { field, is } = part.only;
      const g = grouper(t, field, rowsOf);
      all = all.filter((r) => g.of(r).some((x) => x.key === is));
    }
    const day = isDay(t, part.by) ? String(part.by) : ownDay(t, all);
    const when = range(span, now);
    const within = (at: { from: string; to: string }) => all.filter((r) => { const d = dayIn(r, day); return d >= at.from && d <= at.to; });
    const rows = when ? within(when) : all;
    const dayField = fieldOf(t, day);
    if (when) {
      const without = day === ADDED ? 0 : all.filter((r) => !dayIn(r, day)).length;
      if (without > 0) notes.push(`${num(without)} without a ${dayField ? tools.say(dayField) : "date"} ${without === 1 ? "is" : "are"} left out.`);
    }
    const whole = measureOf(part, rows);
    if (part.of && whole.many < rows.length) notes.push(`${num(rows.length - whole.many)} of ${num(rows.length)} ${rows.length === 1 ? t.one : t.many} ${rows.length - whole.many === 1 ? "has" : "have"} no ${tools.say(fieldOf(t, part.of) as TableField)}.`);
    // Euros and rupees make no sum: whoever reads one has to know.
    const money = moneyIn(t), amount = part.of ? fieldOf(t, part.of) : undefined;
    if (money && amount && isMoney(amount) && part.by !== money.name) {
      const kinds = grouper(t, money.name, rowsOf), used = new Map(rows.filter((r) => typeof (r as Record<string, unknown>)[amount.name] === "number").flatMap((r) => kinds.of(r)).filter((x) => x.key).map((x) => [x.key, x.label] as const));
      if (used.size > 1) notes.push(`These are in ${num(used.size)} currencies (${[...used.values()].sort().slice(0, 4).join(", ")}${used.size > 4 ? " and more" : ""}) and are added up as they are. Split them by ${tools.say(money)} to see each.`);
    }
    const out: ReportResult = { title: "", measure: capital(what(t, part)), split: "", look: part.look, rows: [], chart: [], total: whole.value, many: rows.length, notes };

    if (when?.was) {
      const before = measureOf(part, within(when.was));
      if (whole.value !== null && before.value !== null) {
        const by = Math.round((whole.value - before.value) * 100) / 100;
        const more = part.average ? ["higher", "lower"] : part.of ? ["more", "less"] : ["more", "fewer"];
        out.change = by === 0 ? `The same as ${when.was.words}` : `${num(Math.abs(by))} ${by > 0 ? more[0] : more[1]} than ${when.was.words}`;
      }
    }
    if (!part.by) {
      out.title = titleOf(part, rowsOf);
      out.rows = out.chart = [{ label: out.title, value: whole.value, many: whole.many }];
      return out;
    }

    if (isDay(t, part.by)) {
      const dated = rows.map((r): [string, AppRecord] => [dayIn(r, day), r]).filter(([d]) => d);
      if (!when && dated.length < rows.length) notes.push(`${num(rows.length - dated.length)} without a ${dayField ? tools.say(dayField) : "date"} ${rows.length - dated.length === 1 ? "is" : "are"} left out.`);
      const days = dated.map(([d]) => d).sort();
      const today = dayKey(now);
      const last = days[days.length - 1] ?? today;
      // Up to today, so that a quiet end shows, and further only where there is something.
      const from = when ? when.from : (days[0] ?? today);
      const to = when ? [when.to, [last, today].sort()[1] as string].sort()[0] as string : day === ADDED && today > last ? today : last;
      const long = Math.round((dateOf(to).getTime() - dateOf(from).getTime()) / 86_400_000) + 1;
      const per = part.per ?? (long <= 31 ? "day" : long <= 183 ? "week" : long <= 1100 ? "month" : "year");
      const bins = new Map<string, AppRecord[]>();
      for (let b = binOf(from, per), n = 0, end = binOf(to, per); b <= end && n < 5000; b = nextBin(b, per), n++) bins.set(b, []);
      for (const [d, r] of dated) bins.get(binOf(d, per))?.push(r);
      out.title = titleOf(part, rowsOf, per);
      out.split = capital(per);
      out.rows = [...bins].map(([b, list]) => ({ ...binWords(b, per), ...measureOf(part, list) }));
      out.chart = out.rows.slice(-limits.bins);
      if (out.chart.length < out.rows.length) notes.push(`The last ${num(limits.bins)} ${per}s are drawn. The table has all of them.`);
      return out;
    }

    const f = fieldOf(t, part.by);
    const g = grouper(t, part.by, rowsOf);
    const groups = new Map<string, { label: string; rows: AppRecord[] }>();
    // The options in the order the app gives them, also those nobody chose: an empty stage says something.
    for (const o of f?.type === "choice" || f?.type === "list" ? (f.options ?? []) : []) groups.set(o.toLowerCase(), { label: o, rows: [] });
    const most = part.look === "split" ? limits.shares : limits.groups;
    const ordered = groups.size > 0 && groups.size <= limits.groups;
    for (const r of rows) for (const x of g.of(r)) {
      const at = groups.get(x.key);
      if (at) at.rows.push(r);
      else groups.set(x.key, { label: x.label, rows: [r] });
    }
    const said = [...groups].map(([key, x]) => ({ key, label: x.label, ...measureOf(part, x.rows) }));
    const kept = ordered ? said : said.filter((x) => x.many > 0 || x.key === "").sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || a.label.localeCompare(b.label));
    // None comes last, whatever its size.
    const list = [...kept.filter((x) => x.key !== ""), ...kept.filter((x) => x.key === "")];
    out.title = titleOf(part, rowsOf);
    out.split = part.by === WHO ? "Person" : capital(f ? tools.say(f) : "");
    out.rows = list.map(({ label, value, many }) => ({ label, value, many }));
    if (f?.type === "list" && rows.some((r) => g.of(r).length > 1)) notes.push(`${capital(t.one)} with several counts in each.`);
    if (list.length <= most) out.chart = out.rows;
    else {
      const top = list.filter((x) => x.key !== "").sort((a, b) => (b.value ?? 0) - (a.value ?? 0)).slice(0, most - 1);
      const rest = list.filter((x) => !top.includes(x));
      out.chart = top.map(({ label, value, many }) => ({ label, value, many }));
      if (part.average) notes.push(`The ${num(top.length)} highest are drawn. The table has all of them.`);
      else out.chart.push({ label: `Other (${num(rest.length)})`, value: rest.reduce((n, x) => n + (x.value ?? 0), 0), many: rest.reduce((n, x) => n + x.many, 0) });
    }
    return out;
  };

  /** What a condition can be: the values there are, most used first. */
  const valuesOf = (t: TableSpec, field: string, rowsOf: RowsOf): { label: string; is: string }[] => {
    const f = fieldOf(t, field);
    if (f?.type === "yesno") return [{ label: "Yes", is: "yes" }, { label: "No", is: "no" }];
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
      const numbers = t.fields.filter((f) => f.type === "number" && !/^(year|order|position|rank|index|number|no|phone|zip)$|_?(id|no|nr)$/i.test(f.name) && rows.some((r) => typeof r[f.name] === "number"));
      const mean = (f: TableField) => /rating|score|stars|grade|age|percent|rate|temp|weight|height|level|speed|average/i.test(f.name);
      // One that is worked out is the one the person cares for: a line's total rather than its price.
      const main_ = numbers.find((f) => f.works && !mean(f)) ?? numbers.find((f) => !mean(f)) ?? numbers[0];
      const sum: Pick<ReportPart, "of" | "average"> = main_ ? { of: main_.name, ...(mean(main_) ? { average: true as const } : {}) } : {};
      // Amounts of more than one currency: a figure for each of the most used, and what is split otherwise is counted.
      const coin = moneyIn(t);
      const money = main_ && isMoney(main_) && !mean(main_) ? coin : undefined;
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
    return { title: "Overview", span: "all", parts: [...figures.slice(0, 4), ...charts.slice(0, 6)] };
  };

  /** One result as lines of cells, for the file and the table on the screen. */
  const lines = (r: ReportResult): (string | number)[][] => [
    [r.split, r.measure],
    ...r.rows.map((x) => [x.long ?? x.label, x.value === null ? "" : Math.round(x.value * 100) / 100]),
  ];
  /** The numbers of a whole report as a spreadsheet file. No text in it runs as a formula there. */
  const csv = (title: string, results: ReportResult[], words: string): string => {
    const cell = (v: string | number) => {
      let s = String(v);
      if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return /[",;\n\r\t]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const out: (string | number)[][] = [[title], [words]];
    const figures = results.filter((r) => !r.split);
    if (figures.length > 0) out.push([], ...figures.map((r) => [r.title, r.total === null ? "" : Math.round(r.total * 100) / 100]));
    for (const r of results) if (r.split) out.push([], [r.title], ...lines(r));
    return `\ufeff${out.map((l) => l.map(cell).join(",")).join("\r\n")}\r\n`;
  };

  return { read, result, titleOf, starting, measures, splits, looks, valuesOf, csv, lines, num, spans: SPANS, fieldOf, byName, isDay, ownDay, WHO, ADDED, groupable };
}
