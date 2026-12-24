// Prices and stock for the page watcher: "when it costs ₹1,000 or less", "when the price drops", "when it’s back in stock". The words
// become a rule here, a reading becomes a price and a stock by the shop reader (../../shop/core/read.ts, docs/design/shop-prices.md),
// and what is kept of them is a short list of the days the price moved. No model, and nothing here buys anything. Pure.
import { currencyOf, isCurrency, moneyText } from "../../core/compareValues";
import { readShop, type Choice, type Pick, type ShopReading } from "../../shop/core/read";
import { buyable, isSize, type StockState } from "../../shop/core/stock";
import { clean, cut } from "./page";
import type { Amount, PriceNews, PricePoint, ProblemCode, Reading, Rule, ShopState } from "./types";

export type PriceRule = Extract<Rule, { kind: "price" }>;
export type StockRule = Extract<Rule, { kind: "stock" }>;
export type ShopRule = PriceRule | StockRule;
export const isShopRule = (r: Rule): r is ShopRule => r.kind === "price" || r.kind === "stock";

// ------------------------------------------------------------------ the words

const SIGN = String.raw`(?:[a-z]{1,2})?\$|[€£¥₹₩₺₽₪฿₫₴₦]|rs\.?|[a-z]{3}(?![a-z])|kr\.?|zł|kč|rupees?|dollars?|euros?|pounds?`;
const AMOUNT = String.raw`(?<s1>${SIGN})?\s*(?<n>\d[\d.,]*)\s*(?<x>k|lakhs?|lacs?|crores?)?(?:\s*(?<s2>${SIGN}))?`;
const THING = String.raw`(?:(?:the|its|this|that)\s+)?(?:price|cost|item|product|it|this)(?:\s+(?:here|on\s+(?:it|this\s+page|the\s+page)|of\s+(?:it|this)))?`;
const GOES = String.raw`(?:(?:is|gets?|goes?|falls?|drops?|comes?|costs?|sells?|down|to|now|for|at|reaches|hits)\s+)`;
const re = (s: string) => new RegExp(`^${s}$`, "iu");
const UNDER = re(String.raw`(?:${THING}\s+)?${GOES}{0,4}(?:less\s+than|under|below|lower\s+than|cheaper\s+than|at\s+most|no\s+more\s+than|not\s+more\s+than)\s+${AMOUNT}`);
const AT = re(String.raw`(?:${THING}\s+)?${GOES}{1,4}${AMOUNT}(?:\s+or\s+(?:less|lower|below|under|cheaper))?`);
const OR_LESS = re(String.raw`(?:${THING}\s+)?${GOES}{0,4}${AMOUNT}\s+or\s+(?:less|lower|below|under|cheaper)`);
const BY = String.raw`(?:\s+by\s+(?:at\s+least\s+|more\s+than\s+|over\s+)?(?<p>\d{1,2})\s*(?:%|per\s?cent))?`;
const DROPS = re(String.raw`(?:${THING}\s+)?(?:(?:is|gets?|has|goes?|comes?)\s+)?(?:drops?|dropped|falls?|fallen|decreases?|decreased|goes\s+down|comes\s+down|down|reduced|lowered|lower|cheaper|less)(?:\s+in\s+price)?${BY}`);
const CHEAPER = re(String.raw`(?:${THING}\s+)?is\s+(?:at\s+least\s+)?(?<p>\d{1,2})\s*(?:%|per\s?cent)\s+(?:cheaper|lower|less|off)`);
const MOVES = re(String.raw`(?:(?:the|its)\s+price\s+(?:changes?|moves?|is\s+(?:different|changed))|(?:any\s+)?price\s+changes?)`);
/** Something about money in the words: "drops below 20" alone may be a temperature. */
const ABOUT_MONEY = /\b(?:price|costs?|cheaper|sells?|rupees?|dollars?|euros?|pounds?|rs|inr|usd|eur|gbp)\b|[$€£¥₹₩₺₽₪฿₫₴₦]/iu;
const SIZE = String.raw`(?:(?:the\s+)?size\s+)?["“”']?(?<z>[^"“”']{1,24}?)["“”']?`;
const STOCK = [
  re(String.raw`(?:${THING}\s+)?(?:(?:is|comes?|gets?|goes)\s+)?(?:back\s+)?(?:in|into)\s+stock(?:\s+again)?(?:\s+in\s+(?<z>(?:size\s+)?["“”']?[^"“”']{1,24}?["“”']?))?`),
  re(String.raw`(?:${THING}\s+)?(?:(?:is|gets?)\s+)?re-?stocked(?:\s+in\s+(?<z>(?:size\s+)?["“”']?[^"“”']{1,24}?["“”']?))?`),
  re(String.raw`(?:(?:it|this)\s+can\s+be\s+(?:bought|ordered)|i\s+can\s+(?:buy|order)\s+(?:it|this))(?:\s+again)?(?:\s+in\s+(?<z>(?:size\s+)?["“”']?[^"“”']{1,24}?["“”']?))?`),
  re(String.raw`${SIZE}\s+(?:is|comes|gets)\s+(?:back\s+)?(?:in|into)\s+stock(?:\s+again)?`),
  re(String.raw`${SIZE}\s+(?:is|gets)\s+re-?stocked`),
];

/** "1,299", "1.299,50", "1,00,000": a target as a person types it. Three digits after a mark are thousands. */
export function typedNumber(raw: string): number | null {
  const s = raw.replace(/[.,]+$/, ""), last = Math.max(s.lastIndexOf("."), s.lastIndexOf(",")), tail = last < 0 ? "" : s.slice(last + 1), mark = s[last];
  const dec = last >= 0 && tail.length !== 3 && s.indexOf(mark ?? "") === last ? last : -1;
  const n = Number(`${(dec < 0 ? s : s.slice(0, dec)).replace(/[.,]/g, "")}${dec < 0 ? "" : `.${tail}`}`);
  return Number.isFinite(n) && n > 0 && n < 1e12 ? n : null;
}
const TIMES: Record<string, number> = { k: 1e3, l: 1e5, c: 1e7 };
const WORD: Record<string, string> = { r: "INR", d: "$", e: "EUR", p: "GBP" };
function moneyOf(g: Record<string, string | undefined>): { n: number; u?: string } | null {
  const n = typedNumber(g.n ?? ""), sign = (g.s1 ?? g.s2 ?? "").toLowerCase();
  if (n === null) return null;
  const by = TIMES[(g.x ?? "").slice(0, 1).toLowerCase()] ?? 1;
  if (!sign) return { n: n * by };
  const u = /^(?:rupee|dollar|euro|pound)/.test(sign) ? WORD[sign[0] ?? ""] ?? "" : /^[a-z]{3}$/.test(sign) ? (isCurrency(sign.toUpperCase()) ? sign.toUpperCase() : "") : signOf(sign);
  return u ? { n: n * by, u } : null;
}
/** The currency of a sign, or the sign itself where many countries share it. */
function signOf(sign: string): string {
  if (/^rs\.?$/.test(sign)) return "INR";
  const u = currencyOf(sign, {}) ?? "";
  return u.includes(" ") ? sign.replace(/\.$/, "") : u;
}

/** A price or a stock to wait for, in the words after "when". Null: something else is asked for. `sells`: an amount is money, also without a word for it. */
export function shopRuleOf(said: string, sells = false): ShopRule | null {
  const core = said.replace(/\s+/g, " ").replace(/\b(it|this|that)['’]s\b/gi, "$1 is").trim();
  if (MOVES.test(core)) return { kind: "price", any: true };
  for (const s of STOCK) {
    const g = s.exec(core)?.groups;
    if (!g) continue;
    const named = (g.z ?? "").replace(/["“”']/g, "").trim(), size = named.replace(/^size\s+/i, "");
    if (!named) return { kind: "stock" };
    // "M is back in stock" is a size; "the blue kettle is back in stock" is for a reader.
    if (/\bsize\b/i.test(core) || isSize(size)) return { kind: "stock", size: cut(size, 40) };
    return null;
  }
  if (!sells && !ABOUT_MONEY.test(core)) return null;
  for (const p of [UNDER, OR_LESS, AT]) {
    const g = p.exec(core)?.groups, m = g ? moneyOf(g) : null;
    if (m) return { kind: "price", below: m.n, ...(m.u ? { u: m.u } : {}) };
  }
  const drop = DROPS.exec(core) ?? CHEAPER.exec(core);
  if (!drop) return null;
  const by = Number(drop.groups?.p ?? 0);
  return { kind: "price", ...(by ? { by } : {}) };
}

export function readShopRule(r: Record<string, unknown>): ShopRule | null {
  if (r.kind === "stock") return { kind: "stock", ...(typeof r.size === "string" && clean(r.size) ? { size: cut(clean(r.size), 40) } : {}) };
  if (r.kind !== "price") return null;
  if (r.any === true) return { kind: "price", any: true };
  if (typeof r.below === "number" && r.below > 0) return { kind: "price", below: r.below, ...(typeof r.u === "string" && r.u ? { u: r.u.slice(0, 8) } : {}) };
  return { kind: "price", ...(typeof r.by === "number" && r.by > 0 && r.by < 100 ? { by: r.by } : {}) };
}

/** An amount as people write it: "₹1,00,000", "$24.99", "₹299 a month". A sign that no page explained stays that sign. */
export function priceWords(m: { n: number; u?: string; per?: string }): string {
  const u = m.u ?? "", per = m.per ? ` a ${m.per}` : "";
  if (u === "INR") { try { return `${new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: Number.isInteger(m.n) ? 0 : 2, maximumFractionDigits: 2 }).format(m.n)}${per}`; } catch { /* below */ } }
  if (/^[A-Z]{3}$/.test(u)) return `${moneyText(m.n, u)}${per}`;
  const n = m.n.toLocaleString(undefined, { minimumFractionDigits: Number.isInteger(m.n) ? 0 : 2, maximumFractionDigits: 2 }), sign = u.split(" ")[0] ?? "";
  return `${/^[a-z]/i.test(sign) && !sign.endsWith("$") ? `${n} ${sign}` : `${sign}${n}`}${per}`;
}

/** What the watch waits for, as a name: "₹1,000 or less", "Back in stock in size M". */
export function shopRuleName(r: ShopRule): string {
  if (r.kind === "stock") return r.size ? `Back in stock in size ${r.size}` : "Back in stock";
  if (r.below !== undefined) return `${priceWords({ n: r.below, ...(r.u ? { u: r.u } : {}) })} or less`;
  return r.any ? "Any price change" : r.by ? `The price drops ${r.by}%` : "The price drops";
}
export function shopRuleWords(r: ShopRule): string {
  if (r.kind === "stock") return `Tells you when it can be bought${r.size ? ` in size ${r.size}` : ""}.`;
  if (r.below !== undefined) return `Tells you when it costs ${shopRuleName(r)}.`;
  return r.any ? "Tells you when the price changes." : r.by ? `Tells you when the price is at least ${r.by}% lower than now.` : "Tells you when the price is lower than now.";
}

export const PRICE_DROPS = "When the price drops", BACK_IN_STOCK = "When it’s back in stock";
export const targetAsk = (m: { n: number; u?: string }): string => `When it costs ${priceWords({ n: m.n, ...(m.u ? { u: m.u } : {}) })} or less`;
/** A round amount about a tenth lower: a target to start from. Null where there is nothing sensible below. */
export function targetFor(n: number): number | null {
  const want = n * 0.9;
  for (const step of [5e4, 1e4, 5e3, 1e3, 500, 100, 50, 10, 5, 1]) if (step <= want / 15) { const t = Math.floor(want / step) * step; return t < n ? t : null; }
  return n > 1.2 ? Math.max(1, Math.floor(want * 2) / 2) : null;
}

// ------------------------------------------------------------------ what a page says

export type ShopText = globalThis.Pick<Reading, "url" | "title" | "lines"> & Partial<globalThis.Pick<Reading, "data" | "shop">>;
export const readShopText = (r: ShopText, pick?: Pick): ShopReading => readShop({ url: r.url, title: r.title, lines: r.lines, data: r.data ?? [], ...r.shop }, pick);
/** It is a page that sells something, not one that happens to hold an amount. */
export const sells = (r: ShopReading): boolean => r.stock.state !== "unknown" || r.sizes.length > 0 || (!!r.price && r.price.source !== "page");

export interface ShopNow {
  price?: Amount;
  /** The page's own line with the price or the stock on it. Untrusted. */
  quote?: string;
  /** Of the size that is meant, when one is. */
  stock: StockState;
  /** It can't be bought now, and the page says so. */
  out: boolean;
  problem?: ProblemCode;
}
const nameFits = (name: string, size: string): boolean => { const a = name.toLowerCase(), b = size.toLowerCase(); return a === b || a.split(/\s*[,/]\s*/).includes(b) || a.replace(/^size\s+/, "") === b; };
const isOut = (s: StockState): boolean => s === "out" || s === "ended" || s === "store" || s === "preorder";

/** The price and the stock that a watch is about. `problem`: the page does not say what it has to. */
export function shopNow(r: ShopText, rule: ShopRule, held: ShopState = {}): ShopNow {
  const page = readShopText(r, held.pick), size = (rule.kind === "stock" ? rule.size : undefined) ?? held.size;
  const rows = size ? page.sizes.filter((s) => nameFits(s.name, size)) : [];
  let stock = page.stock.state, price: Amount | undefined = page.price ? { n: page.price.n, u: page.price.u, ...(page.price.per ? { per: page.price.per } : {}) } : undefined;
  if (size) {
    // One size in two colours: it can be bought when one of them can.
    stock = rows.find((s) => buyable(s.stock))?.stock ?? (rows.length && rows.every((s) => isOut(s.stock)) ? "out" : isOut(page.stock.state) ? page.stock.state : "unknown");
    const priced = rows.filter((s) => s.n !== undefined && s.u), one = priced[0];
    if (one?.n !== undefined && one.u && !held.pick) price = priced.every((s) => s.n === one.n && s.u === one.u) ? { n: one.n, u: one.u } : undefined;
  }
  const out = isOut(stock), quote = rule.kind === "stock" ? page.stock.quote : page.price?.quote;
  const now: ShopNow = { stock, out, ...(price ? { price } : {}), ...(quote ? { quote } : {}) };
  if (rule.kind === "stock") return stock === "unknown" ? { ...now, problem: "no_stock" } : now;
  // A thing that is sold out often has no price: nothing is wrong, and nothing is met.
  if (!price) return out ? now : { ...now, problem: page.why === "currency" && held.seen ? "other_money" : "no_price" };
  const was = held.from ?? held.seen;
  if ((rule.u && !sameMoney(rule.u, price.u)) || (was && was.u !== price.u)) return { ...now, problem: "other_money" };
  if (was && was.per !== price.per) return { ...now, problem: "no_price" };
  return now;
}
/** Whether a price in `u` is in the money the person wrote: "$" is any dollar the shop uses. */
export const sameMoney = (said: string, u: string): boolean => said === u || currencyOf(said, /^[A-Z]{3}$/.test(u) ? { currency: u } : {}) === u || u.split(" ")[0] === said;

/** Smaller moves are cents and rounding, not a sale. */
const STEP = 0.01;
/** A price that halves between two looks may be a mistake of the page or of Mini: it counts when a second look agrees. */
const HALF = 0.5;
export interface ShopVerdict { met: boolean; fresh?: boolean; quote?: string; price?: PriceNews; doubt?: true }
/** Whether what was asked for is so. A price of something that can't be bought is no news. */
export function judgeShop(rule: ShopRule, now: ShopNow, held: ShopState = {}): ShopVerdict {
  const p = now.price, before = held.from ?? held.seen, was = before && p && before.n !== p.n && before.u === p.u ? { was: before.n } : {};
  const say = { ...(now.quote ? { quote: now.quote } : {}), ...(p ? { price: { ...p, ...was } } : {}) };
  if (rule.kind === "stock") return buyable(now.stock) ? { met: true, ...say } : { met: false };
  if (!p || (now.out && !rule.any)) return { met: false };
  const doubt = held.seen && p.n < held.seen.n * HALF ? { doubt: true as const } : {};
  if (rule.below !== undefined) return p.n <= rule.below ? { met: true, ...say, ...doubt } : { met: false };
  const from = held.from;
  if (!from) return { met: false };
  const moved = rule.any ? p.n !== from.n : p.n <= from.n * (1 - (rule.by ? rule.by / 100 : STEP)) + 1e-9;
  return moved ? { met: true, fresh: true, ...say, ...doubt } : { met: false };
}

/** What the watch keeps of this look. The price it counts from is the first one, then the one last told. */
export function nextShop(held: ShopState = {}, now: ShopNow, matched: boolean): ShopState {
  const { price: p } = now, from = p && (!held.from || matched) ? p : held.from;
  return { ...held, stock: now.stock, ...(from ? { from } : {}), ...(p ? { seen: p } : {}) };
}

// ------------------------------------------------------------------ how it has moved

export const POINTS_KEPT = 365;
export const pointOf = (now: ShopNow, at: number): PricePoint => ({ at, ...(now.price ?? {}), ...(now.out ? { out: true as const } : {}) });
/** The list with this look in it, or null when nothing moved: a price that stays is one point, however often it is looked at. */
export function addPoint(points: readonly PricePoint[], p: PricePoint): PricePoint[] | null {
  const last = points[points.length - 1];
  if (p.n === undefined && !p.out) return null;
  // Sold out without a price: the price it had is not forgotten, and comes back with the next point.
  if (last && last.n === p.n && last.u === p.u && last.per === p.per && !!last.out === !!p.out) return null;
  return [...points, p].slice(-POINTS_KEPT);
}
export const readPoints = (raw: unknown): PricePoint[] => (Array.isArray(raw) ? raw.filter((p): p is PricePoint => !!p && typeof p.at === "number" && (p.n === undefined || typeof p.n === "number") && (p.u === undefined || typeof p.u === "string")).slice(-POINTS_KEPT) : []);

export interface Span { low: number; high: number; first: PricePoint & { n: number }; last: PricePoint & { n: number }; lowAt: number; u: string; per?: string }
/** The lowest and highest price of the money it is sold in now. Null before there is one. */
export function spanOf(points: readonly PricePoint[]): Span | null {
  const priced = points.filter((p): p is PricePoint & { n: number; u: string } => p.n !== undefined && !!p.u), last = priced[priced.length - 1];
  if (!last) return null;
  const same = priced.filter((p) => p.u === last.u && p.per === last.per), low = Math.min(...same.map((p) => p.n));
  return { low, high: Math.max(...same.map((p) => p.n)), first: same[0] ?? last, last, lowAt: same.find((p) => p.n === low)?.at ?? last.at, u: last.u, ...(last.per ? { per: last.per } : {}) };
}

// ------------------------------------------------------------------ what a caller may set

/** `{size, pick}` from outside: which size, or which of the page's numbers. Null when it is neither. */
export function readChoice(raw: unknown): ShopState | null {
  const r = raw as { size?: unknown; pick?: unknown } | null;
  if (!r || typeof r !== "object") return null;
  const out: ShopState = {}, short = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
  if (r.size !== undefined) { if (!short(r.size, 80) || !clean(r.size)) return null; out.size = clean(r.size); }
  if (r.pick !== undefined) {
    const p = r.pick as Partial<Pick> | null;
    if (!p || !short(p.kind, 12) || !short(p.shape, 200) || !short(p.above, 200) || !short(p.u, 80) || typeof p.nth !== "number" || (p.per !== undefined && !short(p.per, 20))) return null;
    out.pick = { kind: p.kind, shape: p.shape, above: p.above, nth: p.nth, u: p.u, ...(p.per ? { per: p.per } : {}) };
  }
  return out;
}
/** What a press on one of the reader's choices comes to. */
export const choiceState = (c: Choice): ShopState => ({ ...(c.size ? { size: c.size } : {}), ...(c.pick ? { pick: c.pick } : {}) });

/** The notice: what it is, what it costs, and against what. */
export function shopNotice(name: string, rule: ShopRule, price: PriceNews | undefined): string {
  const now = price && priceWords(price), was = price?.was !== undefined ? priceWords({ ...price, n: price.was }) : "";
  if (rule.kind === "stock") return `${name} is back in stock${rule.size ? ` in size ${rule.size}` : ""}${now ? `, for ${now}` : ""}.`;
  if (!now) return `${name} has the price you were waiting for.`;
  if (rule.below !== undefined) return `${name} costs ${now} now. You asked for ${shopRuleName(rule)}.`;
  return was ? `${name} went ${price && price.was !== undefined && price.was < price.n ? "up" : "down"} from ${was} to ${now}.` : `${name} costs ${now} now.`;
}
