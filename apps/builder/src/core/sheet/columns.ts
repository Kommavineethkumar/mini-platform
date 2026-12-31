// What the columns of a spreadsheet hold: their names, and a type of a table's field for each (core/app/records.ts FIELD_TYPES),
// worked out from the cells (docs/design/builder-app-import.md).
//
// `columnReader` is one closed function, like `sheetReader` (read.ts): Builder calls it, and a made app's page gets its source.
// Pure: no DOM, no Preact.
import type { Sheet } from "./read";

/** The types a column can turn out to have: a field's types, without the ones no cell can be (link, file, list). */
export type ColumnType = "text" | "long" | "number" | "date" | "datetime" | "yesno" | "choice" | "email" | "url";

export interface SheetColumn {
  header: string;
  type: ColumnType;
  /** `choice`: the words in it, the most used first. */
  options?: string[];
  /** Every row has a value. */
  required?: true;
  /** Up to three different values, as they stand in the sheet. */
  samples: string[];
  /** Cells with something in them. */
  filled: number;
  /** How many of those do not fit the type. They are few, or the column would be text. */
  odd?: number;
  /** Dates written in figures: whether the day or the month comes first. */
  order?: "day" | "month";
  /** No date in the column says which comes first, so `order` is what is usual for the person's language. Say so. */
  assumed?: true;
  /** Numbers here are written like 1.234,50. */
  comma?: true;
}

/** A sheet as a table: the row with the names of the columns found, the rows under it, and no empty columns. */
export interface SheetTable {
  headers: string[];
  rows: string[][];
  /** The number each of `rows` has in the spreadsheet. */
  at: number[];
  /** Which of the sheet's rows holds the names, or -1 when none does and they are "Column 1", "Column 2". */
  named: number;
  /** The row that only adds the others up, by its number in the spreadsheet. It is not one of `rows`: as a record it would double every total. */
  total?: number;
}

export function columnReader(lang: string) {
  const months = new Map<string, number>();
  for (const l of ["en", lang])
    for (let m = 0; m < 12; m++)
      for (const month of ["long", "short"] as const) {
        try {
          const word = new Date(2026, m, 15).toLocaleDateString(l, { month }).toLowerCase().replace(/\.$/, "");
          if (/^\p{L}{3,}$/u.test(word)) months.set(word, m + 1);
        } catch {
          // Not a language this browser knows: English is there.
        }
      }
  months.set("sept", 9);
  /** What is usual where the person is. */
  const country = (globalThis as { miniHome?: { country?: string } }).miniHome?.country;
  // The countries of `monthFirst` in @mini/sdk/days (test/sheet-read.test.ts holds the two together). Without a country, the language says.
  const monthFirst = country ? "AF AS AX BI BQ BT CA CF CN GL GU HT IR JP KG KR LK MH MN MP NE NP PA PH PR PY SO TW UM US VI".split(" ").includes(country) : /^en(-US)?$/i.test(lang);

  const clean = (s: string) => s.trim().replace(/\s+/g, " ");
  const two = (n: number) => String(n).padStart(2, "0");

  // ---- one cell

  /** A number as people write one, or null: currency, %, thousands, (12) for minus twelve. `comma`: 1.234,50. */
  const number = (cell: string, comma = false): number | null => {
    let s = clean(cell).replace(/[−–]/g, "-");
    let minus = false;
    if (/^\(.+\)$/.test(s)) {
      minus = true;
      s = s.slice(1, -1);
    }
    s = s.replace(/^([-+]?)\s*(?:\p{Sc}|(?:[A-Z]{1,3}\p{Sc})|(?:[A-Z]{3}|Rs\.?|kr\.?)(?=[\s\d.,-]))\s*/u, "$1").replace(/\s*(?:%|\p{Sc}|[A-Z]{3}|kr\.?|zł)$/u, "")
      // Nothing after the whole ones: "500/-" in India, "12,-" and "12.-" in Europe. It is no minus.
      .replace(/\s*(?:\/[-=]|[.,]-{1,2})$/, "");
    if (/^[\d.,\s'’]+-$/.test(s)) s = `-${s.slice(0, -1)}`;
    s = s.replace(/(\d)[\s'’](?=\d{3}(?!\d))/g, "$1");
    if (comma) s = s.replace(/[.,]/g, (c) => (c === "." ? "," : "."));
    if (/^[-+]?\d{1,3}(?:,\d{2,3})*,\d{3}(?:\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
    if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d{1,3})?$/i.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? (minus ? -n : n) : null;
  };

  /** Whether a column writes its decimals with a comma: 12,5 or 1.234,50. */
  const usesComma = (cells: readonly string[]): boolean => {
    let comma = 0;
    let dot = 0;
    for (const cell of cells) {
      const s = cell.replace(/[^\d.,]/g, "");
      const c = s.lastIndexOf(",");
      const d = s.lastIndexOf(".");
      if (c >= 0 && d >= 0) {
        if (c > d) comma++;
        else dot++;
      } else if (c >= 0) {
        if (s.indexOf(",") === c && s.length - c !== 4) comma++;
        else if (s.indexOf(",") !== c) dot++;
      } else if (d >= 0) {
        if (s.indexOf(".") !== d) comma++;
        else if (s.length - d !== 4) dot++;
      }
    }
    return comma > dot;
  };

  const TIME = /^(\d{1,2}):(\d{2})(?::\d{2}(?:[.,]\d+)?)?\s*(?:([ap])\.?\s?m\.?)?$/i;
  const clock = (s: string): string | null => {
    const m = TIME.exec(s);
    if (!m) return null;
    let h = Number(m[1]);
    if (m[3]) {
      if (h < 1 || h > 12) return null;
      h = (h % 12) + (m[3].toLowerCase() === "p" ? 12 : 0);
    }
    return h < 24 && Number(m[2]) < 60 ? `${two(h)}:${m[2]}` : null;
  };
  const day = (y: number, m: number, d: number): string | null => {
    const at = new Date(y, m - 1, d);
    return at.getMonth() === m - 1 && at.getDate() === d ? `${y}-${two(m)}-${two(d)}` : null;
  };
  const FIGURES = /^(\d{1,2})[-/. ]\s?(\d{1,2})[-/. ]\s?(\d{4}|\d{2})\.?(?=$|[\sT,])/;
  /** A date as people write one: `day` as 2026-03-31, `time` as 14:30 or "". Null when it is not one. */
  const date = (cell: string, order: "day" | "month"): { day: string; time: string } | null => {
    const s = clean(cell);
    if (s.length < 6 || s.length > 48) return null;
    const year = (y: string) => (y.length === 4 ? Number(y) : Number(y) + (Number(y) < 70 ? 2000 : 1900));
    let found: string | null = null;
    let used = 0;
    let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?=$|[\sT,])/.exec(s);
    if (m) {
      // With its own time zone it is a moment: shown at the person's own time.
      if (/T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(s)) {
        const at = new Date(s);
        return Number.isNaN(at.getTime()) ? null : { day: day(at.getFullYear(), at.getMonth() + 1, at.getDate()) ?? "", time: `${two(at.getHours())}:${two(at.getMinutes())}` };
      }
      found = day(Number(m[1]), Number(m[2]), Number(m[3]));
      used = m[0].length;
    } else if ((m = FIGURES.exec(s))) {
      const [a, b] = [Number(m[1]), Number(m[2])];
      // One that can only be read the other way round is read that way.
      const first = b > 12 ? "month" : a > 12 ? "day" : order;
      found = first === "day" ? day(year(m[3] ?? ""), b, a) : day(year(m[3] ?? ""), a, b);
      used = m[0].length;
    } else if ((m = /^(?:\p{L}{2,}\.?,?\s)?(\d{1,2})(?:st|nd|rd|th|\.)?[\s-](?:of\s)?(\p{L}{3,})\.?,?[\s-](\d{4}|\d{2})(?=$|[\sT,])/u.exec(s))) {
      const at = months.get((m[2] ?? "").toLowerCase());
      if (at) found = day(year(m[3] ?? ""), at, Number(m[1]));
      used = m[0].length;
    } else if ((m = /^(?:\p{L}{2,}\.?,?\s)?(\p{L}{3,})\.?[\s-](\d{1,2})(?:st|nd|rd|th)?,?[\s-](\d{4}|\d{2})(?=$|[\sT,])/u.exec(s))) {
      const at = months.get((m[1] ?? "").toLowerCase());
      if (at) found = day(year(m[3] ?? ""), at, Number(m[2]));
      used = m[0].length;
    }
    if (!found) return null;
    const rest = s.slice(used).replace(/^[\sT,]+(?:at\s)?/, "");
    const time = rest ? clock(rest) : "";
    return time === null ? null : { day: found, time };
  };

  /** Which comes first in a column of dates in figures: any date that can be read only one way says it for all. */
  const dateOrder = (cells: readonly string[]): { order: "day" | "month"; assumed: boolean } | null => {
    let first = 0;
    let second = 0;
    let dots = 0;
    let any = 0;
    for (const cell of cells) {
      const m = FIGURES.exec(clean(cell));
      if (!m) continue;
      any++;
      if (Number(m[1]) > 12) first++;
      else if (Number(m[2]) > 12) second++;
      if (/^\d+\./.test(m[0])) dots++;
    }
    if (any === 0) return null;
    if (first !== second) return { order: first > second ? "day" : "month", assumed: false };
    // 31.12.2026: written with dots, the day comes first everywhere.
    return dots > any / 2 ? { order: "day", assumed: false } : { order: monthFirst ? "month" : "day", assumed: true };
  };

  /** `loose` also takes the marks people tick with, for a field that is known to be a yes or no. */
  const yesNo = (cell: string, loose = true): boolean | null => {
    const s = clean(cell).toLowerCase();
    if (["yes", "y", "true"].includes(s) || (loose && ["1", "x", "✓", "✔", "☑", "on", "done"].includes(s))) return true;
    return ["no", "n", "false"].includes(s) || (loose && ["0", "-", "☐", "off"].includes(s)) ? false : null;
  };
  const email = (cell: string) => /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;.]{2,}$/.test(cell);
  const url = (cell: string) => /^(?:https?:\/\/|www\.)[^\s]+\.[^\s]+$/i.test(cell);

  // ---- a column

  /** Figures that name something, so they are not added up: a phone number, a postcode, an order number. */
  const CODE = /(?:^|[^a-z])(?:zip|post(?:al)?|phone|mobile|cell|tel|fax|code|sku|id|iban|account|vat|isbn|ean|barcode|serial|ref|reference)(?:[^a-z]|$)|(?:phone|code|number|no\.|nr\.?|#)$/i;

  const column = (header: string, cells: readonly string[]): SheetColumn => {
    const all: string[] = [];
    for (const cell of cells) if (cell.trim()) all.push(cell.trim());
    // A thousand cells, from all over the column, say what the rest is like.
    const step = Math.max(1, Math.ceil(all.length / 1000));
    const some = step === 1 ? all : all.filter((_, i) => i % step === 0);
    const samples = [...new Set(some.slice(0, 200).map((s) => (clean(s).length > 80 ? `${clean(s).slice(0, 79)}…` : clean(s))))].slice(0, 3);
    const out: SheetColumn = { header, type: "text", samples, filled: all.length };
    if (all.length > 0 && all.length === cells.length) out.required = true;
    if (some.length === 0) return out;
    /** Nearly all of it fits. A short column has to fit whole. */
    const fits = (test: (cell: string) => boolean): boolean => {
      let odd = 0;
      const most = some.length < 20 ? 0 : some.length * 0.05;
      for (const cell of some) if (!test(cell) && ++odd > most) return false;
      if (odd > 0) out.odd = all.filter((cell) => !test(cell)).length;
      return true;
    };
    const as = (type: ColumnType) => {
      out.type = type;
      return out;
    };
    if (fits(email)) return as("email");
    if (fits(url)) return as("url");
    if (fits((c) => yesNo(c, false) !== null)) return as("yesno");
    const order = dateOrder(some);
    if (fits((c) => date(c, order?.order ?? "day") !== null)) {
      if (order) out.order = order.order;
      if (order?.assumed) out.assumed = true;
      return as(some.some((c) => date(c, order?.order ?? "day")?.time) ? "datetime" : "date");
    }
    const comma = usesComma(some);
    if (!CODE.test(clean(header).toLowerCase().replace(/([a-z])([A-Z])/g, "$1 $2")) && !some.some((c) => /^\+|^0\d|^\d{12,}$|^\d+(?:-\d+)+$/.test(c)) && fits((c) => number(c, comma) !== null)) {
      if (comma) out.comma = true;
      return as("number");
    }
    if (some.some((c) => c.includes("\n") || c.length > 200)) return as("long");
    if (all.length >= 6) {
      const words = new Map<string, { word: string; times: number }>();
      for (const cell of all) {
        const word = clean(cell);
        const key = word.toLowerCase();
        const had = words.get(key);
        if (had) had.times++;
        else words.set(key, { word, times: 1 });
        if (words.size > 12) break;
      }
      const list = [...words.values()].sort((a, b) => b.times - a.times);
      if (list.length >= 2 && list.length <= 12 && list.length <= all.length / 3 && list.every((w) => w.word.length <= 40 && !w.word.includes("|"))) {
        out.options = list.map((w) => w.word);
        return as("choice");
      }
    }
    return out;
  };

  /** What stands before a sum: "Total", "Grand total:". */
  const SUM = /^(?:grand |sub)?(?:totals?|sum|gesamt(?:summe|betrag)?|insgesamt|summe|total général|total general|somme|suma|soma|totale(?: generale)?|somma|totaal|totalt|summa|razem|итого|всего|toplam|jumlah|कुल|योग|合計|合计|总计|總計|합계)\s*:?$/iu;
  /** Whether the last row is no thing of its own but what the ones above it come to: it says so, and at least one of its numbers is that. */
  const isSum = (rows: readonly string[][]): boolean => {
    const last = rows[rows.length - 1] ?? [], above = rows.slice(0, -1);
    if (above.length < 2 || !last.some((c) => SUM.test(clean(c)))) return false;
    let right = 0;
    for (let c = 0; c < last.length; c++) {
      const cell = last[c]?.trim() ?? "";
      if (!cell || SUM.test(clean(cell))) continue;
      const comma = usesComma(rows.map((r) => r[c] ?? "")), n = number(cell, comma);
      // It says something else as well: "Total" may be what a thing is called.
      if (n === null) return false;
      const all = above.map((r) => number(r[c] ?? "", comma)).filter((v) => v !== null), sum = all.reduce((a, b) => a + b, 0);
      if (all.length > 1 && Math.abs(sum - n) <= 0.0051 + Math.abs(n) * 1e-9) right++;
    }
    return right > 0;
  };

  /** Finds the row that names the columns and drops empty columns. `named`: the person's own answer, a row of the sheet or -1 for none. */
  const table = (sheet: Pick<Sheet, "rows"> & { at?: number[] }, named?: number): SheetTable => {
    const { rows } = sheet;
    const at = sheet.at ?? rows.map((_, i) => i + 1);
    const filled = (r: readonly string[] | undefined) => (r ?? []).filter((c) => c?.trim()).length;
    const widths = rows.slice(0, 200).map(filled).sort((a, b) => a - b);
    const usual = widths[Math.floor(widths.length / 2)] ?? 0;
    const value = (c: string) => number(c) !== null || date(c, "day") !== null || email(c) || url(c) || yesNo(c, false) !== null;
    let head = named ?? -1;
    if (named === undefined) {
      // A title, a date and a blank line often stand above the names.
      for (let i = 0; i < Math.min(rows.length, 10); i++) {
        const cells = (rows[i] ?? []).filter((c) => c?.trim());
        if (cells.length < Math.max(1, usual * 0.6)) continue;
        const next = rows[i + 1] ?? [];
        const names = !cells.some(value) && new Set(cells.map((c) => clean(c).toLowerCase())).size * 2 > cells.length;
        // Two rows of only words look alike: the first is taken for names, as nearly every sheet has them.
        if (names || (cells.filter(value).length * 2 < cells.length && next.filter((c) => c && value(c)).length > cells.filter(value).length)) head = i;
        else if (cells.length < usual) continue;
        break;
      }
    }
    const body = rows.slice(head + 1);
    const width = rows.slice(Math.max(head, 0)).reduce((n, r) => Math.max(n, r.length), 0);
    const kept: number[] = [];
    for (let c = 0; c < width; c++) if ((head >= 0 && rows[head]?.[c]?.trim()) || body.some((r) => r[c]?.trim())) kept.push(c);
    const used = new Set<string>();
    const headers = kept.map((c) => {
      const base = (head >= 0 && clean(rows[head]?.[c] ?? "").slice(0, 60)) || `Column ${c + 1}`;
      let name = base;
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
      used.add(name.toLowerCase());
      return name;
    });
    const under: SheetTable = { headers, rows: [], at: [], named: head };
    body.forEach((r, i) => {
      const cells = kept.map((c) => r[c] ?? "");
      if (!cells.some((c) => c.trim())) return;
      under.rows.push(cells);
      under.at.push(at[head + 1 + i] ?? 0);
    });
    if (isSum(under.rows)) {
      under.rows.pop();
      under.total = under.at.pop() ?? 0;
    }
    return under;
  };

  const columns = (t: Pick<SheetTable, "headers" | "rows">): SheetColumn[] => t.headers.map((h, c) => column(h, t.rows.map((r) => r[c] ?? "")));

  return { number, usesComma, date, dateOrder, yesNo, email, url, column, table, columns };
}
