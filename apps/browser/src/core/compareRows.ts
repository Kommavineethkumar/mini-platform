// "Compare these pages": the facts of two to five pages lined up in one table, a row for each fact. Pure. Rows are matched by what the
// pages call them: case, punctuation and a small list of other names for the same thing. Values are the pages' own words and are never
// converted, so "1.7 L" beside "1700 ml" reads as two different values, which is what the pages say.
import type { Fact, FactFrom, PageFacts } from "./compareFacts";
import type { TablePick } from "./tableExport";

export const MIN_PAGES = 2;
export const MAX_PAGES = 5;
export const MAX_ROWS = 300;
export const NOT_STATED = "Not stated";

/** The rows that have a name of their own here, in the order they are shown, with the other names pages give them. */
const KNOWN: readonly [id: string, label: string, also: string][] = [
  ["price", "Price", "our price, price now, current price"],
  ["rent", "Rent", "monthly rent, rent per month, rent pcm"],
  ["rating", "Rating", "average rating, customer rating, guest rating, review score, average customer review"],
  ["reviews", "Number of reviews", "reviews, review count, customer reviews"],
  ["brand", "Brand", "brand name, make"],
  ["availability", "Availability", "stock, stock status, in stock"],
  ["condition", "Condition", ""],
  // From here on the order is that of the pages.
  ["name", "Name", "title"],
  ["model", "Model", "model name"],
  ["modelNumber", "Model number", "model no, part number, manufacturer part number, mpn"],
  ["manufacturer", "Manufacturer", "maker, made by"],
  ["colour", "Colour", "colour name"],
  ["material", "Material", "main material"],
  ["weight", "Weight", "net weight"],
  ["dimensions", "Dimensions", "measurements"],
  ["capacity", "Capacity", ""],
  ["power", "Power", "wattage"],
  ["warranty", "Warranty", "guarantee, warranty period, guarantee period, manufacturer warranty, manufacturer guarantee"],
  ["screen", "Screen size", "display size, screen diagonal"],
  ["memory", "Memory (RAM)", "ram, memory, system memory, installed ram, ram size, ram memory, ram capacity"],
  ["storage", "Storage", "storage capacity, storage size, hard drive, hard drive size, ssd, ssd capacity"],
  ["processor", "Processor", "cpu, processor name"],
  ["graphics", "Graphics", "graphics card, gpu"],
  ["os", "Operating system", "os"],
  ["battery", "Battery life", "battery runtime"],
  ["area", "Floor area", "living area, living space, floor size, floor space, internal area, square footage"],
  ["bedrooms", "Bedrooms", "beds"],
  ["bathrooms", "Bathrooms", "baths"],
  ["deposit", "Deposit", "security deposit"],
  ["furnished", "Furnished", "furnishing, furnish type, furnished status"],
  ["from", "Available from", "availability date, date available, available date, let available date, move in date"],
  ["energy", "Energy rating", "epc rating, epc, energy class, energy efficiency class, energy efficiency rating"],
  ["floor", "Floor", "floor level"],
  ["yearBuilt", "Year built", "built, construction year, year of construction"],
  ["pets", "Pets", "pets allowed, pet policy, pet friendly"],
  ["address", "Address", "location"],
  ["checkIn", "Check-in", "check in time, check in from, checkin"],
  ["checkOut", "Check-out", "check out time, check out until, checkout"],
  ["stars", "Star rating", "hotel class, stars"],
  ["amenities", "Amenities", "facilities"],
  ["delivery", "Delivery", "shipping, dispatch"],
];
/** Rows that come first and are never folded away, however few pages state them. */
const FIRST = KNOWN.findIndex(([id]) => id === "name");

const SPELLED: Record<string, string> = { color: "colour", fiber: "fibre", liter: "litre", center: "centre", aluminum: "aluminium", gray: "grey" };
/** A row's name for matching: small letters, no punctuation, one spelling, no plural. */
export function rowKey(label: string): string {
  const words = label.normalize("NFKC").toLowerCase().replace(/[®™©]/g, "").replace(/&/g, " and ").replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const bare = words.replace(/^(?:product|item|number of|no of) (?=\S)/, "");
  return bare.split(" ").map((w) => { const one = w.length > 3 && /[^sui]s$/.test(w) ? w.slice(0, -1) : w; return SPELLED[one] ?? one; }).join(" ");
}
const BY_NAME = new Map(KNOWN.flatMap(([id, label, also]) => [label, ...also.split(",")].filter((s) => s.trim()).map((s) => [rowKey(s), id] as const)));

const UNIT = /^(?:[kmcµ]?g|kgs?|lbs?|oz|[cmk]?m|mm|in|inch|inches|ft|miles?|[mc]?l|litres?|liters?|gal|m²|m2|sq ?m|sq ?ft|cm³|[km]?w|kwh|wh|m?ah|v|volts?|watts?|hz|[kmg]hz|[mgt]b|db|db\(a\)|°?[cf]|rpm|bar|psi|h|hrs?|hours?|min|mins|minutes?|days?|weeks?|months?|years?|%|px|pcm|per month|per night)$/i;
const AXES = /^(?:(?:h|w|d|l|height|width|depth|length)\s*[x×*/,]\s*)+(?:h|w|d|l|height|width|depth|length)$/i;
/** "Weight (kg)": the unit belongs to the value, or "2" beside "2 kg" would lose it. The words stay the page's own. */
function unitOf(label: string, text: string): { label: string; text: string } {
  const m = /^(.*\S)\s*[([]([^()[\]]+(?:\(A\))?)[)\]]$/.exec(label), base = m?.[1], inside = m?.[2]?.trim();
  if (!base || !inside) return { label, text };
  if (AXES.test(inside)) return { label: base, text: text.toLowerCase().includes(inside.toLowerCase()) ? text : `${text} (${inside})` };
  if (!UNIT.test(inside)) return { label, text };
  const bare = /^[-+]?[\d.,\s/x×-]+$/.test(text);
  return { label: base, text: bare ? `${text} ${inside}` : text };
}

export interface Cell {
  text: string;
  from: FactFrom;
  where?: string;
  /** What the page calls it, where that is not the row's own name. */
  called?: string;
  /** Other values the same page gives for it, in another place. */
  also: { text: string; from: FactFrom; where?: string }[];
}
export interface CompareRow {
  key: string;
  label: string;
  /** One for each page, in their order; null where the page does not say. */
  cells: (Cell | null)[];
  /** How many pages state it. */
  stated: number;
  /** At least two pages state it and they do not say the same. */
  differs: boolean;
  /** Every page states it, and says the same. */
  same: boolean;
  /** Only one page states it, and it is not one of the first rows. */
  lone: boolean;
}

/** Other ways to write one unit. Only the spelling: nothing is worked out, so "1.7 L" and "1700 ml" stay two values. */
const UNIT_WORDS: Record<string, string> = {
  litre: "l", litres: "l", liter: "l", liters: "l", millilitres: "ml", milliliters: "ml", kilogram: "kg", kilograms: "kg", kgs: "kg", kilos: "kg", gram: "g", grams: "g", pounds: "lb", lbs: "lb", ounces: "oz",
  millimetres: "mm", millimeters: "mm", centimetres: "cm", centimeters: "cm", metre: "m", metres: "m", meter: "m", meters: "m", inch: "in", inches: "in", feet: "ft", foot: "ft",
  watt: "w", watts: "w", volt: "v", volts: "v", hour: "h", hours: "h", hr: "h", hrs: "h", minute: "min", minutes: "min", mins: "min", year: "years", month: "months", day: "days",
};
/** One value for comparing: letters, spaces and the spelling of a unit apart, "1.7 litres" is "1.7L". */
export const sameValue = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/(\d)\s*(\p{L}+)/gu, (_, n: string, w: string) => n + (UNIT_WORDS[w] ?? w)).replace(/\s+/g, " ").replace(/[\s.;,]+$/, "").trim();

/** The pages' facts as rows. `null` is a page that was not read: its cells are empty and it takes no part in what differs. */
export function compareRows(pages: readonly (Pick<PageFacts, "facts"> | null)[]): CompareRow[] {
  const rows = new Map<string, { key: string; label: string; cells: (Cell | null)[] }>();
  pages.forEach((page, at) => {
    for (const f of page?.facts ?? []) {
      const { label, text } = unitOf(f.label, f.text);
      const name = rowKey(label);
      if (!name || !text) continue;
      const id = f.id ?? BY_NAME.get(name), key = id ? `id:${id}` : name;
      // The page's name heads its column.
      if (id === "name") continue;
      let row = rows.get(key);
      if (!row) { row = { key, label: (id && KNOWN.find(([k]) => k === id)?.[1]) || label, cells: pages.map(() => null) }; rows.set(key, row); }
      const had = row.cells[at], source = { from: f.from, ...(f.where ? { where: f.where } : {}) };
      if (!had) row.cells[at] = { text, ...source, ...(f.from !== "data" && rowKey(row.label) !== name ? { called: label } : {}), also: [] };
      else if (had.also.length < 3 && ![had.text, ...had.also.map((a) => a.text)].some((t) => sameValue(t) === sameValue(text))) had.also.push({ text, ...source });
    }
  });
  const order = new Map(KNOWN.slice(0, FIRST).map(([id], i) => [`id:${id}`, i]));
  const read = pages.filter(Boolean).length;
  return [...rows.values()].map((r, seen) => {
    const said = r.cells.filter((c): c is Cell => !!c), values = new Set(said.map((c) => sameValue(c.text))), first = order.get(r.key);
    return { seen, first: first ?? Number.POSITIVE_INFINITY, row: { ...r, stated: said.length, differs: values.size > 1, same: said.length === read && read > 1 && values.size === 1, lone: said.length === 1 && first === undefined } };
  }).sort((a, b) => (a.first === b.first ? b.row.stated - a.row.stated || a.seen - b.seen : a.first - b.first)).slice(0, MAX_ROWS).map((r) => r.row);
}

// ---------------------------------------------------------------- where a value came from, in words

const placeWords = (from: FactFrom, where?: string): string =>
  from === "data" ? "the data this page gives search engines" : from === "share" ? "what this page says about itself when it is shared"
    : from === "table" ? (where ? `the table “${where}”` : "a table on the page") : where ? `the list “${where}”` : "a list on the page";
/** The same in the few words that fit under a value. */
const placeShort = (from: FactFrom, where?: string): string =>
  from === "data" ? "Page data" : from === "share" ? "Sharing data" : from === "table" ? (where ? `Table “${where}”` : "Table on the page") : where ? `List “${where}”` : "List on the page";
export function sourceLine(c: Cell): string {
  const also = c.also.map((a) => `Also says ${a.text}, in ${placeWords(a.from, a.where)}.`);
  return [`From ${placeWords(c.from, c.where)}${c.called ? `, as “${c.called}”` : ""}.`, ...also].join(" ");
}
export function sourceShort(c: Cell): string {
  const also = c.also.map((a) => `Also says ${a.text} (${placeShort(a.from, a.where).replace(/^[A-Z]/, (l) => l.toLowerCase())})`);
  return [`${placeShort(c.from, c.where)}${c.called ? `, as “${c.called}”` : ""}`, ...also].join(". ");
}

// ---------------------------------------------------------------- copying

/** A page's column as it is copied. `read` is false for a page Mini could not read, whose cells say so rather than "Not stated". */
export interface Column { name: string; url: string; read: boolean }
export const NOT_READ = "Not read";
export const cellWords = (row: CompareRow, at: number, column: Pick<Column, "read">): string => row.cells[at]?.text ?? (column.read ? NOT_STATED : NOT_READ);

/** For a spreadsheet: tableExport.ts writes it, with its guard against a page's text running as a formula. */
export const toSheet = (columns: readonly Column[], rows: readonly CompareRow[]): TablePick => ({
  columns: ["Fact", ...columns.map((c) => c.name)], header: true,
  rows: [...rows.map((r) => [r.label, ...columns.map((c, i) => cellWords(r, i, c))]), ["Web address", ...columns.map((c) => c.url)]],
  numeric: [false, ...columns.map(() => false)],
});

/** For a message: each fact with what each page says, and the pages with their addresses at the end. */
export function toText(columns: readonly Column[], rows: readonly CompareRow[]): string {
  return [
    ...rows.map((r) => [r.label, ...columns.map((c, i) => `- ${c.name}: ${cellWords(r, i, c)}`)].join("\n")),
    ["Pages", ...columns.map((c) => `- ${c.name}: ${c.url}`)].join("\n"),
  ].join("\n\n");
}
