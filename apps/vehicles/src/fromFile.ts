// Fill-ups and work out of a file: what Fuelio, Drivvo and Fuelly export, the file this app saves, and any table with a date, an
// odometer and how much went in. Fuelio and Drivvo write several tables under one another, each below a line that begins with ##.
// Their column names are written from memory of each one's export, not checked against a new one. Pure.
import { columnKey, parseCsv, toCsv, unguard } from "@mini/bring/csv";
import { readDays } from "@mini/bring/days";
import type { Book, Distance, Economy, Fuel } from "./core";
import { cleanText, distanceWord, economyShown, economyUnit, fuelWords, type Mark, NOTE_MAX, NUMBER_MAX, numberIn, TEXT_MAX } from "./core";
import { currencyOf, isCurrency } from "@mini/types/currencies";
import { MAX_WHOLE, SCALE } from "./money";

export const FILE_MAX = 2_000_000, ROWS_MAX = 10_000;

export interface FromFill { type: "fill"; line: number; day: string; odometer: number; amount: number; cost?: number; full: boolean; missed: boolean }
export interface FromWork { type: "work"; line: number; day: string; what: string; odometer?: number; cost?: number; note?: string }
export interface FromPaper { type: "paper"; line: number; what: string; until?: string; atOdometer?: number }
export type FromEntry = FromFill | FromWork | FromPaper;
export type LeftReason = "date" | "future" | "odometer" | "amount" | "income" | "empty" | "order";
export interface Left { line: number; text: string; reason: LeftReason }
export interface FileRead {
  from?: string;
  /** What the file says of the vehicle, for a new one. */
  name?: string; distance?: Distance; fuel?: Fuel; currency?: string; /** How this app showed its fuel use. */ economy?: Economy;
  entries: FromEntry[];
  left: Left[];
  dayFirst: boolean;
  dayExample?: { text: string; date: string };
  /** Rows with a cost that was not understood: they come without it. */
  costless: number;
}

// ------------------------------------------------------------------ out

/** Everything written down about one vehicle as one table, which this file can read again. */
export function bookCsv(b: Book): { csv: string; rows: number } {
  const v = b.vehicle, some = (n: number | undefined): number | string => n ?? "", yes = (on: boolean): string => (on ? "yes" : "no");
  const rows = [
    ...b.fills.map((f) => [v.name, "Fill-up", f.day, f.odometer, f.amount, some(f.cost), yes(f.full), yes(f.missed), "", "", "", f.economy === undefined ? "" : Math.round(economyShown(f.economy, v) * 100) / 100]),
    ...b.works.map((w) => [v.name, "Work", w.day, some(w.odometer), "", some(w.cost), "", "", w.what, w.note ?? "", "", ""]),
    ...b.papers.map((p) => [v.name, "Runs out", p.until ?? "", "", "", "", "", "", p.what, "", some(p.atOdometer), ""]),
  ];
  const head = ["Vehicle", "Entry", "Date", `Odometer (${v.distance})`, `Fuel (${fuelWords(v.fuel).unit})`, `Cost (${v.currency})`, "Full tank", "One before left out", "What", "Note", `Due at (${v.distance})`, `Fuel use (${economyUnit(v)})`];
  return { csv: toCsv([head, ...rows]), rows: rows.length };
}

// ------------------------------------------------------------------ in: columns

const NAMES = {
  date: ["data", "date", "fuelupdate", "day"], odometer: ["odo", "odometer", "mileage", "odometerreading", "odometerkm", "odometermiles", "kmreading", "kmsreading", "km", "kms"], amount: ["volume", "litres", "liters", "gallons", "gal", "kwh", "energy", "quantity", "qty", "litre", "liter", "petrol", "diesel", "fuel", "amount"],
  cost: ["totalcost", "totalprice", "cost", "total", "price", "value", "totalamount", "amountpaid", "amount"], per: ["pricel", "pricegal", "priceliter", "pricelitre", "pricegallon", "priceperlitre", "priceperliter", "pricepergallon", "unitprice", "volumeprice"],
  full: ["full", "fulltank"], partial: ["partialfuelup", "partial"], missed: ["missed", "missedfuelup", "onebeforeleftout"],
  what: ["costtitle", "what", "title", "service", "typeofservice", "typeofexpense", "expense", "type", "description"], note: ["notes", "note", "observation", "observations"], category: ["costtypeid"], income: ["isincome"],
  entry: ["entry"], due: ["dueat"], use: ["fueluse"], vehicle: ["vehicle", "carname"],
} as const;
type Column = keyof typeof NAMES;
interface Table { cells: string[][]; lines: number[]; keys: string[]; units: string[]; at: Record<Column, number> }

/** "Odo (km)" is the name odo and the unit km. */
function headOf(row: readonly string[]): { keys: string[]; units: string[] } {
  const parts = row.slice(0, 80).map((c) => /^(.{0,60}?)\s*[([]([^()[\]]{0,30})[)\]]\s*$/.exec(c.trim()));
  return { keys: row.slice(0, 80).map((c, i) => columnKey(parts[i]?.[1] || c)), units: parts.map((p) => (p?.[2] ?? "").trim().toLowerCase()) };
}
function tableOf(head: readonly string[], cells: string[][], lines: number[]): Table {
  const { keys, units } = headOf(head);
  const at = Object.fromEntries((Object.keys(NAMES) as Column[]).map((c) => [c, NAMES[c].map((n) => keys.indexOf(n)).find((i) => i >= 0) ?? -1])) as Record<Column, number>;
  // "Litres, Amount" is what went in and what was paid. Alone, the amount is what went in.
  if (at.cost === at.amount) at.cost = -1;
  return { cells, lines, keys, units, at };
}

/** The tables in the file by the name above each, or the only one. */
function tablesOf(text: string): { name: string; table: Table }[] | { help: string } {
  const { rows, lines } = parseCsv(text), out: { name: string; table: Table }[] = [];
  if (!rows.length) return { help: "This file is empty." };
  if (rows.length > ROWS_MAX) return { help: `This file has ${rows.length} rows. Up to ${ROWS_MAX} can be imported at once, so split it, for example by year.` };
  const marks = rows.flatMap((r, i) => (/^#{1,3}\s*\p{L}/u.test((r[0] ?? "").trim()) && r.slice(1).every((c) => !c.trim()) ? [i] : []));
  if (!marks.length) {
    const head = rows.slice(0, 10).findIndex((r) => headOf(r).keys.filter((k) => ([...NAMES.date, ...NAMES.odometer] as string[]).includes(k)).length > 1);
    return head < 0 ? [] : [{ name: "", table: tableOf(rows[head] ?? [], rows.slice(head + 1), lines.slice(head + 1)) }];
  }
  marks.forEach((m, k) => {
    const to = marks[k + 1] ?? rows.length, head = rows[m + 1];
    if (head && m + 1 < to) out.push({ name: columnKey(rows[m]?.[0] ?? ""), table: tableOf(head, rows.slice(m + 2, to), lines.slice(m + 2, to)) });
  });
  return out;
}

/** A number without what is written around it: "€ 45,10", "Rs. 1,200", "12.345 km". */
const bare = (v: string): string => v.replace(/^[^\d-]*\p{L}\.?\s*/u, "").replace(/^\p{Sc}\s*/u, "").replace(/\s*[\p{L}\p{Sc}/][^\d]*$/u, "");
/** Which mark begins the decimals in this table, where its numbers say so ("35,2", "1.234,50", "12345.678", "1.234.567"), or undefined. */
function decimalMark(numbers: readonly string[]): Mark | undefined {
  const said = new Set(numbers.flatMap((n): Mark[] => {
    const [, head = "", mark, tail = ""] = /^([\d.,]*)([.,])(\d+)$/.exec(n.replace(/[\s'’]/g, "")) ?? [];
    if (!mark) return [];
    if (head.includes(mark)) return [mark === "." ? "," : "."];
    return /[.,]/.test(head) || tail.length !== 3 || head.length > 3 || Number(head) === 0 ? [mark as Mark] : [];
  }));
  return said.size === 1 ? [...said][0] : undefined;
}

const YES = /^(?:1|true|yes|y|x)$/i;
const distanceIn = (unit: string): Distance | undefined => (/^(?:km|kilomet(?:er|re)s?)$/.test(unit) ? "km" : /^(?:mi|miles?)$/.test(unit) ? "mi" : undefined);
const fuelIn = (word: string): Fuel | undefined => (/^(?:l|lit(?:er|re)s?)$/.test(word) ? "l" : /gal/.test(word) ? "gal" : /^kwh$/.test(word) ? "kwh" : /^kgs?$/.test(word) ? "kg" : undefined);

const economyIn = (unit: string): Economy | undefined => (unit === "mpg" ? "uk_mpg" : /\/100 (?:km|mi)$/.test(unit) ? "per_100" : unit.includes("/") ? "per_unit" : undefined);

// ------------------------------------------------------------------ in: the file

/** `usual`: whether 03/04 is the third of April where the file does not tell. `digits`: the decimals of the currency costs are in. */
export function readFile(text: unknown, today: string, usual: boolean, digits: number, dayFirst?: boolean): FileRead | { help: string } {
  if (typeof text !== "string") return { help: "text must be the content of the file." };
  if (text.length > FILE_MAX) return { help: "This file is too large to read at once. Split it, for example by year, and import the parts." };
  if (text.includes("\u0000")) return { help: "This file can’t be read. Export your fill-ups as CSV, then choose that file." };
  const tables = tablesOf(text);
  if ("help" in tables) return tables;
  const out: FileRead = { entries: [], left: [], dayFirst: dayFirst ?? usual, costless: 0 }, kinds = new Map<string, string>();
  let found = false, newestFirst = false;

  for (const { name, table: t } of tables) {
    // Fuelio: the vehicle's name, and what its kinds of cost are called.
    if (t.keys.includes("distunit") && t.keys.includes("name")) { out.name = cleanText(t.cells[0]?.[t.keys.indexOf("name")]).slice(0, TEXT_MAX); out.from = "Fuelio"; continue; }
    if (t.keys.includes("costtypeid") && t.keys.includes("name") && t.at.date < 0) { for (const r of t.cells) kinds.set((r[t.keys.indexOf("costtypeid")] ?? "").trim(), cleanText(r[t.keys.indexOf("name")])); continue; }
    const own = t.at.entry >= 0 && t.at.due >= 0;
    const fills = own || (t.at.odometer >= 0 && t.at.amount >= 0 && !/cost|expense|service|income/.test(name)), works = own || (!fills && (t.at.cost >= 0 && t.at.what >= 0));
    if (t.at.date < 0 || (!fills && !works)) continue;
    found = true;
    newestFirst ||= own;
    const cell = (r: readonly string[], c: Column): string => { const v = (r[t.at[c]] ?? "").trim(); return own ? unguard(v) : v; };
    if (own) out.economy = economyIn(t.units[t.at.use] ?? "");
    if (fills) {
      out.distance ??= distanceIn(t.units[t.at.odometer] ?? "") ?? (t.keys.includes("miles") || t.keys[t.at.odometer] === "odometermiles" ? "mi" : /^(?:odometer)?kms?(?:reading)?$/.test(t.keys[t.at.odometer] ?? "") ? "km" : undefined);
      out.fuel ??= fuelIn(t.units[t.at.amount] ?? "") ?? fuelIn(t.keys[t.at.amount] ?? "");
      const code = (t.units[t.at.cost] ?? "").toUpperCase();
      if (isCurrency(code)) out.currency = code;
      if (t.at.vehicle >= 0) out.name ??= cleanText(t.cells.map((r) => cell(r, "vehicle")).find(Boolean)).slice(0, TEXT_MAX) || undefined;
      if (t.keys.includes("fuelupdate")) out.from = "Fuelly";
      else if (name === "refuelling" || name === "refueling") out.from = "Drivvo";
    }
    // Fuelly's "price" is for one litre or gallon.
    const perOne = t.keys.includes("fuelupdate") || (t.at.per >= 0 && t.at.cost < 0);
    // This app writes its own costs down as they are kept; the others may work one out from a price.
    const places = own ? SCALE : out.currency ? currencyOf(out.currency).digits : digits, money = (n: number): number => Math.round(n * 10 ** places) / 10 ** places;
    const mark = decimalMark(t.cells.flatMap((r) => (["odometer", "amount", "cost", "per", "due"] as const).map((c) => bare(cell(r, c))))) ?? (own ? "." : undefined);
    /** Where no number of the file tells, "12.345" is 12345 km, 12.345 litres, and 12345 of a money without three decimals; "1.789" is a price. */
    const decimals: Partial<Record<Column, (mark: Mark, head: string) => boolean>> = { amount: () => true, cost: (m) => places === 3 && m === ".", per: (_m, head) => head.length === 1 };
    const days = readDays(t.cells.map((r) => cell(r, "date")), dayFirst, usual);
    out.dayFirst = days.dayFirst;
    if (days.unclear) out.dayExample ??= days.unclear;

    for (const [i, r] of t.cells.entries()) {
      if (!r.some((c) => c.trim())) continue;
      const line = t.lines[i] ?? 0, day = days.days[i] ?? null, raw = cell(r, "date"), entry = cell(r, "entry").toLowerCase();
      const drop = (reason: LeftReason, about = raw): void => { out.left.push({ line, reason, text: cleanText(about).slice(0, 60) }); };
      const number = (c: Column): number | undefined => { const all = cell(r, c), v = bare(all); return all && !/^[-–—]+$/.test(all) ? numberIn(v, (m, head) => (mark ? m === mark : decimals[c]?.(m, head) ?? false)) ?? Number.NaN : undefined; };
      const odometer = number("odometer"), given = number(perOne && t.at.per >= 0 ? "per" : "cost"), note = cell(r, "note").slice(0, NOTE_MAX);
      if (own && entry === "runs out") {
        const what = cleanText(cell(r, "what")).slice(0, TEXT_MAX), atOdometer = number("due");
        if (!what || (raw && !day) || (!day && atOdometer === undefined) || (atOdometer !== undefined && !(atOdometer < NUMBER_MAX))) { drop("empty", what); continue; }
        out.entries.push({ type: "paper", line, what, ...(day ? { until: day } : {}), ...(atOdometer === undefined ? {} : { atOdometer }) });
        continue;
      }
      if (!day) { drop("date"); continue; }
      if (day > today) { drop("future"); continue; }
      if (own ? entry === "fill-up" : fills) {
        const amount = number("amount");
        if (odometer === undefined || !(odometer < NUMBER_MAX)) { drop("odometer"); continue; }
        if (!amount || amount >= NUMBER_MAX) { drop("amount"); continue; }
        if (given !== undefined && !(given < MAX_WHOLE)) out.costless++;
        const cost = given === undefined || !(given < MAX_WHOLE) ? undefined : perOne ? given * amount : given;
        out.entries.push({
          type: "fill", line, day, odometer, amount, ...(cost === undefined ? {} : { cost: money(cost) }),
          full: t.at.full >= 0 ? YES.test(cell(r, "full")) : !(t.at.partial >= 0 && YES.test(cell(r, "partial"))), missed: YES.test(cell(r, "missed")),
        });
        continue;
      }
      if (YES.test(cell(r, "income"))) { drop("income", cell(r, "what")); continue; }
      const what = cleanText(cell(r, "what") || kinds.get(cell(r, "category"))).slice(0, TEXT_MAX);
      if (!what) { drop("empty"); continue; }
      // Fuelio writes 0 where nothing was typed; here it is a 0 that was.
      const cost = (given || (own && given === 0)) && given < MAX_WHOLE ? money(given) : undefined, shown = (odometer || (own && odometer === 0)) && odometer < NUMBER_MAX;
      if (given !== undefined && !(given < MAX_WHOLE)) out.costless++;
      out.entries.push({ type: "work", line, day, what, ...(shown ? { odometer } : {}), ...(cost === undefined ? {} : { cost }), ...(note ? { note } : {}) });
    }
  }
  if (!found) return { help: "No fill-ups were found in this file. Mini reads what Fuelio, Drivvo and Fuelly export, and any table with a date, an odometer and how much went in in each row." };
  // The first of a day was first. This app and many others write the newest on top.
  const days = out.entries.flatMap((e) => (e.type === "paper" ? [] : [e.day]));
  if (newestFirst || (days[0] ?? "") > (days[days.length - 1] ?? "")) out.entries.reverse();
  if (!out.entries.length && !out.left.length) return { help: "This file has column names and nothing under them." };
  return out;
}

export const unitWords = (d: Distance, f: Fuel): string => `${distanceWord(d)} and ${fuelWords(f).many.toLowerCase()}`;
