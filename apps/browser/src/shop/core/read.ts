// What a shop's page asks for a thing and whether it can be bought: one answer, or "ask the person". Pure.
//
// The same reader serves a page that is open and one that is checked in the background, because it needs only the page's lines and the
// data the shop states for search engines. docs/design/shop-prices.md is its documentation; Bills and the page watcher build on it.
//
// The rule it keeps: a price is given only when one thing says so and nothing else says otherwise. Two numbers that could both be the
// price are given as choices, and the person points at theirs once (`pickOf`); later checks find that one again (`readPicked`).
import { isCurrency, plain, type PageWords } from "../../core/compareValues";
import { nativeSpelling } from "../../core/letters";
import { amounts, pricesIn, type Money, type PriceKind } from "./money";
import { BESIDE_NATIVE, REVIEWS_NATIVE, TAX_NATIVE } from "./moneyWords";
import { mainThing, shopData, thingsIn, type Offered, type ShopData } from "./offers";
import { aboutStock, buyable, dataStock, isSize, seenStock, settleStock, type Stock, type StockState } from "./stock";

/** A page as any reader can hand it over. Everything in it was written by a stranger. */
export interface ShopPage {
  /** The address the page came from, after any redirect. */
  url: string;
  title?: string;
  /** Its main heading, when the reader knows it. */
  heading?: string;
  lang?: string;
  /** The words people see, one line for each part of the page, in order. */
  lines: readonly string[];
  /** Amounts the page shows struck through, as written. */
  struck?: readonly string[];
  /** Sizes as the page draws them: buttons and lists of choices, and whether they can be chosen. */
  sizes?: readonly { name: string; off: boolean }[];
  /** Its schema.org data: JSON-LD as written, or objects. */
  data?: readonly unknown[];
  /** From `product:price:amount`, `product:price:currency` and `product:availability`, or their `og:` twins. */
  meta?: { price?: string; currency?: string; stock?: string };
}

export interface Price {
  n: number;
  /** The currency's code, or its sign with the site when the page never says which one it is. */
  u: string;
  /** "month", "year": paid again and again. */
  per?: string;
  /** What it is. "now" for the price itself; "from" when it is the lowest of several. */
  kind: PriceKind;
  /** The page shows it, its data states it, or both agree. */
  source: "page" | "data" | "both";
  /** The page's own line. Untrusted: draw it as text. */
  quote?: string;
}
export interface Choice extends Price {
  /** For a size or a colour: which one. */
  size?: string;
  pick?: Pick;
}
/**
 * none: no price on the page. several: more than one number could be the price. sizes: it depends on the size or colour.
 * differs: the page shows one price and its data states another. currency: the two are in two currencies.
 */
export type Unsure = "none" | "several" | "sizes" | "differs" | "currency";
export interface SizeRow { name: string; n?: number; u?: string; stock: StockState; left?: number }
export interface ShopReading {
  name: string;
  /** What one pays today, without a membership, a code or a card. Null when Mini is not sure: `why` says why and `choices` what it saw. */
  price: Price | null;
  why?: Unsure;
  choices: Choice[];
  /** The struck-out or list price beside it. */
  was?: number;
  /** Prices only some people get. Never taken for the price. */
  member?: number;
  coupon?: number;
  stock: Stock;
  /** Sizes and colours, as far as the page says. Empty for a thing that comes in one. */
  sizes: SizeRow[];
}

// ------------------------------------------------------------------ which country's money

const MONEY_OF: Record<string, string> = { in: "INR", bd: "BDT", pk: "PKR", lk: "LKR", np: "NPR", mu: "MUR", us: "USD", ca: "CAD", au: "AUD", nz: "NZD", sg: "SGD", hk: "HKD", mx: "MXN", ar: "ARS", cl: "CLP", co: "COP", tw: "TWD", jp: "JPY", cn: "CNY", se: "SEK", no: "NOK", dk: "DKK", is: "ISK" };
/** What a "$", an "Rs", a "kr" or a "¥" most likely is, from the site's own address and language. Only used for those. */
export function localMoney(url: string, lang?: string): string | undefined {
  try {
    const u = new URL(url), part = /^\/(?:[a-z]{2}[-_])?([a-z]{2})(?:[-_][a-z]{2})?(?:\/|$)/i.exec(u.pathname)?.[1]?.toLowerCase(), both = /^\/([a-z]{2})[-_]([a-z]{2})(?:\/|$)/i.exec(u.pathname);
    const hosts = u.hostname.toLowerCase().split("."), last = hosts[hosts.length - 1] ?? "", first = hosts[0] ?? "";
    // ".co" and ".is" are sold as names, not as countries.
    const byPath = both ? MONEY_OF[both[2]?.toLowerCase() ?? ""] ?? MONEY_OF[both[1]?.toLowerCase() ?? ""] : part && part !== "is" && part !== "no" ? MONEY_OF[part] : undefined;
    const byHost = (last !== "co" && last !== "is" ? MONEY_OF[last] : undefined) ?? (hosts.length > 2 && first !== "is" && first !== "no" && first !== "co" ? MONEY_OF[first] : undefined);
    // These are written in India alone. Bengali, Tamil and Urdu are not.
    return byPath ?? byHost ?? MONEY_OF[/^[a-z]{2,3}[-_]([a-z]{2})\b/i.exec(lang ?? "")?.[1]?.toLowerCase() ?? (/^(?:hi|mr|gu|te|kn|ml|pa)$/i.test(lang ?? "") ? "in" : "")];
  } catch { return undefined; }
}

const DOLLAR_OF: Record<string, string> = { us: "USD", "u.s.": "USD", american: "USD", canadian: "CAD", australian: "AUD", "new zealand": "NZD", singapore: "SGD", "hong kong": "HKD" };
const SAID = /\b(?:[Pp]rices?|[Pp]ricing|[Aa]mounts?|[Ff]ees?)\b[^.!?]{0,40}?(?:\bin\s+|\(|:\s*)(?:(?<code>[A-Z]{3})\b|(?<whose>[Uu]\.?[Ss]\.?|American|Canadian|Australian|New Zealand|Singapore|Hong Kong) [Dd]ollars?)/u;
/** "Pricing shown in USD", "Prices (US Dollar)": the page says whose dollar it is. Nothing when it names two. */
export function saidMoney(lines: readonly string[]): string | undefined {
  const said = new Set<string>();
  for (const l of lines.slice(0, 3000)) {
    const g = l.length <= 200 ? SAID.exec(l)?.groups : undefined, code = g?.code && isCurrency(g.code) ? g.code : g?.whose ? DOLLAR_OF[g.whose.toLowerCase().replace(/^u\.?s\.?$/, "us")] : undefined;
    if (code) said.add(code);
  }
  return said.size === 1 ? [...said][0] : undefined;
}

// ------------------------------------------------------------------ the part of the page that is about the thing

const BESIDE = /^(?:shop |this is what )?(?:similar|related|recommended|suggested|sponsored|recently viewed|frequently bought|often bought|customers? (?:who|also)|others? also|people (?:who|also)|you (?:may|might)|we think you|more (?:from|like|to love|items)|complete (?:the|your)|goes (?:well|great) with|pairs? well|wear it with|style (?:it )?with|also (?:bought|viewed|available from)|compare (?:with|to|similar)|best ?sellers|top picks|trending|inspired by|explore more|shop (?:the look|similar)|products related|items? you|because you|ähnliche|kunden|andere kunden|das könnte|zuletzt angesehen|passend dazu|dazu passt|empfohlen|wird oft|produits? (?:similaires|associés|recommandés)|vous aimerez|vus récemment|les clients|souvent achetés|productos? (?:similares|relacionados|recomendados)|también te|los clientes|vistos recientemente|prodotti (?:simili|correlati|consigliati)|potrebbe|visti di recente|vergelijkbare|gerelateerde|anderen (?:kochten|bekeken)|recent bekeken|combineer|produtos (?:similares|relacionados)|você também)/iu;
const REVIEWS = /^(?:customer |product |verified )?(?:ratings? (?:and|&) reviews?|reviews? (?:and|&) ratings?|customer reviews|reviews(?: \(\d[\d,.]*\))?|questions (?:and|&) answers|q ?& ?a|kundenbewertungen|bewertungen(?: \(\d+\))?|avis (?:clients?)?|opiniones(?: de clientes)?|recensioni(?: clienti)?|klantbeoordelingen)$/iu;

/** The same two headings in the languages of core/moneyWords.ts. */
const NEXT_NATIVE = new RegExp(`^(?:${nativeSpelling(BESIDE_NATIVE)})|^(?:${nativeSpelling(REVIEWS_NATIVE)})(?: ?\\(\\d[\\d.,]*\\))?$`, "u");
interface Zone { from: number; to: number; found: boolean }
function zoneOf(page: ShopPage, name: string): Zone {
  const lines = page.lines, names = [page.heading ?? "", name].map(plain).filter((x) => x.length > 2), title = plain(page.title ?? "");
  let from = -1, best = 0;
  for (let i = 0; i < lines.length && i < 3000; i++) {
    const raw = lines[i] ?? "";
    if (raw.length > 300) continue;
    const l = plain(raw);
    if (l.length < 3) continue;
    const whole = names.some((x) => l === x || (x.length >= 8 && l.includes(x)) || (l.length >= 12 && l.length >= x.length * 0.6 && x.includes(l)));
    // The name with a price behind it is an advert or a card in a list.
    if (whole && !amounts(raw).length) { from = i; best = Number.POSITIVE_INFINITY; break; }
    if (title && l.length >= 8 && l.includes(" ") && l.length > best && ` ${title} `.includes(` ${l} `)) { from = i; best = l.length; }
  }
  const found = from >= 0;
  if (!found) from = 0;
  let to = lines.length, seen = false;
  for (let i = from + (found ? 1 : 0); i < lines.length; i++) {
    const l = lines[i] ?? "";
    if (seen && l.length <= 60 && (BESIDE.test(l) || REVIEWS.test(l) || NEXT_NATIVE.test(nativeSpelling(l)))) { to = i; break; }
    seen ||= aboutStock(l) || (/\d/.test(l) && amounts(l).length > 0);
  }
  return { from, to, found };
}

// ------------------------------------------------------------------ the prices people see

export interface Seen extends Money {
  line: number;
  /** Other words stand on its line that say nothing of a price: it may be of another thing ("Kettle Mini ₹979"). */
  named?: true;
}
const flat = (s: string): string => s.replace(/\s+/g, "");
const PERCENT = /(?<![\d.,])(\d{1,2})(?:[.,]\d)?\s?%/g;
const BARE = /^\d{1,3}(?:[.,]\d{2,3})+(?:[.,]\d{1,2})?$|^\d{2,7}$/;

/** "$24" with "99" on the next line, as shops draw small cents, is one amount. */
function joined(lines: readonly string[], from: number, to: number): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  const at = (i: number): string => (i < to ? nativeSpelling(lines[i] ?? "") : "");
  for (let i = from; i < to; i++) {
    const l = at(i), next = at(i + 1), after = at(i + 2);
    // "₹" alone, and its number below.
    if (/^(?:[$€£¥₹₩]|Rs\.?|INR)$/.test(l) && /^\d[\d.,]*$/.test(next)) {
      const cents = /^\d{2}$/.test(after) && !/[.,]\d{1,2}$/.test(next);
      out.push({ text: `${l}${next.replace(/[.,]$/, "")}${cents ? `.${after}` : ""}`, line: i }); i += cents ? 2 : 1; continue;
    }
    if (/^(?:[$€£₹]|Rs\.?)\s?\d{1,3}(?:[.,]\d{2,3})*[.,]?$/.test(l) && /^\d{2}$/.test(next)) { out.push({ text: `${l.replace(/[.,]$/, "")}.${next}`, line: i }); i++; continue; }
    out.push({ text: l.replace(/(\d)\s+([.,]\d)/g, "$1$2"), line: i });
  }
  return out;
}

/**
 * "₹46975% Off" is ₹469 and 75% off, written without a space between two elements. It is taken apart only when the old price beside it, or
 * the shop's own data, says how; otherwise the line's amount can't be read, and the page has a price Mini does not know.
 */
const TORN = /(?<sign>[₹$€£]|Rs\.?)\s?(?<digits>\d[\d.,]*\d)\s?%/gu;
function untear(rows: readonly { text: string; line: number }[], words: PageWords, stated: readonly number[]): { rows: { text: string; line: number }[]; torn: boolean } {
  let torn = false;
  const out = rows.map((r, i) => {
    if (!r.text.includes("%")) return r;
    const text = r.text.replace(TORN, (all, sign: string, digits: string, at: number) => {
      const near = rows.slice(Math.max(0, i - 3), i + 4).flatMap((x) => amounts(x === r ? r.text.slice(at + all.length) : x.text, words).map((m) => m.n)), fits: string[] = [];
      for (const cut of [2, 1]) {
        const head = digits.slice(0, -cut), off = Number(digits.slice(-cut)), n = /^\d{1,3}(?:[.,]\d{2,3})*(?:[.,]\d{2})?$|^\d+$/.test(head) ? amounts(`${sign}${head}`, words)[0]?.n : undefined;
        if (n !== undefined && off > 0 && (stated.includes(n) || near.some((high) => high > n && Math.abs((1 - n / high) * 100 - off) <= 1))) fits.push(`${sign}${head} ${off}%`);
      }
      if (fits.length === 1) return fits[0] ?? all;
      torn = true;
      return "%";
    });
    return text === r.text ? r : { ...r, text };
  });
  return { rows: out, torn };
}

/** An amount in the middle of a sentence is somebody writing about money, not the price: "£1,200 assumed credit limit" in small print. */
const PROSE = 10;
/** Prices looked at on one page. */
const SEEN_MAX = 400;
const sentence = (line: string): boolean => (line.match(/\p{L}[\p{L}\p{M}'’]*/gu)?.length ?? 0) >= PROSE;

const PRICE_WORDS = /\b(?:incl?|inclusive|excl?|of|all|tax(?:es)?|vat|gst|mwst|btw|tva|ttc|iva|inkl|usd|gbp|eur|inr|aud|cad|each|current|price|per|month|year|off|the|a|and|und|et|y|en|de|in|to|cart|add|bag)\b\.?/giu;
const TAX_WORDS = new RegExp(`(?<![\\p{L}\\p{M}])(?:${nativeSpelling(TAX_NATIVE)})(?![\\p{L}\\p{M}])`, "gu");
const namesThing = (line: string): boolean => (line.replace(/\d[\d.,]*/g, " ").replace(PRICE_WORDS, " ").replace(TAX_WORDS, " ").match(/[\p{L}\p{M}]{3,}/gu)?.length ?? 0) >= 2;

export interface Row { text: string; line: number }
/** Every price on these lines and what each one is, and the lines as they were read. `torn`: there is an amount that can't be read. */
export function pricesOn(page: ShopPage, words: PageWords, from = 0, to = page.lines.length, stated: readonly number[] = []): { seen: Seen[]; rows: Row[]; torn: boolean } {
  const { rows, torn } = untear(joined(page.lines, from, to), words, stated), struck = new Set((page.struck ?? []).slice(0, 200).map((x) => flat(nativeSpelling(x))));
  const out: Seen[] = rows.flatMap((r, i) => (/\d/.test(r.text) ? pricesIn(r.text, words, rows[i - 1]?.text ?? "").map((m): Seen => ({ ...m, ...(struck.has(flat(m.text)) && m.kind !== "save" ? { kind: "was" as const, soft: undefined } : {}), ...(m.kind === "plain" && namesThing(r.text) ? { named: true as const } : {}), line: r.line })).filter((m) => (m.kind !== "plain" && m.kind !== "now") || !sentence(r.text)) : [])).slice(0, SEEN_MAX);
  // "35% off" or "you save ₹700" beside two amounts says which of them is the old one, also when it has no sign ("6% · 1,000 · ₹943").
  for (const low of out) {
    if (low.kind !== "plain" && low.kind !== "now") continue;
    const near = (line: number) => Math.abs(line - low.line) <= 3, off = new Set<number>(), less = new Set(out.filter((x) => x.kind === "save" && near(x.line) && x.u === low.u).map((x) => x.n));
    for (const r of rows) if (near(r.line)) for (const m of r.text.matchAll(PERCENT)) off.add(Number(m[1]));
    const old = (high: number) => high > low.n && (less.has(Math.round((high - low.n) * 100) / 100) || [...off].some((p) => Math.abs((1 - low.n / high) * 100 - p) <= 1));
    for (const high of out) if (high !== low && (high.kind === "plain" || high.kind === "now") && high.u === low.u && !high.per && near(high.line) && old(high.n)) high.kind = "was";
    for (const r of rows) {
      if (!near(r.line) || !BARE.test(r.text)) continue;
      const n = amounts(`₹${r.text}`)[0]?.n;
      if (n !== undefined && old(n)) out.push({ n, u: low.u, kind: "was", text: r.text, from: 0, to: r.text.length, line: r.line });
    }
  }
  return { seen: out, rows, torn };
}

const key = (m: { n: number; u: string; per?: string }): string => `${m.n} ${m.u} ${m.per ?? ""}`;
const distinct = <T extends { n: number; u: string; per?: string }>(all: readonly T[]): T[] => { const got = new Map<string, T>(); for (const m of all) if (m.n > 0 && !got.has(key(m))) got.set(key(m), m); return [...got.values()]; };

/** The one price the page shows, or what it could be. */
function shown(seen: readonly Seen[]): { one: Seen | null; could: Seen[] } {
  const now = distinct(seen.filter((m) => m.kind === "now")), all = seen.filter((m) => m.kind === "plain"), bare = all.filter((m) => !m.named);
  // A price on its own, or called the price, comes before one that stands beside the name of something.
  const plainOnes = distinct(bare.length || now.length ? bare : all), both = distinct([...now, ...plainOnes]);
  if (both.length === 1) return { one: both[0] ?? null, could: both };
  if (both.length > 1) {
    const only = now.length === 1 ? now[0] : undefined;
    // Named the price, and the others are higher: an old price nobody marked.
    if (only && plainOnes.every((m) => key(m) === key(only) || (m.u === only.u && m.per === only.per && m.n > only.n))) return { one: only, could: both };
    return { one: null, could: both };
  }
  const soft = distinct(seen.filter((m) => m.kind === "was" && m.soft));
  if (soft.length) return soft.length === 1 ? { one: { ...(soft[0] as Seen), kind: "now" }, could: soft } : { one: null, could: soft };
  const from = distinct(seen.filter((m) => m.kind === "from"));
  return { one: from.length === 1 ? from[0] ?? null : null, could: from };
}

// ------------------------------------------------------------------ finding a picked price again

/** Which of a page's numbers the person pointed at, in a way that holds when the number changes. */
export interface Pick {
  kind: PriceKind;
  /** The line with its numbers taken out, the line above it, and which amount of the line it is. */
  shape: string; above: string; nth: number;
  u: string; per?: string;
}
const shapeOf = (line: string): string => plain(line.replace(/\d[\d.,'’\s]*/g, " 0 ")).slice(0, 120);
export function pickOf(page: ShopPage, m: Seen, all: readonly Seen[]): Pick {
  const nth = all.filter((x) => x.line === m.line && x.from < m.from).length;
  return { kind: m.kind, shape: shapeOf(page.lines[m.line] ?? ""), above: shapeOf(page.lines[m.line - 1] ?? ""), nth, u: m.u, ...(m.per ? { per: m.per } : {}) };
}
/** The number that stands where the person pointed. Null when that place is gone, or when more than one fits. */
export function findPicked(page: ShopPage, seen: readonly Seen[], pick: Pick): Seen | null {
  const like = seen.filter((m) => m.per === pick.per && m.n > 0), at = (m: Seen) => pickOf(page, m, seen);
  const same = like.filter((m) => { const p = at(m); return p.shape === pick.shape && p.nth === pick.nth; });
  for (const pool of [same.filter((m) => at(m).above === pick.above), same, like.filter((m) => m.kind === pick.kind)]) {
    const got = distinct(pool);
    if (got.length === 1) return got[0] ?? null;
    if (got.length > 1 && pool !== same) return null;
  }
  return null;
}

// ------------------------------------------------------------------ all of it

const cut = (s: string, max = 160): string => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

/** The words and the data of a page, ready to be read. `readShop` and `plansOn` (plans.ts) both start here. */
export interface ShopParts { page: ShopPage; words: PageWords; data: ShopData | null; name: string; zone: Zone; seen: Seen[]; rows: Row[]; torn: boolean }
export function shopParts(page: ShopPage, whole = false): ShopParts {
  const site = (() => { try { return new URL(page.url).hostname.replace(/^www\./, ""); } catch { return ""; } })();
  const thing = mainThing(thingsIn(page.data ?? []), page.url, `${page.heading ?? ""} ${page.title ?? ""}`), data = thing ? shopData(thing) : null;
  const stated = data?.offers.find((o) => o.u)?.u ?? data?.range?.u ?? (/^[A-Z]{3}$/.test(page.meta?.currency ?? "") ? page.meta?.currency : undefined);
  const currency = stated ?? saidMoney(page.lines) ?? localMoney(page.url, page.lang), words: PageWords = { site, ...(page.lang ? { lang: page.lang } : {}), ...(currency ? { currency } : {}) };
  const name = data?.name || page.heading || (page.title ?? "").split(/\s[|–—]\s/)[0] || site, zone = whole ? { from: 0, to: page.lines.length, found: true } : zoneOf(page, data?.name ?? "");
  return { page, words, data, name: cut(name), zone, ...pricesOn(page, words, zone.from, zone.to, data?.offers.flatMap((o) => (o.n !== undefined ? [o.n] : []))) };
}

/** The offer of the very size or colour in the page's address ("?variant=123"). */
function chosen(offers: readonly Offered[], url: string): Offered | undefined {
  if (offers.length < 2) return undefined;
  try {
    const here = new URL(url).searchParams;
    const hits = offers.filter((o) => { if (!o.url) return false; const q = [...new URL(o.url, url).searchParams]; return q.length > 0 && q.every(([k, v]) => here.get(k) === v); });
    return hits.length === 1 ? hits[0] : undefined;
  } catch { return undefined; }
}

function sizeRows(offers: readonly Offered[], seen: readonly { name: string; state: StockState; left?: number }[]): SizeRow[] {
  const rows = new Map<string, SizeRow>();
  for (const o of offers) if (o.name) {
    const id = o.name.toLowerCase(), had = rows.get(id);
    // Two sellers of one size: it is there when one of them has it.
    if (had) { if (o.stock && buyable(o.stock) && !buyable(had.stock)) rows.set(id, { ...had, stock: o.stock, ...(o.n !== undefined && o.u ? { n: o.n, u: o.u } : {}) }); continue; }
    rows.set(id, { name: o.name, stock: o.stock ?? "unknown", ...(o.n !== undefined && o.u ? { n: o.n, u: o.u } : {}) });
  }
  for (const s of seen) {
    const id = s.name.toLowerCase(), hits = [...rows.keys()].filter((k) => k === id || k.split(", ").includes(id)), row = hits.length === 1 ? rows.get(hits[0] ?? "") : undefined;
    if (hits.length > 1) continue;
    if (!row) { rows.set(id, { name: s.name, stock: s.state, ...(s.left ? { left: s.left } : {}) }); continue; }
    if (s.state === "unknown") continue;
    row.stock = row.stock === "unknown" ? s.state : buyable(row.stock) === buyable(s.state) ? (s.state === "low" ? "low" : row.stock) : "unknown";
    if (s.left && row.stock === "low") row.left = s.left;
  }
  return [...rows.values()].slice(0, 200);
}

/** Read a shop's page. With `pick`, the price is the number the person pointed at before, and nothing else. */
export function readShop(page: ShopPage, pick?: Pick): ShopReading {
  const parts = shopParts(page), { data, seen, zone, words } = parts;
  const offers = data?.offers ?? [], mine = chosen(offers, page.url), priced = (mine ? [mine] : offers).filter((o) => o.n !== undefined && o.u);
  const seenZone = seenStock(page.lines.slice(zone.from, zone.to)), drawn = (page.sizes ?? []).slice(0, 60);
  // A list where nothing can be chosen is not ready yet, not sold out.
  const marks = drawn.some((s) => !s.off) || (seenZone.said?.state === "out") ? drawn.filter((s) => isSize(s.name) && !seenZone.sizes.some((x) => x.name.toLowerCase() === s.name.toLowerCase())).map((s) => ({ name: s.name, state: s.off ? ("out" as const) : ("unknown" as const) })) : [];
  const sizes = sizeRows(offers, [...seenZone.sizes, ...marks]);

  const stocks = (mine ? [mine] : offers).flatMap((o) => (o.stock ? [o.stock] : []));
  const stated: StockState | undefined = stocks.find((s) => s === "in") ?? stocks.find(buyable) ?? stocks.find((s) => s === "preorder") ?? stocks[0] ?? dataStock(page.meta?.stock);
  let stock = settleStock(stated, seenZone);
  // Only the sizes say it: sold out in all of them is sold out.
  if (stock.state === "unknown" && !stated && sizes.length) { const some = sizes.some((s) => buyable(s.stock)); if (some || sizes.every((s) => s.stock === "out")) stock = { state: some ? "in" : "out" }; }

  const view = shown(seen);
  if (parts.torn) view.one = null;
  const quoteOf = (m: Seen) => cut(page.lines[m.line] ?? "");
  const asPrice = (m: Seen, source: Price["source"], kind: PriceKind = m.kind === "plain" ? "now" : m.kind): Price => ({ n: m.n, u: m.u, ...(m.per ? { per: m.per } : {}), kind, source, quote: quoteOf(m) });
  const fromData = (o: { n?: number; u?: string; per?: string }): Price => ({ n: o.n as number, u: o.u as string, ...(o.per ? { per: o.per } : {}), kind: "now", source: "data" });
  const metaN = page.meta?.price && words.currency ? amounts(`${words.currency} ${page.meta.price}`, { ...words, lang: "en" })[0] : undefined;
  const values = distinct(priced.map((o) => ({ n: o.n as number, u: o.u as string, ...(o.per ? { per: o.per } : {}) }))), single = values.length === 1 ? values[0] : !values.length && !data?.range && metaN && metaN.n > 0 ? { n: metaN.n, u: metaN.u } : undefined;
  // "₹943" for 942.50: the page rounds.
  const fits = (m: { n: number; u: string }, v: { n: number; u: string }) => m.u === v.u && (m.n === v.n || (Number.isInteger(m.n) && Math.abs(m.n - v.n) < 1));

  let price: Price | null = null, why: Unsure | undefined;
  if (pick) {
    const m = findPicked(page, seen, pick);
    if (m && m.u === pick.u) price = asPrice(m, single && fits(m, single) ? "both" : "page"); else why = m ? "currency" : "none";
  } else if (single) {
    const hit = seen.find((m) => (m.kind === "now" || m.kind === "plain" || m.kind === "from" || (m.kind === "was" && m.soft)) && fits(m, single));
    const onlySoft = hit?.kind === "was" && view.one && !fits(view.one, single);
    if (hit && !onlySoft) price = asPrice(hit, "both", "now");
    else if (!view.could.length) price = fromData(single);
    else if (view.one && view.one.u !== single.u) why = "currency";
    // Its data still has the old price, which the page shows as the old one: the page is right.
    else if (view.one && seen.some((m) => m.kind === "was" && fits(m, single))) price = asPrice(view.one, "page");
    else why = "differs";
  } else if (values.length > 1) {
    const one = view.one;
    if (one && one.kind !== "from" && values.some((v) => fits(one, v))) price = asPrice(one, "both"); else why = "sizes";
  } else if (data?.range) {
    const { lo, hi, u } = data.range, one = view.one;
    if (one && one.kind !== "from" && one.u === u && one.n >= lo - 1 && one.n <= hi + 1) price = asPrice(one, "both"); else why = "sizes";
  } else if (view.one) price = asPrice(view.one, "page"); else why = view.could.length ? (view.could[0]?.kind === "from" ? "sizes" : "several") : "none";

  const below = (kind: PriceKind) => { const got = distinct(seen.filter((m) => m.kind === kind)); return got.length === 1 && (!price || (got[0]?.u === price.u && (got[0]?.n ?? 0) < price.n)) ? got[0]?.n : undefined; };
  const olds = price ? distinct(seen.filter((m) => m.kind === "was" && m.u === price?.u && m.n > (price?.n ?? 0))) : [];
  const was = price ? (olds.length === 1 ? olds[0]?.n : undefined) ?? (mine ?? (offers.length === 1 ? offers[0] : undefined))?.was : undefined;
  const member = below("member") ?? (offers.length === 1 ? offers[0]?.member : undefined), coupon = below("coupon");

  const choices: Choice[] = [];
  if (!price || pick) {
    const add = (c: Choice) => { if (choices.length < 8 && !choices.some((x) => key(x) === key(c) && x.size === c.size)) choices.push(c); };
    if (why === "sizes" && offers.some((o) => o.name && o.n !== undefined)) for (const o of offers) { if (o.name && o.n !== undefined) add({ ...fromData(o), size: o.name }); }
    else {
      for (const kinds of [["now"], ["plain"], ["from"], ["was"], ["member", "coupon"]] as PriceKind[][]) for (const m of seen) if (kinds.includes(m.kind) && m.n > 0 && (m.kind !== "was" || m.soft)) add({ ...asPrice(m, "page", m.kind), pick: pickOf(page, m, seen) });
      if (single && why !== "none") add(fromData(single));
    }
  }
  return {
    name: parts.name, price, ...(price ? {} : { why: why ?? "none" }), choices,
    ...(was !== undefined && price && was > price.n ? { was } : {}), ...(member !== undefined ? { member } : {}), ...(coupon !== undefined ? { coupon } : {}), stock, sizes,
  };
}
