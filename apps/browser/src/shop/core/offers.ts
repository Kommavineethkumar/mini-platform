// What a shop states about its price in its own data: schema.org offers as JSON-LD, or already read out of the page. Pure.
//
// The page wrote it, so it may lie, be broken or be huge: every depth and count has a limit, and nothing in it is followed. What a
// shop says for search engines may also be old, so read.ts holds it against what the page shows people.
import { isCurrency, plain, readNumber } from "../../core/compareValues";
import { dataStock, type StockState } from "./stock";

/** One way to buy the thing: a size, a colour, or simply the thing. */
export interface Offered {
  /** What sets it apart: "M", "Blue, M". Empty when there is only one. */
  name: string;
  sku?: string;
  url?: string;
  n?: number;
  u?: string;
  per?: string;
  was?: number;
  /** With a membership. */
  member?: number;
  stock?: StockState;
}
export interface ShopData {
  name: string;
  offers: Offered[];
  /** The shop says only the lowest and the highest price of several. */
  range?: { lo: number; hi: number; u: string };
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : v === undefined || v === null ? [] : [v]);
const str = (v: unknown, max = 160): string => (typeof v === "string" || typeof v === "number" ? String(v).replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max) : "");
const nameOf = (v: unknown): string => { const x = Array.isArray(v) ? v[0] : v; return isObj(x) ? str(x.name) || str(x["@value"]) : str(x); };
const term = (v: unknown): string => str(isObj(v) ? v["@id"] ?? v.name : v, 200).replace(/^.*[/#]/, "");
const types = (x: Obj): string => list(x["@type"], 5).map(term).join(" ");

const THING = /\b(?:\w*Product\w*|Vehicle|Car|Motorcycle|Book|Audiobook|SoftwareApplication|WebApplication|MobileApplication|VideoGame|Service)\b/;
const MAX_TEXT = 400_000, MAX_THINGS = 40, MAX_OFFERS = 200;

/** Data as a shop wrote it, with the usual slips: a comment wrapped around it, line breaks inside a text. */
function parsed(src: unknown): unknown {
  if (typeof src !== "string") return src;
  if (src.length > MAX_TEXT) return null;
  try { return JSON.parse(src); } catch { /* once more, tidied */ }
  try { return JSON.parse(src.replace(/^\s*(?:<!--|\/\/\s*<!\[CDATA\[|\/\*.{0,40}?\*\/)/, "").replace(/(?:-->|\/\/\s*\]\]>|;)\s*$/, "").replace(/\p{Cc}+/gu, " ")); } catch { return null; }
}

/** The things for sale on a page, as its data lists them. Suggestions beside the thing itself are not looked into. */
export function thingsIn(data: readonly unknown[]): Obj[] {
  const out: Obj[] = [];
  let seen = 0;
  const add = (x: unknown, depth: number): void => {
    if (!x || typeof x !== "object" || depth > 5 || ++seen > 2000 || out.length >= MAX_THINGS) return;
    if (Array.isArray(x)) { for (const y of x.slice(0, 200)) add(y, depth + 1); return; }
    if (!isObj(x)) return;
    if (THING.test(types(x)) && (x.offers !== undefined || x.hasVariant !== undefined)) { out.push(x); return; }
    for (const k of ["@graph", "mainEntity", "about"]) add(x[k], depth + 1);
  };
  for (const d of data.slice(0, 20)) add(parsed(d), 0);
  return out;
}

const pathOf = (u: string, base: string): string => { try { const x = new URL(u, base); return `${x.hostname.replace(/^www\./, "")}${x.pathname.replace(/\/+$/, "")}`; } catch { return ""; } };

/** The thing the page is about: the only one, the one at the page's own address, or the one its title names. Null when it could be any. */
export function mainThing(things: readonly Obj[], url: string, titles: string): Obj | null {
  if (things.length <= 1) return things[0] ?? null;
  const here = pathOf(url, url), at = things.filter((x) => { const u = str(x.url, 500) || str(x["@id"], 500); return !!u && pathOf(u, url) === here; });
  if (at.length === 1) return at[0] ?? null;
  const said = ` ${plain(titles)} `, pool = at.length ? at : things, named = pool.filter((x) => { const n = plain(nameOf(x)); return n.length > 2 && said.includes(` ${n} `); });
  // A longer name that fits is the closer one: "Aero 14 Pro" over "Aero 14".
  const longest = Math.max(0, ...named.map((x) => plain(nameOf(x)).length)), best = named.filter((x) => plain(nameOf(x)).length === longest);
  // Written twice, as many shops do, is one thing said once more. Several variants under one name are read together.
  return best.length === 1 || new Set(best.map((x) => JSON.stringify(x.offers ?? null))).size === 1 ? best[0] ?? null
    : best.length ? { "@type": "ProductGroup", name: nameOf(best[0]), hasVariant: best } : null;
}

const EACH: Record<string, string> = { MON: "month", MONTH: "month", P1M: "month", ANN: "year", YEAR: "year", P1Y: "year", WEE: "week", WEEK: "week", DAY: "day" };
const amount = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.length < 40 && !/\d\s*\p{L}+\s*\d/u.test(v) ? readNumber(v.replace(/[^\d.,'’\s]/g, "").replace(/^[.,]+|[.,]+$/g, ""), undefined, true) : null;
  // A price of nothing is how a shop says that it has none ("Rs null", "0.00" on a page that is sold out).
  return n !== null && Number.isFinite(n) && n > 0 && n < 1e12 ? Math.round(n * 100) / 100 : undefined;
};
const codeOf = (v: unknown): string | undefined => {
  const c = str(v, 8).toUpperCase().replace(/^RS\.?$|^₹$/, "INR").replace(/^€$/, "EUR").replace(/^£$/, "GBP");
  return /^[A-Z]{3}$/.test(c) && isCurrency(c) ? c : undefined;
};

/** What sets a variant apart from its siblings, in the shop's own words. */
function variantName(x: Obj, group: string): string {
  const own = [nameOf(x.color), nameOf(x.size)].filter(Boolean);
  const extra = list(x.additionalProperty, 6).filter(isObj).filter((p) => /size|colou?r|storage|capacity|pack|flavou?r|variant/i.test(str(p.name))).map((p) => str(p.value, 40));
  const parts = [...new Set([...own, ...extra].filter(Boolean))];
  if (parts.length) return parts.join(", ").slice(0, 80);
  const name = nameOf(x);
  if (!name || !group || plain(name) === plain(group)) return "";
  return (name.toLowerCase().startsWith(group.toLowerCase()) ? name.slice(group.length).replace(/^[\s\-–—|,:/]+/, "") : name).slice(0, 80);
}

function offerOf(o: Obj, name: string): Offered {
  const specs = list(o.priceSpecification, 10).filter(isObj), out: Offered = { name };
  let n = amount(o.price), u = codeOf(o.priceCurrency);
  for (const s of specs) {
    const type = term(s.priceType), at = amount(s.price);
    if (at === undefined) continue;
    u ??= codeOf(s.priceCurrency);
    if (s.validForMemberTier) { out.member = at; continue; }
    if (/Strikethrough|ListPrice|MSRP|SRP|RegularPrice/i.test(type)) { out.was = at; continue; }
    if (/Invoice|MinimumAdvertised/i.test(type)) continue;
    // "From 10 pieces": not what one of them costs.
    const from = isObj(s.eligibleQuantity) ? Number(s.eligibleQuantity.minValue ?? s.eligibleQuantity.value ?? 1) : 1;
    if (from > 1) continue;
    n ??= at;
    const per = EACH[str(s.billingDuration, 12).toUpperCase()] ?? EACH[str(s.unitCode, 12).toUpperCase()] ?? EACH[str(s.unitText, 12).toUpperCase()];
    if (per) out.per = per;
  }
  if (n !== undefined && u) { out.n = n; out.u = u; }
  if (out.was !== undefined && (out.n === undefined || out.was <= out.n)) delete out.was;
  const stock = dataStock(isObj(o.availability) ? o.availability["@id"] : Array.isArray(o.availability) ? o.availability[0] : o.availability);
  if (stock) out.stock = stock;
  const sku = str(o.sku, 60), url = str(o.url, 500);
  if (sku) out.sku = sku;
  if (url) out.url = url;
  return out;
}

/** Everything a thing's data says about buying it. */
export function shopData(thing: Obj): ShopData {
  const name = nameOf(thing), out: ShopData = { name, offers: [] };
  const take = (raw: unknown, called: string, from: Obj): void => {
    for (const o of list(raw, MAX_OFFERS)) {
      if (!isObj(o) || out.offers.length >= MAX_OFFERS) continue;
      if (o.offers !== undefined) { take(o.offers, called, from); if (out.offers.length) continue; }
      const lo = amount(o.lowPrice), hi = amount(o.highPrice) ?? lo, u = codeOf(o.priceCurrency);
      if (lo !== undefined && hi !== undefined && u && o.price === undefined) {
        if (lo === hi) out.offers.push({ ...offerOf({ ...o, price: lo }, called) });
        else if (!out.range) { out.range = { lo, hi, u }; const stock = dataStock(o.availability); if (stock) out.offers.push({ name: called, stock }); }
        continue;
      }
      // A used one, or one for a company, is another thing to buy.
      if (/Used|Refurbished|Damaged/.test(term(o.itemCondition ?? from.itemCondition)) && list(raw, 2).length > 1) continue;
      out.offers.push(offerOf(o, called || (list(raw, 2).length > 1 ? variantName(isObj(o.itemOffered) ? o.itemOffered : o, name) : "")));
    }
  };
  take(thing.offers, "", thing);
  const variants = list(thing.hasVariant, MAX_OFFERS).filter(isObj);
  if (variants.some((v) => v.offers !== undefined)) {
    out.offers = [];
    for (const v of variants) take(v.offers, variantName(v, name), v);
  }
  return out;
}
