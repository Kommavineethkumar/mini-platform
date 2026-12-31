// A list of things as a CSV file, in and out. In: the insurance list and the full list that Belongings makes, and any table with a
// column of names, such as a home inventory spreadsheet or what Sortly and Encircle export. Which column is which is guessed from
// its name, and the person can change it. Out: the full list, with the names of the photo files that lie beside it in the ZIP. Pure;
// opening files and pictures is listOpen.ts.
//
// The column names of other tools are written from memory of their exports, not checked against them.
import { otherMoney } from "@mini/bring/columns";
import { columnKey, parseCsv, toCsv, unguard } from "@mini/bring/csv";
import { dayOrder, readDay } from "@mini/bring/day";
import { currencyOf, isCurrency } from "@mini/types/currencies";
import { isDay } from "./days";
import { fromDecimal, MAX_WHOLE, readPrice, toDecimal } from "./money";
import type { ThingRow } from "./rows";
import { fold, LINE_MAX, NAME_MAX, NOTES_MAX, PHOTOS_MAX, PLACE_MAX, returnDay, type Thing, THINGS_MAX, warrantyDay } from "./thing";

/** What a column can hold. The first ones are offered to the person; the rest only stand in Belongings' own list. */
export const FIELDS = [
  ["name", "Name"], ["place", "Place"], ["maker", "Maker"], ["model", "Model"], ["serial", "Serial number"], ["bought", "Bought on"], ["from", "Bought from"], ["price", "Price"], ["warrantyUntil", "Warranty until"], ["notes", "Notes"], ["quantity", "How many"],
] as const;
type Shown = (typeof FIELDS)[number][0];
export type Column = Shown | "currency" | "warrantyMonths" | "returnUntil" | "returnDays" | "lentTo" | "lentSince" | "lentBack" | "gone" | "photos";
export type Places = Partial<Record<Column, number>>;

/** Compared by `columnKey`, the best first. */
const NAMES: Record<Column, readonly string[]> = {
  name: ["name", "itemname", "item", "entryname", "productname", "product", "assetname", "asset", "article", "object", "thing", "title", "what", "description", "itemdescription"],
  place: ["place", "location", "room", "roomname", "area", "primaryfolder", "folder", "storedin", "where"],
  maker: ["maker", "brand", "manufacturer", "make", "brandmanufacturer", "makebrand", "brandname"],
  model: ["model", "modelnumber", "modelno", "modelname", "modelnr"],
  serial: ["serialnumber", "serial", "serialno", "serialnr", "sn", "imei"],
  bought: ["boughton", "purchasedate", "datepurchased", "dateofpurchase", "purchasedon", "datebought", "bought", "purchased", "dateacquired", "acquired", "acquisitiondate"],
  from: ["boughtfrom", "purchasedfrom", "store", "shop", "retailer", "vendor", "seller", "supplier", "merchant", "placeofpurchase", "wherepurchased", "wherebought"],
  price: ["price", "purchaseprice", "pricepaid", "cost", "purchasecost", "originalcost", "originalprice", "unitprice", "unitcost", "amount", "value", "estimatedvalue", "currentvalue", "replacementcost", "replacementvalue"],
  currency: ["currency"],
  warrantyUntil: ["warrantyuntil", "warrantyexpires", "warrantyexpiration", "warrantyexpirationdate", "warrantyexpiry", "warrantyexpirydate", "warrantyend", "warrantyenddate", "warrantyends", "warranty"],
  warrantyMonths: ["warrantymonths", "warrantyinmonths"], returnUntil: ["returnuntil"], returnDays: ["returndays"],
  notes: ["notes", "note", "comments", "comment", "remarks", "details", "description", "itemdescription"],
  quantity: ["quantity", "qty", "howmany", "count"],
  lentTo: ["lentto"], lentSince: ["lentsince"], lentBack: ["backby"], gone: ["soldorgoneon"], photos: ["photos"],
};
const COLUMNS = Object.keys(NAMES) as Column[];
/** The columns that only Belongings writes. In another file these names could mean anything. */
const OWN_ONLY = new Set<Column>(["returnUntil", "returnDays", "lentTo", "lentSince", "lentBack", "gone", "photos"]);

const OUT = ["Name", "Place", "Maker", "Model", "Serial number", "Bought on", "Bought from", "Price", "Currency", "Warranty until", "Warranty months", "Return until", "Return days", "Notes", "Lent to", "Lent since", "Back by", "Sold or gone on", "Photos"] as const;
/** What the insurance list has: both files are Belongings' own. */
const INSURANCE = OUT.slice(0, 10);

export const LIST_BYTES = 5 * 1024 * 1024;
const COLUMNS_MAX = 100;
const HEADER_WITHIN = 15;

export interface ListTable {
  own: boolean;
  columns: { at: number; name: string }[];
  rows: { line: number; cells: string[] }[];
  guess: Places;
  unclosedAt?: number;
}

/** The best column for each field. A name also counts when the header starts with it ("Price (USD)"). */
function guessColumns(keys: readonly string[], own: boolean): Places {
  const out: Places = {}, taken = new Set<number>();
  const fits = (test: (key: string, name: string) => boolean): void => {
    for (const c of COLUMNS) {
      if (out[c] !== undefined || (!own && OWN_ONLY.has(c))) continue;
      const at = NAMES[c].map((n) => keys.findIndex((k, i) => !taken.has(i) && test(k, n))).find((i) => i >= 0);
      if (at !== undefined) { out[c] = at; taken.add(at); }
    }
  };
  fits((k, n) => k === n);
  if (!own) fits((k, n) => n.length > 3 && k.startsWith(n));
  return out;
}

export function openList(text: string): ListTable | { help: string } {
  const { rows, lines, unclosedAt } = parseCsv(text);
  if (!rows.length) return { help: "This file is empty." };
  // Some exports begin with a title and a date. The names of the columns are the first row that holds one for the things.
  const keysOf = (row: readonly string[]): string[] => row.slice(0, COLUMNS_MAX).map(columnKey);
  const found = rows.slice(0, HEADER_WITHIN).findIndex((r) => r.length > 1 && keysOf(r).some((k) => NAMES.name.includes(k)));
  const at = Math.max(0, found), header = rows[at] ?? [], keys = keysOf(header), own = INSURANCE.every((c, i) => keys[i] === columnKey(c));
  const data = rows.slice(at + 1);
  if (data.length > THINGS_MAX * 5) return { help: `This file has ${data.length} rows. Belongings holds up to ${THINGS_MAX} things, so split the file first.` };
  if (header.length < 2 && !keys.some((k) => NAMES.name.includes(k))) return { help: "This is not a table. Choose a CSV file with one thing in each row and a row of column names on top. In a spreadsheet, save the list as CSV." };
  return {
    own, columns: header.slice(0, COLUMNS_MAX).map((c, i) => ({ at: i, name: oneLine(c, 40) || `Column ${i + 1}` })), guess: guessColumns(keys, own),
    rows: data.map((cells, i) => ({ line: lines[i + at + 1] ?? 0, cells: cells.slice(0, COLUMNS_MAX) })), ...(unclosedAt === undefined ? {} : { unclosedAt }),
  };
}

// ------------------------------------------------------------------ the rows

/** What the worker is given of a thing: the same fields a person fills in, and what only a list of our own holds. */
export interface GivenThing {
  name: string; place?: string; maker?: string; model?: string; serial?: string; notes?: string; bought?: string; from?: string; price?: number;
  returnDays?: number; returnUntil?: string; warrantyMonths?: number; warrantyUntil?: string; lent?: { to: string; since: string; back?: string }; gone?: string;
}
export interface FileThing { line: number; given: GivenThing; /** The files of its photos, as the list names them. */ photos: string[] }
export interface ListRead {
  things: FileThing[]; left: { line: number; text: string; why: string }[];
  /** How many days and prices were left empty, because they could not be read or did not fit. */
  noDay: number; noPrice: number;
  /** A day that reads two ways, and how it was read. */
  unclear: { text: string; day: string } | null; dayFirst: boolean;
  /** Columns with something in them that Belongings has no place for. */
  behind: string[];
}

/** At most `max` long, and never cut through the middle of a character. */
const oneLine = (s: string, max: number): string => s.slice(0, 20 * max).replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max).replace(/[\ud800-\udbff]$/, "").trim();
const MONTHS_MAX = 600;
/** "2 years", "18 months", "1 yr" as months. A number alone says so only under a name that does: "Warranty (years)". */
function monthsIn(said: string, header: string): number | undefined {
  const m = /^(\d{1,3}(?:[.,]5)?)\s*(?:-\s*)?(y|yrs?|years?|m|mos?|months?)?\.?$/i.exec(said.trim()), unit = m?.[2] ?? /years?|months?/i.exec(header)?.[0];
  const months = m && unit ? Number(m[1]?.replace(",", ".")) * (/^y/i.test(unit) ? 12 : 1) : 0;
  return Number.isInteger(months) && months >= 1 && months <= MONTHS_MAX ? months : undefined;
}
const whole = (s: string, max: number): number | undefined => { const n = Number(s.trim()); return Number.isInteger(n) && n >= 1 && n <= max ? n : undefined; };

/** The things in a table. `today` and `currency` are the person's: a day to come and a price in other money are left empty. */
export function readList(t: ListTable, at: Places, today: string, currency: string, dayFirstSaid?: boolean): ListRead {
  const out: ListRead = { things: [], left: [], noDay: 0, noPrice: 0, unclear: null, dayFirst: false, behind: [] };
  const raw = (cells: readonly string[], c: Column): string => { const i = at[c]; const v = i === undefined ? "" : (cells[i] ?? ""); return (t.own ? unguard(v) : v).trim(); };
  const days = t.rows.flatMap((r) => (["bought", "warrantyUntil"] as const).map((c) => raw(r.cells, c)).filter(Boolean)), order = dayOrder(days);
  out.dayFirst = order.dayFirst ?? dayFirstSaid ?? currency !== "USD";
  if (order.unclear) { const day = readDay(order.unclear, out.dayFirst); if (day) out.unclear = { text: order.unclear, day }; }
  // "Price (USD)" says it for every row that has no currency of its own.
  const otherHead = otherMoney(t.columns.find((c) => c.at === at.price)?.name ?? "", currency, currencyOf(currency).symbol, isCurrency);

  const headOf = (c: Column): string => t.columns.find((x) => x.at === at[c])?.name ?? "", warrantyHead = headOf("warrantyUntil");
  // Four chairs at 50 each are 200 of what the things cost.
  const each = !t.own && /^unit(?:price|cost)/.test(columnKey(headOf("price")));

  for (const { line, cells } of t.rows) {
    const cell = (c: Column): string => raw(cells, c), fullName = oneLine(cell("name"), 1000);
    if (!fullName) { if (cells.some((c) => c.trim())) out.left.push({ line, text: oneLine(cells.filter((c) => c.trim()).join(", "), 100), why: "It has no name" }); continue; }
    const given: GivenThing = { name: oneLine(fullName, NAME_MAX) };
    const set = (c: "place" | "maker" | "model" | "serial" | "from", max: number): void => { const v = oneLine(cell(c), max); if (v) given[c] = v; };
    set("place", PLACE_MAX); set("maker", LINE_MAX); set("model", LINE_MAX); set("serial", LINE_MAX); set("from", LINE_MAX);
    const day = (c: Column): string | undefined => { const v = cell(c); if (!v) return undefined; const d = readDay(v, out.dayFirst); if (isDay(d)) return d; out.noDay++; return undefined; };

    const bought = day("bought");
    if (bought && bought <= today) given.bought = bought; else if (bought) out.noDay++;
    const fits = (d: string | undefined): d is string => { if (d === undefined) return false; if (!given.bought || d >= given.bought) return true; out.noDay++; return false; };
    const months = whole(cell("warrantyMonths"), MONTHS_MAX) ?? (t.own ? undefined : monthsIn(cell("warrantyUntil"), warrantyHead)), returnDays = whole(cell("returnDays"), 1000);
    if (months && given.bought) given.warrantyMonths = months; else { const d = day("warrantyUntil"); if (fits(d)) given.warrantyUntil = d; }
    if (returnDays && given.bought) given.returnDays = returnDays; else { const d = day("returnUntil"); if (fits(d)) given.returnUntil = d; }

    const many = whole(cell("quantity"), 1_000_000);
    const price = cell("price"), code = cell("currency").toUpperCase();
    if (price && !/^[^\d]*0*(?:[.,]0*)?$/.test(price)) {
      // Our own list always has a point for the decimals; in other files the amount itself says how it is written.
      const read = (code ? code !== currency : otherHead) ? null : t.own ? fromDecimal(Number(price), currency) : readPrice(price, currency), minor = read === null || typeof read === "number" ? read : "minor" in read ? read.minor : null;
      const all = minor && each && many ? minor * many : minor;
      if (all && toDecimal(all) < MAX_WHOLE) given.price = toDecimal(all); else out.noPrice++;
    }

    const notes = [fullName.length > NAME_MAX ? fullName : "", cell("notes").replace(/\r\n?/g, "\n"), many && many > 1 ? `How many: ${many}` : ""].filter(Boolean).join("\n").slice(0, NOTES_MAX).trim();
    if (notes) given.notes = notes;
    const lentTo = oneLine(cell("lentTo"), LINE_MAX), since = day("lentSince"), back = day("lentBack"), gone = day("gone");
    if (lentTo && since && since <= today) given.lent = { to: lentTo, since, ...(back && back >= since ? { back } : {}) };
    if (gone && gone <= today) given.gone = gone;
    out.things.push({ line, given, photos: cell("photos").split(";").map((p) => p.trim()).filter(Boolean).slice(0, PHOTOS_MAX) });
  }
  const used = new Set(Object.values(at));
  out.behind = t.columns.filter((c) => !used.has(c.at) && t.rows.some((r) => r.cells[c.at]?.trim())).map((c) => c.name);
  return out;
}

// ------------------------------------------------------------------ before it is added

/** Two entries with the same mark are the same thing, wherever it is now and whatever is written beside it. */
export const sameThing = (t: Pick<ThingRow, "name" | "maker" | "model" | "serial">): string => JSON.stringify([t.name, t.maker, t.model, t.serial].map((s) => fold((s ?? "").trim())));

/** Which of `given` are new. Two chairs in the file need two in the list, so with one there the other is added. */
export function freshThings<T>(given: readonly T[], of: (t: T) => Pick<ThingRow, "name" | "maker" | "model" | "serial">, there: readonly Pick<ThingRow, "name" | "maker" | "model" | "serial">[]): boolean[] {
  const left = new Map<string, number>();
  for (const t of there) { const k = sameThing(t); left.set(k, (left.get(k) ?? 0) + 1); }
  return given.map((g) => { const k = sameThing(of(g)), n = left.get(k) ?? 0; if (n > 0) left.set(k, n - 1); return n === 0; });
}

// ------------------------------------------------------------------ out

/** The full list as a CSV file. `photos`: the names of the files of a thing's photos beside it. */
export function listCsv(things: readonly Thing[], currency: string, photos: (t: Thing) => readonly string[]): string {
  return toCsv([[...OUT], ...things.map((t) => [
    t.name, t.place ?? "", t.maker ?? "", t.model ?? "", t.serial ?? "", t.bought ?? "", t.from ?? "", t.price ? toDecimal(t.price) : "", t.price ? currency : "",
    warrantyDay(t) ?? "", t.warranty && "months" in t.warranty ? t.warranty.months : "", returnDay(t) ?? "", t.returns && "days" in t.returns ? t.returns.days : "",
    t.notes ?? "", t.loan?.to ?? "", t.loan?.since ?? "", t.loan?.back ?? "", t.gone ?? "", photos(t).join("; "),
  ])]);
}
