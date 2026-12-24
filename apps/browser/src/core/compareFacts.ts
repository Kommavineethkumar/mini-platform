// "Compare pages" (Labs, `labsComparePages`), from what a page answered (core/compareScript.ts) to the facts it states. Pure.
//
// The answer comes from a page that may lie, be broken or be huge, so it is checked and cut here first. What the page shows people
// wins over what it says for search engines; when the two are numbers and differ, the fact says so. A fact is never made up: a page
// with several things on it and no sign of which one it is about gives only its visible rows.
import { validSelector } from "../elementView";
import { dayText, measure, moneyText, plain, readMoney, readNumber, spanText, type Measured, type PageWords } from "./compareValues";
import { LOOK } from "./compareScript";
import { line } from "./siteCards";
import { hostOf } from "./url";

export const MAX_FACTS = 80;
export const MAX_FACT_TEXT = 160;
export const MAX_FACT_LABEL = 60;

/** One thing a page states: a name, a value, and the element on the page that says it. */
export interface Fact extends Measured {
  key: string; label: string; text: string;
  /** Where on the page, for as long as this document is open. Never stored. */
  at?: string;
  /** The words at that place, when Mini wrote them another way ("4.6" for "4.6 out of 5"). */
  words?: string;
  /** Only the page's data for search engines says it: people don't see it on the page. */
  data?: true;
  /** What to know about it, in a sentence. */
  note?: string;
}
export type Kind = "product" | "stay" | "home" | "job" | "recipe" | "event" | "book" | "app" | "course" | "film" | "food";
export interface PageFacts { name: string; site: string; kind?: Kind; facts: Fact[]; /** The page asks for a sign-in. */ signIn: boolean; at?: string }

/** The same fact under the names pages give it. The first is the one shown; order is the order of the rows. */
const NAMES: readonly (readonly [key: string, ...names: string[]])[] = [
  ["price", "Price", "our price", "current price", "sale price", "preis", "prix", "precio", "prezzo", "prijs"],
  ["rent", "Rent", "monthly rent", "rent per month", "miete"],
  ["salary", "Salary", "pay", "salary range", "base salary", "compensation"],
  ["pricerange", "Price range"],
  ["availability", "Availability", "stock", "stock status"],
  ["rating", "Rating", "customer rating", "guest rating", "review score", "average rating"],
  ["reviews", "Reviews", "number of reviews", "ratings"],
  ["stars", "Stars", "star rating", "hotel class"],
  ["brand", "Brand", "manufacturer", "make", "marke"],
  ["company", "Company", "employer", "hiring organisation", "hiring organization"],
  ["model", "Model", "model name"],
  ["processor", "Processor", "cpu", "chip", "prozessor"],
  ["memory", "Memory", "ram", "installed ram", "system memory", "ram size", "ram memory", "memory size", "arbeitsspeicher"],
  ["storage", "Storage", "ssd", "storage capacity", "internal storage", "ssd capacity", "hard drive", "storage size"],
  ["graphics", "Graphics", "gpu", "graphics card", "grafikkarte"],
  ["screensize", "Screen size", "screen", "display size", "display diagonal", "screen diagonal", "bildschirmdiagonale"],
  ["resolution", "Resolution", "screen resolution", "display resolution"],
  ["battery", "Battery life", "battery", "battery runtime"],
  ["weight", "Weight", "item weight", "product weight", "net weight", "gewicht"],
  ["dimensions", "Dimensions", "product dimensions", "item dimensions", "size w h d", "abmessungen"],
  ["colour", "Colour", "color", "farbe", "couleur"],
  ["material", "Material", "materials"],
  ["os", "Operating system", "betriebssystem"],
  ["wireless", "Wi-Fi", "wifi", "wlan", "wireless", "wlan wi fi", "wireless lan", "free wifi", "free wi fi", "wireless internet"],
  ["condition", "Condition", "item condition", "zustand"],
  ["warranty", "Warranty", "guarantee", "manufacturer warranty", "garantie"],
  ["delivery", "Delivery", "shipping", "delivery cost", "shipping cost"],
  ["returns", "Returns", "return policy", "return period"],
  ["address", "Address"], ["location", "Location", "job location", "place of work", "workplace"],
  ["bedrooms", "Bedrooms", "number of bedrooms"], ["bathrooms", "Bathrooms", "baths", "number of bathrooms"], ["rooms", "Rooms", "number of rooms", "zimmer"],
  ["area", "Floor area", "floor size", "living area", "floor space", "living space", "wohnflache"],
  ["built", "Year built", "built", "built in", "baujahr"], ["energy", "Energy class", "energy rating", "energy efficiency class"],
  ["deposit", "Deposit", "security deposit", "kaution"], ["availablefrom", "Available from", "move in date"],
  ["checkin", "Check-in", "check in time", "check in from"], ["checkout", "Check-out", "check out time", "check out until"],
  ["breakfast", "Breakfast", "breakfast included"], ["parking", "Parking", "free parking", "car park"], ["pets", "Pets", "pets allowed", "pet friendly"], ["pool", "Pool", "swimming pool"],
  ["cancellation", "Cancellation", "free cancellation", "cancellation policy"],
  ["contract", "Employment type", "job type", "contract type", "contract"], ["remote", "Remote", "remote work", "work from home"],
  ["holidays", "Holidays", "annual leave", "vacation days"], ["posted", "Posted", "date posted", "posted on"], ["until", "Apply by", "closing date", "application deadline"],
  ["date", "Date", "start date", "starts"], ["ends", "Ends", "end date"], ["venue", "Venue"], ["organiser", "Organiser", "organizer"],
  ["time", "Total time", "ready in"], ["prep", "Prep time", "preparation time"], ["cook", "Cook time", "cooking time"], ["serves", "Serves", "servings", "yield", "portions"], ["calories", "Calories"], ["ingredients", "Ingredients"], ["cuisine", "Cuisine"],
  ["author", "Author", "by", "written by"], ["pages", "Pages", "number of pages", "page count", "print length"], ["format", "Format", "book format", "binding"], ["published", "Published", "publication date"], ["publisher", "Publisher"], ["language", "Language"],
  ["version", "Version", "software version"], ["filesize", "Download size", "file size"], ["category", "Category"],
];
const BY_NAME = new Map<string, string>(), LABELS = new Map<string, string>(), RANK = new Map<string, number>();
NAMES.forEach(([key, ...names], i) => { LABELS.set(key, names[0] ?? key); RANK.set(key, i); for (const n of names) BY_NAME.set(plain(n), key); });
/** Rows people look at first come first; the page's own order holds for the rest. */
export const rankOf = (key: string): number => RANK.get(key) ?? NAMES.length;
/** Plain counts that make sense to rank with no unit. A year or a model number does not. */
export const COUNTS: ReadonlySet<string> = new Set(["reviews", "bedrooms", "bathrooms", "rooms", "pages", "ingredients", "stars", "holidays"]);

/** Names that mean nothing without the heading they stand under ("Type" under "Storage"). */
const VAGUE = new Set(["size", "type", "capacity", "resolution", "speed", "technology", "version", "brand", "number", "count", "max", "maximum", "model", "features", "other", "general"]);

/** What a label is about: the same for "RAM", "Memory (GB)" and "Installed RAM:". Empty when it holds no word. */
export function labelKey(label: string, group?: string): string {
  const words = plain(label.replace(/\([^)]*\)|\[[^\]]*\]/g, " ")) || plain(label);
  if (!words) return "";
  const under = group ? plain(group) : "";
  if (under && VAGUE.has(words)) return BY_NAME.get(`${under} ${words}`) ?? `${under} ${words}`.slice(0, 80);
  return (BY_NAME.get(words) ?? words).slice(0, 80);
}

// ---------------------------------------------------------------- the page's answer, checked

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : v === undefined || v === null ? [] : [v]);
const str = (v: unknown, max: number = MAX_FACT_TEXT): string => (typeof v === "string" || typeof v === "number" ? line(String(v), max) : "");
const place = (v: unknown): string | undefined => (validSelector(v) && v.length <= LOOK.path ? v : undefined);

/** What a schema.org object is called, or its words when it is only words. */
const nameOf = (v: unknown): string => { const x = Array.isArray(v) ? v[0] : v; return isObj(x) ? str(x.name) || str(x["@value"]) : str(x); };
const names = (v: unknown, max = 4): string => [...new Set(list(v, max).map(nameOf).filter(Boolean))].join(", ");
/** The last word of a schema.org address: "https://schema.org/InStock" is "InStock". */
const term = (v: unknown): string => str(isObj(v) ? v["@id"] ?? v.name : v, 200).replace(/^.*[/#]/, "");
const typeOf = (x: Obj): string => list(x["@type"], 5).map(term).join(" ");

const KINDS: readonly [Kind, RegExp][] = [
  ["product", /\bProduct(?:Group|Model)?\b|IndividualProduct|SomeProducts|\bVehicle\b|\bCar\b|Motorcycle/], ["stay", /Hotel\b|Motel|Resort|Hostel|BedAndBreakfast|LodgingBusiness|VacationRental/], ["home", /RealEstateListing|Apartment|\bHouse\b|SingleFamilyResidence|Residence|Accommodation|\bRoom\b/],
  ["job", /JobPosting/], ["recipe", /Recipe/], ["event", /Event\b|Festival/], ["book", /Book\b|Audiobook/], ["app", /SoftwareApplication|MobileApplication|WebApplication|VideoGame/], ["course", /\bCourse\b/], ["film", /\bMovie\b|TVSeries/], ["food", /Restaurant|FoodEstablishment|CafeOrCoffeeShop/],
];
const kindOf = (x: Obj): Kind | undefined => { const t = typeOf(x); return KINDS.find(([, re]) => re.test(t))?.[0]; };

/** The thing the page is about: the only one, or the one the page's own title names. Null when it could be any of several. */
function mainThing(things: readonly Obj[], heading: string): Obj | null {
  const known = things.filter(kindOf);
  if (known.length <= 1) return known[0] ?? null;
  const said = ` ${plain(heading)} `, named = known.filter((x) => { const n = plain(nameOf(x)); return n.length > 2 && said.includes(` ${n} `); });
  // Written twice, as many shops do (JSON-LD and microdata): one thing, said once more.
  const same = new Set(named.map((x) => plain(nameOf(x))));
  return same.size === 1 ? named[0] ?? null : null;
}

const STOCK: Record<string, string> = { InStock: "In stock", OutOfStock: "Out of stock", SoldOut: "Sold out", PreOrder: "Pre-order", PreSale: "Pre-order", BackOrder: "On back order", LimitedAvailability: "Limited stock", InStoreOnly: "In store only", OnlineOnly: "Online only", Discontinued: "Discontinued", MadeToOrder: "Made to order" };
const USED: Record<string, string> = { NewCondition: "New", UsedCondition: "Used", RefurbishedCondition: "Refurbished", DamagedCondition: "Damaged" };
const WORK: Record<string, string> = { FULL_TIME: "Full time", PART_TIME: "Part time", CONTRACTOR: "Contract", TEMPORARY: "Temporary", INTERN: "Internship", VOLUNTEER: "Volunteer", PER_DIEM: "By the day" };
const CODES: Record<string, string> = { KGM: "kg", GRM: "g", LBR: "lb", ONZ: "oz", CMT: "cm", MMT: "mm", MTR: "m", INH: "in", FOT: "ft", MTK: "m²", FTK: "sq ft", KMT: "km", LTR: "L", E34: "GB", E35: "TB", DAY: "days", HUR: "hours", MON: "months", ANN: "years" };
const EACH: Record<string, string> = { YEAR: "year", MONTH: "month", WEEK: "week", DAY: "day", HOUR: "hour" };

/** An amount with its unit ("1.24 kg"), from a QuantitativeValue, a list of them or plain words. */
function amount(v: unknown): string {
  const x = Array.isArray(v) ? v[0] : v;
  if (!isObj(x)) return str(x);
  const u = str(x.unitText, 20) || CODES[str(x.unitCode, 6)] || "", one = str(x.value, 40), lo = str(x.minValue, 20), hi = str(x.maxValue, 20);
  const n = one || (lo && hi ? (lo === hi ? lo : `${lo}–${hi}`) : lo || hi);
  return n ? `${n}${u ? ` ${u}` : ""}` : str(x.name);
}
function addressText(v: unknown): string {
  const x = Array.isArray(v) ? v[0] : v;
  if (!isObj(x)) return str(x);
  const a = isObj(x.address) ? x.address : typeof x.address === "string" ? null : x;
  if (!a) return str(x.address);
  return line([str(a.streetAddress, 80), [str(a.postalCode, 12), str(a.addressLocality, 40)].filter(Boolean).join(" "), str(a.addressRegion, 40), nameOf(a.addressCountry)].filter(Boolean).join(", "), MAX_FACT_TEXT) || nameOf(x);
}
const yesNo = (v: unknown): string => { const t = str(v).toLowerCase(); return v === true || t === "true" || t === "yes" ? "Yes" : v === false || t === "false" || t === "no" ? "No" : str(v); };

interface Offered { text: string; n?: number; cur: string }
/** The price in a thing's offers. Several offers at different prices are a range, never one of them. */
function offerOf(x: Obj): { price?: Offered; cur: string; stock: string; condition: string; delivery: string; returns: string } {
  const variants = list(x.hasVariant, 40).filter(isObj);
  const offers = [...list(x.offers, 40), ...(x.offers ? [] : variants.flatMap((v) => list(v.offers, 5)))].filter(isObj);
  const seen: { lo: number; hi: number }[] = [];
  let cur = "", stock = "", condition = "", delivery = "", returns = "";
  const amountOf = (v: unknown): number | null => (typeof v === "number" ? (v >= 0 && v < 1e12 ? v : null) : typeof v === "string" ? readNumber(v.replace(/[^\d.,'’\s]/g, ""), undefined, true) : null);
  for (const o of offers) {
    const spec = list(o.priceSpecification, 1).find(isObj);
    const code = str(o.priceCurrency ?? spec?.priceCurrency, 3).toUpperCase();
    if (!/^[A-Z]{3}$/.test(code) || (cur && code !== cur)) continue;
    const lo = amountOf(o.lowPrice ?? o.price ?? spec?.price), hi = amountOf(o.highPrice ?? o.price ?? spec?.price) ?? lo;
    cur = code;
    if (lo !== null && hi !== null) seen.push({ lo, hi });
    stock ||= STOCK[term(o.availability)] ?? "";
    condition ||= USED[term(o.itemCondition)] ?? "";
    const ship = list(o.shippingDetails, 1).find(isObj), rate = isObj(ship?.shippingRate) ? ship.shippingRate : null, cost = rate ? amountOf(rate.value) : null;
    if (rate && cost !== null) delivery ||= cost === 0 ? "Free" : moneyText(cost, str(rate.currency, 3) || cur);
    const back = list(o.hasMerchantReturnPolicy, 1).find(isObj), days = Number(str(back?.merchantReturnDays, 6));
    if (days > 0) returns ||= `${days} days`;
  }
  const lo = Math.min(...seen.map((s) => s.lo)), hi = Math.max(...seen.map((s) => s.hi));
  const price = seen.length ? (lo === hi ? { text: lo === 0 ? "Free" : moneyText(lo, cur), n: lo, cur } : { text: `${moneyText(lo, cur)} to ${moneyText(hi, cur)}`, cur }) : undefined;
  return { ...(price ? { price } : {}), cur, stock, condition: condition || (USED[term(x.itemCondition)] ?? ""), delivery, returns };
}

/** What a thing's data states, by row. The words are Mini's own plain ones; `src` is what the page wrote, to find it there. */
function dataRows(x: Obj, kind: Kind): { label: string; text: string; src?: unknown; m?: Measured; prop?: string }[] {
  const out: { label: string; text: string; src?: unknown; m?: Measured; prop?: string }[] = [];
  const add = (label: string, text: string, prop?: string, m?: Measured, src?: unknown) => { if (text) out.push({ label, text: line(text, MAX_FACT_TEXT), ...(prop ? { prop } : {}), ...(m ? { m } : {}), src: src ?? text }); };
  const span = (label: string, v: unknown) => { const s = spanText(str(v, 30)); if (s) add(label, s.text, undefined, { type: "number", n: s.min, u: "min" }); };
  const day = (label: string, v: unknown) => { const raw = str(v, 40); if (raw) add(label, dayText(raw), undefined, measure(raw)); };
  const o = offerOf(x), about = isObj(x.about) ? { ...x.about, ...x } : isObj(x.mainEntity) ? { ...x.mainEntity, ...x } : x;
  if (o.price) add("Price", o.price.text, "price", o.price.n === undefined ? { type: "text" } : { type: "price", n: o.price.n, u: o.price.cur });
  add("Price range", str(x.priceRange, 40)); add("Availability", o.stock); add("Condition", o.condition); add("Delivery", o.delivery); add("Returns", o.returns);
  const rate = list(x.aggregateRating, 1).find(isObj);
  if (rate) {
    const n = readNumber(str(rate.ratingValue, 10), "en") ?? readNumber(str(rate.ratingValue, 10), "de"), of = Number(str(rate.bestRating, 6)) || 5;
    if (n !== null && n > 0 && n <= of) add("Rating", `${n} out of ${of}`, "ratingValue", { type: "rating", n, u: `/${of}` }, rate.ratingValue);
    const count = readNumber(str(rate.reviewCount ?? rate.ratingCount, 12), "en");
    if (count) add("Reviews", str(rate.reviewCount ?? rate.ratingCount, 12), "reviewCount", { type: "number", n: count, u: "" });
  }
  const star = isObj(x.starRating) ? str(x.starRating.ratingValue, 6) : str(x.starRating, 6);
  add("Stars", star);
  add("Brand", nameOf(x.brand ?? (kind === "product" ? x.manufacturer : undefined)), "brand");
  add("Model", nameOf(x.model)); add("Colour", names(x.color), "color"); add("Material", names(x.material), "material");
  add("Weight", amount(x.weight), "weight"); add("Width", amount(x.width)); add("Height", amount(x.height)); add("Depth", amount(x.depth));
  if (kind === "home" || kind === "stay") {
    add("Floor area", amount(about.floorSize)); add("Rooms", amount(about.numberOfRooms)); add("Bedrooms", amount(about.numberOfBedrooms)); add("Bathrooms", amount(about.numberOfBathroomsTotal ?? about.numberOfFullBathrooms)); add("Year built", str(about.yearBuilt, 10));
    day("Posted", x.datePosted);
    add("Check-in", clock(x.checkinTime)); add("Check-out", clock(x.checkoutTime)); add("Pets", yesNo(about.petsAllowed));
  }
  if (kind === "stay" || kind === "home" || kind === "food") add("Address", addressText(about.address), "address");
  if (kind === "job") {
    const pay = list(x.baseSalary, 1).find(isObj), v = isObj(pay?.value) ? pay.value : pay, cur = str(pay?.currency ?? (isObj(v) ? v.currency : ""), 3).toUpperCase();
    if (pay && isObj(v)) {
      const per = EACH[str(v.unitText, 10).toUpperCase()] ?? "", lo = Number(str(v.minValue ?? v.value, 14)), hi = Number(str(v.maxValue ?? v.value, 14));
      const amountText = (n: number) => (cur ? moneyText(n, cur) : String(n));
      if (lo > 0 && hi > 0) add("Salary", `${lo === hi ? amountText(lo) : `${amountText(lo)} to ${amountText(hi)}`}${per ? ` a ${per}` : ""}`, undefined, lo === hi && cur ? { type: "price", n: lo, u: per ? `${cur}/${per}` : cur } : { type: "text" });
    } else if (!isObj(x.baseSalary)) add("Salary", str(x.baseSalary, 60));
    add("Company", nameOf(x.hiringOrganization)); add("Location", list(x.jobLocation, 3).map(addressText).filter(Boolean).join("; "));
    if (/TELECOMMUTE/i.test(str(x.jobLocationType, 30))) add("Remote", "Yes");
    add("Employment type", list(x.employmentType, 4).map((t) => WORK[str(t, 20)] ?? str(t, 30)).filter(Boolean).join(", "));
    day("Posted", x.datePosted); day("Apply by", x.validThrough);
  }
  if (kind === "recipe") {
    span("Total time", x.totalTime); span("Prep time", x.prepTime); span("Cook time", x.cookTime);
    add("Serves", names(x.recipeYield, 1)); if (isObj(x.nutrition)) add("Calories", str(x.nutrition.calories, 30)); add("Cuisine", names(x.recipeCuisine));
    const all = list(x.recipeIngredient, 40).length; if (all) add("Ingredients", all === 40 ? "40 or more" : String(all));
  }
  if (kind === "event") { day("Date", x.startDate); day("Ends", x.endDate); add("Venue", nameOf(x.location)); add("Organiser", nameOf(x.organizer)); }
  if (kind === "book") { add("Author", names(x.author)); add("Publisher", nameOf(x.publisher)); add("Pages", str(x.numberOfPages, 8)); day("Published", x.datePublished); add("Format", term(x.bookFormat).replace(/Format$/, "")); add("Language", names(x.inLanguage)); }
  if (kind === "app") { add("Operating system", names(x.operatingSystem)); add("Version", str(x.softwareVersion, 30)); add("Download size", str(x.fileSize, 20)); add("Category", term(x.applicationCategory).replace(/Application$/, "").replace(/([a-z])([A-Z])/g, "$1 $2")); }
  if (kind === "film") { day("Published", x.datePublished); span("Total time", x.duration); }
  if (kind === "food") add("Cuisine", names(x.servesCuisine));
  // The site's own list of extras, by its own names.
  for (const p of [...list(x.additionalProperty, 40), ...list(about.amenityFeature, 40)]) if (isObj(p)) { const n = str(p.name, MAX_FACT_LABEL), v = yesNo(p.value); if (n && v) add(n, `${v}${p.unitText || p.unitCode ? ` ${str(p.unitText, 20) || CODES[str(p.unitCode, 6)] || ""}`.trimEnd() : ""}`); }
  return out;
}
const clock = (v: unknown): string => { const t = str(v, 40), m = /(?:^|T)(\d{2}:\d{2})/.exec(t); return m?.[1] ?? t; };

/** The facts a page states, from its answer. Null when it is not an answer at all. */
export function pageFacts(raw: unknown, url: string): PageFacts | null {
  if (!isObj(raw) || raw.v !== 1) return null;
  const site = hostOf(url), meta = isObj(raw.meta) ? raw.meta : {}, head = isObj(raw.head) ? raw.head : {};
  const heading = str(head.t, 200), title = str(raw.title, 200);
  const things = list(raw.things, LOOK.things).filter(isObj), thing = mainThing(things, `${heading} ${title} ${str(meta.title, 200)}`), kind = thing ? kindOf(thing) : undefined;
  const code = (thing && offerOf(thing).cur) || str(meta.currency, 3).toUpperCase();
  const page: PageWords = { lang: str(raw.lang, 20), site, ...(/^[A-Z]{3}$/.test(code) ? { currency: code } : {}) };
  const said = isObj(raw.said) ? raw.said : {};
  const facts = new Map<string, Fact>();
  const keep = (key: string, f: Fact) => { if (key && facts.size < MAX_FACTS && !facts.has(key)) facts.set(key, f); };

  // What people see on the page.
  const once = new Map<string, number>();
  const rows = list(raw.pairs, LOOK.pairs).filter(isObj).map((p) => ({ l: str(p.l, MAX_FACT_LABEL), v: str(p.v), g: str(p.g, MAX_FACT_LABEL), at: place(p.p), closed: p.h === 1 })).filter((p) => p.l && p.v);
  for (const p of rows) { const k = labelKey(p.l); once.set(k, (once.get(k) ?? 0) + 1); }
  for (const p of rows) {
    const bare = labelKey(p.l);
    // The same name twice on one page is two things: each goes by the heading it stands under.
    const key = p.g && (once.get(bare) ?? 0) > 1 ? labelKey(`${p.g} ${p.l}`) : labelKey(p.l, p.g), grouped = key !== bare;
    keep(key, { key, label: LABELS.get(key) ?? (grouped ? line(`${p.g}: ${p.l}`, MAX_FACT_LABEL) : p.l), text: p.v, ...measure(p.v, page), ...(p.at ? { at: p.at } : {}) });
  }

  // What its data says. The page's own words win; two numbers that differ are both said.
  const own = isObj(thing?.["@at"]) ? thing["@at"] : {};
  const spot = (prop: string | undefined, src: unknown): { at?: string; t?: string } => {
    const nested = [own, ...["offers", "aggregateRating"].map((k) => { const x = list(thing?.[k], 1)[0]; return isObj(x) && isObj(x["@at"]) ? x["@at"] : {}; })];
    for (const n of nested) { const hit = prop ? n[prop] : undefined; if (isObj(hit)) { const at = place(hit.p); if (at) return { at, t: str(hit.t, 120) }; } }
    const at = place(said[plainSaid(src)]);
    return at ? { at, t: str(src, 80) } : {};
  };
  const data = thing && kind ? dataRows(thing, kind) : [];
  if (!data.some((d) => d.label === "Price") && str(meta.price, 24)) {
    const n = readNumber(str(meta.price, 24), undefined, true);
    if (n !== null && page.currency) data.unshift({ label: "Price", text: moneyText(n, page.currency), m: { type: "price", n, u: page.currency }, prop: "price" });
  }
  if (!thing) { const stock = STOCK[term(meta.stock).replace(/\s/g, "")] ?? ({ instock: "In stock", oos: "Out of stock", outofstock: "Out of stock" } as Record<string, string>)[plain(str(meta.stock, 30)).replace(/ /g, "")]; if (stock) data.push({ label: "Availability", text: stock }); if (str(meta.brand)) data.push({ label: "Brand", text: str(meta.brand), src: meta.brand }); }

  const seen = pricesOf(raw.prices, page);
  for (const d of data) {
    const key = labelKey(d.label), f: Fact = { key, label: LABELS.get(key) ?? d.label, text: d.text, ...(d.m ?? measure(d.text, page)) };
    if (key === "price") {
      const visible = facts.get("price") ?? shownPrice(seen, f);
      if (!visible) { keep(key, { ...f, data: true }); continue; }
      facts.set(key, { ...visible, ...differs(visible, f) });
      continue;
    }
    const before = facts.get(key);
    if (before) { facts.set(key, { ...before, ...differs(before, f) }); continue; }
    const where = spot(d.prop, d.src ?? d.text);
    keep(key, where.at ? { ...f, at: where.at, ...(where.t && where.t !== f.text ? { words: where.t } : {}) } : { ...f, data: true });
  }
  if (!facts.has("price")) { const only = shownPrice(seen, null); if (only) facts.set("price", only); }

  const name = str(thing ? nameOf(thing) : "", 120) || heading.slice(0, 120) || str(meta.title, 120) || title.slice(0, 120) || site;
  const headAt = place(head.p);
  return { name, site: str(meta.site, 60) || site, ...(kind ? { kind } : {}), facts: [...facts.values()], signIn: raw.signIn === true, ...(headAt ? { at: headAt } : {}) };
}
const plainSaid = (v: unknown): string => str(v, 80).toLowerCase();

/** The page shows one number and its data another: both are said, and the page's is the value. */
function differs(shown: Fact, data: Fact): { note?: string } {
  if (shown.n === undefined || data.n === undefined || shown.type !== data.type) return {};
  // "€142 per night" and a plain €142 are one price; another currency is another price.
  const unit = (f: Fact) => (f.type === "price" ? f.u?.split("/")[0] : f.u);
  if (unit(shown) === unit(data) ? shown.n === data.n : shown.type !== "price") return {};
  return { note: `The page shows ${shown.text}. Its data for search engines says ${data.text}.` };
}

interface Seen { text: string; n: number; u: string; size: number; /** Under the page's own heading. */ mine: boolean; at?: string }
function pricesOf(raw: unknown, page: PageWords): Seen[] {
  return list(raw, LOOK.prices).filter(isObj).flatMap((p) => {
    const text = str(p.t, 60), m = readMoney(text, page), at = place(p.p);
    return m ? [{ text, n: m.n, u: m.u, size: typeof p.s === "number" && Number.isFinite(p.s) ? p.s : 0, mine: p.m === 1, ...(at ? { at } : {}) }] : [];
  });
}
/**
 * The price the page itself draws. The one its data names, when it is there; else the largest one under the page's own heading, or
 * on the whole page when none is there. Several alike are nobody's price.
 */
function shownPrice(seen: readonly Seen[], data: Fact | null): Fact | null {
  const as = (s: Seen): Fact => ({ key: "price", label: "Price", text: s.text, type: "price", n: s.n, u: s.u, ...(s.at ? { at: s.at } : {}) });
  const named = data?.n === undefined ? undefined : seen.find((s) => s.n === data.n && s.u.split("/")[0] === data.u);
  if (named) return as(named);
  const under = seen.filter((s) => s.mine), pool = under.length ? under : seen, top = Math.max(...pool.map((s) => s.size)), big = pool.filter((s) => s.size === top), first = big[0];
  if (!first || big.some((s) => s.n !== first.n || s.u !== first.u)) return null;
  return as(first);
}
