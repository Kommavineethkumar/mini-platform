// "Compare these pages": what one page says about its subject, from the page script's answer (core/compareScript.ts) and the page's
// own tables. Pure. Everything in the answer is page data: each value is checked for its kind, cut to a size and only ever shown as text.
//
// Nothing is worked out or converted here. A fact is what the page states, with its own unit; the few codes the schema.org vocabulary
// uses (a currency, `InStock`, a unit code) are written as words. When it is not clear which of several things on a page it is about,
// none of them is taken.
import { FACT_LIMITS } from "./compareScript";
import { cellText, isNumber, type PageTable } from "./pageTables";
import { priceText } from "./siteCards";

/** Where a page stated something: its data for search engines, its data for sharing, or a table or list a person can see. */
export type FactFrom = "data" | "share" | "table" | "list";
export interface Fact {
  /** One of the rows the Browser has a name for (core/compareRows.ts); absent = known by `label` alone. */
  id?: string;
  /** What the page calls it. */
  label: string;
  text: string;
  from: FactFrom;
  /** The table's or list's own name. */
  where?: string;
}
/** What kind of thing a page is about, so that pages of one kind can be offered together. */
export type PageKind = "product" | "stay" | "home" | "vehicle" | "place" | "event" | "course" | "job" | "work" | "recipe" | "article";
export interface PageFacts { url: string; name: string; kind: PageKind | null; facts: Fact[]; /** Some of the page's facts were left out for their number or size. */ cut: boolean }

export const MAX_FACTS = 150;
export const MAX_VALUE = FACT_LIMITS.text;
const MAX_LABEL = 80;

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v.slice(0, 200) : v === undefined || v === null ? [] : [v]);
const own = (x: Rec, key: string): unknown => (Object.hasOwn(x, key) ? x[key] : undefined);

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", deg: "°", times: "×" };
/** Sites often write "Fish &amp; chips" in their data. What comes out is still only text. */
const entities = (s: string): string => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,6}));/gi, (all, dec, hex, word) => {
  if (word) return ENTITY[String(word).toLowerCase()] ?? all;
  const n = dec ? Number(dec) : parseInt(hex, 16);
  return n > 31 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : all;
});
/** Page text on one line, cut with a mark. */
export function lineText(v: unknown, max: number = MAX_VALUE): string {
  if (typeof v !== "string") return "";
  const s = cellText(entities(v.slice(0, max * 4)), max * 4).replace(/\s*\n\s*/g, " ").trim();
  const all = Array.from(s);
  return all.length > max ? `${all.slice(0, max - 1).join("").trimEnd()}…` : s;
}

// ---------------------------------------------------------------- values of the schema.org vocabulary

const SCHEMA = /^(?:https?:\/\/)?(?:www\.)?schema\.org\/(?=\w+$)/i;
const lastWord = (s: string): string => s.replace(SCHEMA, "").trim();
/** "LimitedAvailability" as words: "Limited availability". */
const spaced = (s: string): string => { const w = s.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase(); return w.charAt(0).toUpperCase() + w.slice(1); };

/** The unit codes the vocabulary uses (UN/CEFACT), as people write them. Another code is kept as it is. */
const UNITS: Record<string, string> = {
  MTK: "m²", FTK: "sq ft", KGM: "kg", GRM: "g", LBR: "lb", ONZ: "oz", MMT: "mm", CMT: "cm", MTR: "m", KMT: "km", INH: "in", FOT: "ft", SMI: "miles", LTR: "litres", MLT: "ml",
  WTT: "W", KWT: "kW", KWH: "kWh", WHR: "Wh", AMH: "Ah", VLT: "V", HTZ: "Hz", MHZ: "MHz", GHZ: "GHz", CEL: "°C", MIN: "minutes", HUR: "hours", DAY: "days", MON: "months", ANN: "years", BHP: "bhp", E34: "GB", E35: "TB",
};
const PER: Record<string, string> = { HUR: "hour", DAY: "day", WEE: "week", MON: "month", ANN: "year" };

const plain = (v: unknown): string => (typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "boolean" ? (v ? "Yes" : "No") : lineText(v));

/** A value of the vocabulary as one line, or "" when it says nothing a person could read (a bare address, an object of another kind). */
function said(v: unknown, get: (x: unknown) => unknown, depth = 0): string {
  const x = get(v);
  if (Array.isArray(x)) return [...new Set(x.slice(0, 30).map((one) => said(one, get, depth + 1)).filter(Boolean))].join(", ");
  const o = rec(x);
  if (!o) {
    const s = plain(x);
    if (SCHEMA.test(s)) return spaced(lastWord(s));
    return /^(?:https?:)?\/\/\S+$/i.test(s) ? "" : s;
  }
  if (depth > 3) return "";
  const at = (key: string) => said(own(o, key), get, depth + 1);
  const code = plain(own(o, "unitCode")), unit = plain(own(o, "unitText")) || UNITS[code] || (/^https?:/i.test(code) ? "" : code);
  const amount = (n: string) => (unit && !n.toLowerCase().endsWith(unit.toLowerCase()) ? `${n} ${unit}` : n);
  if (own(o, "value") !== undefined) { const n = at("value"); return n ? amount(n) : ""; }
  const min = at("minValue"), max = at("maxValue");
  if (min || max) return min && max ? amount(`${min} to ${max}`) : amount(min ? `from ${min}` : `up to ${max}`);
  const street = [at("streetAddress"), at("addressLocality"), at("addressRegion"), at("postalCode"), at("addressCountry")].filter(Boolean);
  if (street.length) return [...new Set(street)].join(", ");
  return at("name") || at("address");
}

const AVAILABLE: Record<string, string> = {
  instock: "In stock", oos: "Out of stock", outofstock: "Out of stock", soldout: "Sold out", preorder: "Pre-order", presale: "Pre-sale", backorder: "Back order",
  limitedavailability: "Limited availability", instoreonly: "In store only", onlineonly: "Online only", discontinued: "Discontinued", madetoorder: "Made to order", reserved: "Reserved",
};
const available = (v: string): string => AVAILABLE[lastWord(v).toLowerCase().replace(/[\s_-]+/g, "")] ?? (SCHEMA.test(v) ? spaced(lastWord(v)) : v);
const isCode = (v: string) => /^[A-Za-z]{3}$/.test(v);

/** "£49.99", "1,299 CHF", or the page's own words. A bare number whose currency the page leaves out says so. */
export function money(amount: string, currency: string): string {
  const n = amount.trim(), code = isCode(currency) ? currency.toUpperCase() : "";
  if (!n) return "";
  if (!/^\d+(?:\.\d+)?$/.test(n)) return isNumber(n) && !/\p{Sc}/u.test(n) ? (code ? `${n} ${code}` : `${n} (currency not stated)`) : n;
  if (!code) return `${n} (currency not stated)`;
  // More than two decimals (a price per unit) stays whole.
  return /\.\d{3,}$/.test(n) ? `${n} ${code}` : priceText(n, code);
}

// ---------------------------------------------------------------- which thing the page is about

const KINDS: readonly [PageKind, RegExp][] = [
  ["vehicle", /^(?:Vehicle|Car|Motorcycle|MotorizedBicycle|BusOrCoach|Bicycle)$/],
  ["product", /^(?:Product|ProductGroup|IndividualProduct|ProductModel|SomeProducts|ProductCollection)$/],
  ["stay", /^(?:Hotel|LodgingBusiness|Motel|Hostel|Resort|BedAndBreakfast|VacationRental|HotelRoom|Suite|Campground)$/],
  ["home", /^(?:RealEstateListing|Apartment|ApartmentComplex|House|SingleFamilyResidence|Residence|GatedResidenceCommunity|Accommodation|Room)$/],
  ["event", /^(?:Event|\w+Event|Festival)$/],
  ["course", /^Course$/],
  ["job", /^JobPosting$/],
  ["work", /^(?:Book|Movie|TVSeries|Game|VideoGame|SoftwareApplication|MobileApplication|WebApplication|TouristTrip)$/],
  ["place", /^(?:Restaurant|FoodEstablishment|CafeOrCoffeeShop|BarOrPub|Bakery|TouristAttraction|Museum|LocalBusiness|Store)$/],
  ["recipe", /^Recipe$/],
  ["article", /^(?:\w*Article|BlogPosting)$/],
];
const typesOf = (x: Rec): string[] => list(own(x, "@type")).filter((t): t is string => typeof t === "string").map(lastWord);
function kindOf(x: Rec): PageKind | null {
  const types = typesOf(x);
  return KINDS.find(([, re]) => types.some((t) => re.test(t)))?.[0] ?? null;
}
const same = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const nameOf = (x: Rec): string => lineText(own(x, "name")) || lineText(own(x, "headline")) || lineText(own(x, "title"));
const href = (v: unknown, base: string): string => { try { return typeof v === "string" ? new URL(v, base).href.replace(/[?#].*$/, "") : ""; } catch { return ""; } };

function thingsOf(raw: Rec): { things: Rec[]; get: (v: unknown) => unknown } {
  const things: Rec[] = [], byId = new Map<string, Rec>();
  let seen = 0;
  const add = (v: unknown, depth: number): void => {
    if (depth > 5 || things.length >= 200 || seen++ > 2000) return;
    if (Array.isArray(v)) { for (const one of v.slice(0, 100)) add(one, depth + 1); return; }
    const x = rec(v);
    if (!x) return;
    things.push(x);
    const id = own(x, "@id");
    if (typeof id === "string" && Object.keys(x).length > 1 && !byId.has(id)) byId.set(id, x);
    add(own(x, "@graph"), depth + 1);
    add(own(x, "mainEntity"), depth + 1);
  };
  for (const src of list(raw.ld).slice(0, FACT_LIMITS.ldTags)) {
    if (typeof src !== "string" || src.length > FACT_LIMITS.ld) continue;
    // Some sites wrap it the way scripts were once wrapped, or break a line inside a text.
    const text = src.replace(/^\s*(?:<!--|(?:\/\/|\/\*)?\s*<!\[CDATA\[(?:\s*\*\/)?)/, "").replace(/(?:-->|(?:\/\/|\/\*)?\s*\]\]>(?:\s*\*\/)?)\s*;?\s*$/, "").trim().replace(/[\u0000-\u001f]+/g, " "); // biome-ignore lint/suspicious/noControlCharactersInRegex: a raw line break is what makes these unreadable as JSON.
    try { add(JSON.parse(text), 0); } catch { /* not JSON: the page says nothing here */ }
  }
  add(raw.micro, 0);
  /** One part of the page's data may point at another by its id. */
  const get = (v: unknown): unknown => { const x = rec(v), id = x && own(x, "@id"); return x && typeof id === "string" && Object.keys(x).length <= 2 ? byId.get(id) ?? v : v; };
  return { things, get };
}

/** The thing the page is about, or null when it names several and none of them is the page's own (a list of results, "you may also like"). */
function mainThing(things: Rec[], page: { url: string; names: string[] }): { x: Rec; kind: PageKind } | null {
  const known = things.flatMap((x) => { const kind = kindOf(x); return kind && nameOf(x) ? [{ x, kind }] : []; });
  const names = page.names.map(same).filter(Boolean), here = href(page.url, page.url);
  for (const [kind] of KINDS) {
    const of = known.filter((k) => k.kind === kind);
    if (!of.length) continue;
    // The same thing is often described twice (JSON-LD and microdata): that is one thing.
    if (new Set(of.map((k) => same(nameOf(k.x)))).size === 1) return of[0] ?? null;
    const score = (x: Rec) => {
      const n = same(nameOf(x)), at = names.indexOf(n);
      return (at >= 0 ? 4 : 0) + (href(own(x, "url"), page.url) === here ? 2 : 0) + (n.length > 5 && names.some((p) => p.startsWith(`${n} `)) ? 1 : 0);
    };
    const best = of.map((k) => ({ k, n: score(k.x) })).sort((a, b) => b.n - a.n);
    if (best[0] && best[0].n > 0 && best[0].n > (best.find((b) => same(nameOf(b.k.x)) !== same(nameOf((best[0] as (typeof best)[0]).k.x)))?.n ?? 0)) return best[0].k;
  }
  return null;
}

// ---------------------------------------------------------------- its facts

/** Plain properties: what the vocabulary calls it, the row it belongs to, and the label where the row has none of its own. */
const PROPS: readonly [prop: string, id: string | undefined, label: string][] = [
  ["brand", "brand", "Brand"], ["priceRange", undefined, "Price range"], ["itemCondition", "condition", "Condition"], ["model", "model", "Model"], ["mpn", "modelNumber", "Model number"], ["manufacturer", "manufacturer", "Manufacturer"],
  ["starRating", "stars", "Star rating"], ["address", "address", "Address"], ["location", "address", "Location"], ["checkinTime", "checkIn", "Check-in"], ["checkoutTime", "checkOut", "Check-out"],
  ["floorSize", "area", "Floor area"], ["numberOfBedrooms", "bedrooms", "Bedrooms"], ["numberOfBathroomsTotal", "bathrooms", "Bathrooms"], ["numberOfRooms", undefined, "Rooms"], ["occupancy", undefined, "Sleeps"],
  ["floorLevel", "floor", "Floor"], ["yearBuilt", "yearBuilt", "Year built"], ["petsAllowed", "pets", "Pets"], ["amenityFeature", "amenities", "Amenities"], ["servesCuisine", undefined, "Cuisine"],
  ["vehicleModelDate", undefined, "Model year"], ["mileageFromOdometer", undefined, "Mileage"], ["fuelType", undefined, "Fuel"], ["vehicleTransmission", undefined, "Gearbox"],
  ["startDate", undefined, "Starts"], ["endDate", undefined, "Ends"], ["hiringOrganization", undefined, "Employer"], ["jobLocation", "address", "Location"], ["employmentType", undefined, "Type of work"], ["provider", undefined, "Provider"],
  ["color", "colour", "Colour"], ["size", undefined, "Size"], ["material", "material", "Material"], ["weight", "weight", "Weight"], ["width", undefined, "Width"], ["height", undefined, "Height"], ["depth", undefined, "Depth"],
  ["operatingSystem", "os", "Operating system"], ["author", undefined, "Author"], ["datePublished", undefined, "Published"], ["numberOfPages", undefined, "Pages"], ["bookFormat", undefined, "Format"], ["recipeYield", undefined, "Serves"],
];
/** A crossed-out or recommended price stands beside the real one. */
const LIST_PRICE = /ListPrice|Strikethrough|SRP|RegularPrice/i;

function offers(x: Rec, get: (v: unknown) => unknown): { price: string; stock: string; condition: string } {
  const prices: { amount: string; currency: string; per: string }[] = [], stocks: string[] = [], conditions: string[] = [];
  let range = "", asked = 0;
  const one = (v: unknown, depth: number): void => {
    const o = rec(get(v));
    if (!o || depth > 3 || asked++ > 200) return;
    const at = (key: string) => plain(own(o, key));
    const currency = at("priceCurrency");
    if (at("availability")) stocks.push(available(at("availability")));
    if (own(o, "itemCondition") !== undefined) conditions.push(said(own(o, "itemCondition"), get));
    const low = at("lowPrice"), high = at("highPrice");
    if (low || high) { range ||= low && high && low !== high ? `${money(low, currency)} to ${money(high, currency)}` : low ? money(low, currency) + (high ? "" : " or more") : `up to ${money(high, currency)}`; return; }
    if (at("price")) { prices.push({ amount: at("price"), currency, per: "" }); return; }
    const specs = list(own(o, "priceSpecification")).map((s) => rec(get(s))).filter((s): s is Rec => !!s);
    const spec = specs.find((s) => plain(own(s, "price")) && !LIST_PRICE.test(plain(own(s, "priceType"))));
    if (spec) {
      const per = PER[plain(own(spec, "unitCode"))] ?? plain(own(spec, "unitText"));
      prices.push({ amount: plain(own(spec, "price")), currency: plain(own(spec, "priceCurrency")) || currency, per: per ? ` per ${per}` : "" });
      return;
    }
    for (const inner of list(own(o, "offers"))) one(inner, depth + 1);
  };
  for (const o of list(get(own(x, "offers")))) one(o, 0);
  // The versions of one product (sizes, colours) each hold their own offer.
  if (!prices.length && !range) for (const v of list(get(own(x, "hasVariant")))) { const o = rec(get(v)); if (o) for (const inner of list(get(own(o, "offers")))) one(inner, 1); }
  const kinds = new Set(prices.map((p) => `${p.currency}|${p.per}`)), sums = prices.map((p) => Number(p.amount));
  const texts = [...new Set(prices.map((p) => money(p.amount, p.currency) + p.per))];
  let price = range;
  if (!price && texts.length > 1 && kinds.size === 1 && sums.every((n) => Number.isFinite(n))) {
    const lowest = prices[sums.indexOf(Math.min(...sums))], highest = prices[sums.indexOf(Math.max(...sums))];
    if (lowest && highest) price = `${money(lowest.amount, lowest.currency)} to ${money(highest.amount, highest.currency)}${highest.per}`;
  }
  return { price: price || texts.slice(0, 3).join(", "), stock: [...new Set(stocks)].slice(0, 3).join(", "), condition: [...new Set(conditions.filter(Boolean))].join(", ") };
}

function factsOf(x: Rec, get: (v: unknown) => unknown): Fact[] {
  const out: Fact[] = [];
  const say = (id: string | undefined, label: string, text: string) => { if (text) out.push({ ...(id ? { id } : {}), label, text: lineText(text), from: "data" }); };
  const at = (key: string) => own(x, key);
  const offer = offers(x, get);
  say("price", "Price", offer.price);
  const pay = rec(get(at("baseSalary")));
  if (pay) { const v = said(own(pay, "value"), get) || said(pay, get), code = plain(own(pay, "currency")); say(undefined, "Salary", v && code && !v.includes(code) ? `${v} ${code}` : v); }
  const rating = rec(get(at("aggregateRating")));
  if (rating) {
    const n = plain(own(rating, "ratingValue")), best = plain(own(rating, "bestRating"));
    say("rating", "Rating", n && best && isNumber(n) ? `${n} out of ${best}` : n);
    const reviews = plain(own(rating, "reviewCount")), ratings = plain(own(rating, "ratingCount"));
    say("reviews", "Number of reviews", reviews || (ratings && `${ratings} ratings`));
  }
  say("availability", "Availability", offer.stock);
  for (const [prop, id, label] of PROPS) {
    let v = at(prop);
    if (v === undefined) continue;
    // Amenities are often listed with a yes or a no beside each.
    if (prop === "amenityFeature") v = list(v).filter((a) => { const o = rec(get(a)), val = o ? own(o, "value") : true; return val !== false && !/^(?:false|no)$/i.test(plain(val)); }).map((a) => { const o = rec(get(a)); return o ? own(o, "name") : a; });
    if (prop === "starRating") { const o = rec(get(v)); if (o) v = own(o, "ratingValue"); }
    let text = said(v, get);
    if (prop === "itemCondition") text = text.replace(/ condition$/i, "");
    if (/Date|^date/.test(prop)) text = text.replace(/^(\d{4}-\d{2}-\d{2})T/, "$1 ");
    say(id, label, text);
  }
  if (!out.some((f) => f.id === "condition")) say("condition", "Condition", offer.condition.replace(/ condition$/i, ""));
  for (const v of list(at("additionalProperty"))) {
    const p = rec(get(v)), label = p ? lineText(own(p, "name"), MAX_LABEL) : "";
    if (p && label) say(undefined, label, said(p, get));
  }
  return out;
}

// ---------------------------------------------------------------- what the page shows

/** "Feature | Value" over a table of facts names nothing of its own. */
const HEAD = /^(?:|specs?|specifications?|features?|attributes?|details?|descriptions?|names?|values?|property|properties|items?|category|info|information|technical data|data)$/;
const ABOUT = /\b(?:spec|specs|specifications?|details?|features?|technical|about|overview|information|key facts|at a glance|property|dimensions)\b/i;

/** Two columns, a name and what it is. A table whose columns have names of their own ("Size", "Price") is a list of things instead. */
export function factsFromTable(t: Pick<PageTable, "name" | "columns" | "header" | "rows">): Fact[] {
  if (t.columns.length !== 2) return [];
  if (t.header && !(HEAD.test(same(t.columns[0] ?? "")) || ABOUT.test(t.name))) return [];
  const rows = t.rows.map((r) => [lineText(r[0], MAX_LABEL + 1).replace(/\s*[:：]\s*$/, ""), lineText(r[1])] as const);
  // A row with one cell is a heading inside the table ("Dimensions").
  const pairs = rows.filter(([label, text]) => label && text);
  const good = pairs.filter(([label]) => label.length <= MAX_LABEL && !isNumber(label));
  if (good.length < 2 || good.length * 10 < pairs.length * 7) return [];
  const where = /^Table \d+(?: \(\d+\))?$/.test(t.name) ? "" : t.name.slice(0, 120);
  return good.map(([label, text]) => ({ label, text, from: "table" as const, ...(where ? { where } : {}) }));
}

/** The answers of the two page scripts as the page's facts, or null when there is no answer. What the page states first wins; the rest is kept after it. */
export function readFacts(raw: unknown, tables: readonly PageTable[] = []): PageFacts | null {
  const r = rec(raw);
  if (!r || typeof r.url !== "string") return null;
  const meta = rec(r.meta) ?? {}, tag = (name: string) => lineText(own(meta, name));
  const h1 = lineText(r.h1), title = lineText(r.title);
  const { things, get } = thingsOf(r);
  const main = mainThing(things, { url: r.url, names: [h1, tag("og:title"), title] });
  const facts: Fact[] = [];
  if (main) {
    facts.push(...factsOf(main.x, get));
    // A listing describes the flat in a part of its own; the second telling of the same thing (microdata beside JSON-LD) may add to the first.
    for (const key of ["about", "itemOffered", "mainEntity"]) { const inner = rec(get(own(main.x, key))); if (inner && kindOf(inner)) facts.push(...factsOf(inner, get)); }
    const again = things.filter((x) => x !== main.x && kindOf(x) === main.kind && same(nameOf(x)) === same(nameOf(main.x))).slice(0, 4);
    for (const x of again) facts.push(...factsOf(x, get));
  }
  const share = (id: string | undefined, label: string, text: string) => { if (label && text) facts.push({ ...(id ? { id } : {}), label, text, from: "share" }); };
  share("price", "Price", money(tag("product:price:amount") || tag("og:price:amount"), tag("product:price:currency") || tag("og:price:currency")));
  share("availability", "Availability", available(tag("product:availability") || tag("og:availability")));
  share("brand", "Brand", tag("product:brand") || tag("og:brand"));
  share("condition", "Condition", spaced(tag("product:condition")));
  for (const n of [1, 2, 3, 4]) if (!/^(?:written by|est\.? reading time|reading time|time to read)$/i.test(tag(`twitter:label${n}`))) share(undefined, lineText(own(meta, `twitter:label${n}`), MAX_LABEL), tag(`twitter:data${n}`));
  for (const t of tables) facts.push(...factsFromTable(t));
  for (const l of list(r.lists).slice(0, FACT_LIMITS.lists)) {
    const o = rec(l), where = o ? lineText(o.name, 120) : "";
    for (const p of o ? list(o.rows) : []) {
      if (!Array.isArray(p)) continue;
      const label = lineText(p[0], MAX_LABEL + 1).replace(/\s*[:：]\s*$/, ""), text = lineText(p[1]);
      if (label && label.length <= MAX_LABEL && text && !isNumber(label)) facts.push({ label, text, from: "list", ...(where ? { where } : {}) });
    }
  }
  const type = tag("og:type").toLowerCase();
  const kind = main?.kind ?? (type.startsWith("product") || tag("product:price:amount") || tag("og:price:amount") ? "product" : type === "article" ? "article" : null);
  return {
    url: r.url.slice(0, 8192), name: (main && nameOf(main.x)) || tag("og:title") || h1 || title, kind,
    facts: facts.slice(0, MAX_FACTS), cut: r.cut === true || facts.length > MAX_FACTS,
  };
}
