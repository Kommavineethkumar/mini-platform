// The public page that says what a subscription costs, linked to a bill, and what a look at it means. Pure.
//
// The page is compared with itself: the plan the person has, at the price it had then, against the same plan now. What they really pay
// may differ from the page (an older price, tax, another country), so the page never says what the bill costs. Nothing here changes a
// bill; it only says that there is something to decide. A wrong match is worse than none, so whatever is not certain counts as not found.
import { currencyOf, isCurrency } from "@mini/types/currencies";
import { isDay, type Unit } from "./days";

/** One price a page shows, as the Browser reads it (docs/design/shop-prices.md, "Plans"). The words are the page's own: they are shown as text and never followed. */
export interface PlanPrice {
  /** What the plan is called there; empty on a page with one price and no name. */
  plan: string;
  /** In the smallest parts of `currency`. */
  amount: number; currency: string;
  /** The page says only "$", so whose dollars it means is a guess. */
  guessed?: true;
  every: number; unit: Unit;
  /** For each person who uses it. */
  each?: true;
  /** Only for the first months, or for new customers: never what a running subscription costs. */
  intro?: true;
  /** What the page says about tax, when it says it. */
  tax?: "with" | "without";
}

/** Why a page could not be read, or why the plan was not found on it. */
export type Trouble = "unread" | "gone" | "currency";
export interface PricePage {
  url: string;
  /** The plan the person has, at the price that needs no answer any more. */
  mine?: PlanPrice;
  /** Other prices that stood under the same name, for as often: a plan paid another way, or a page that names none. None of them is a new price. */
  beside?: number[];
  /** Another price for it, since the day it was first seen. `sure`: the day a second look saw it too, from when on it is told. */
  now?: { amount: number; since: string; sure?: string };
  /** The prices to choose from, while the person has not said which is theirs. */
  choices?: PlanPrice[];
  /** None of the prices is theirs: the page stays as a link. */
  none?: true;
  /** The last day the page was read. */
  read?: string;
  trouble?: { why: Trouble; since: string };
}
/** What one look at the page found. */
export type Look = { prices: readonly PlanPrice[] } | { failed: true };

const URL_MAX = 2000, PLAN_MAX = 80, CHOICES_MAX = 12, BESIDE_MAX = 40;
/** A plan rarely costs five times as much overnight; a price read wrongly often does. */
const FAR = 5;

// ---------------------------------------------------------------- the address

const TRACKING = /^(utm_.+|gclid|fbclid|msclkid|mc_[ce]id|igshid|ref_src)$/i;
const PRIVATE = /^(sid|sso|sig|signature|jwt|auth|pass|pwd|password|otp|state|ticket|email|.*(token|session|secret|api_?key|access_?key).*)$/i;
const LOCAL = /(^|\.)(localhost|local|internal|lan|home|test|invalid|onion|arpa)$/;
export const NOT_PUBLIC = "Bills can only look at a public web page, one that starts with https://.";
export const SIGNED_IN = "That address looks like it belongs to a signed-in page. Open the public price page and copy its address.";

/** An address a person gave, tidied, or what to tell them. Only a public page: nobody is signed in there, and it is nobody's own network. */
export function pageAddress(raw: string): { url: string } | { help: string } {
  const typed = raw.trim(), text = /^[a-z][a-z0-9+.-]*:/i.test(typed) && !/^[^/:]+:\d+/.test(typed) ? typed : `https://${typed}`;
  let u: URL;
  try { u = new URL(text); } catch { return { help: "Paste the address of the page, like https://example.com/pricing." }; }
  if (u.username || u.password) return { help: SIGNED_IN };
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  // A name that ends in letters after a dot: an address made of numbers may be anything on the person's own network.
  if (u.protocol !== "https:" || u.port || !/^([^.]+\.)+(\p{L}{2,}|xn--[a-z0-9-]+)$/u.test(host) || LOCAL.test(host)) return { help: NOT_PUBLIC };
  const kept: string[] = [];
  for (const part of u.search.replace(/^\?/, "").split("&").filter(Boolean)) {
    const name = part.split("=")[0] ?? "";
    if (PRIVATE.test(name)) return { help: SIGNED_IN };
    if (!TRACKING.test(name)) kept.push(part);
  }
  const url = `https://${host}${u.pathname}${kept.length ? `?${kept.join("&")}` : ""}`;
  return url.length > URL_MAX ? { help: "That address is too long to keep." } : { url };
}
const NUMBERED = /\d(?:[-_.]?\d){7,}/;
/** The page a bill was added from, only to open it again: any web address, without a password, a session, a long number or tracking in it. Null when it is none. */
export function webPage(raw: unknown): string | null {
  let u: URL;
  try { u = new URL(typeof raw === "string" ? raw.trim() : ""); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || !u.hostname || u.username || u.password) return null;
  const kept = u.search.replace(/^\?/, "").split("&").filter((part) => { const name = part.split("=")[0] ?? ""; return part && !PRIVATE.test(name) && !TRACKING.test(name); });
  // A long number is an account, a customer or an order: the address ends before it.
  const steps = u.pathname.split("/"), at = steps.findIndex((s) => NUMBERED.test(s)), path = at < 0 ? u.pathname : `${steps.slice(0, at).join("/")}/`, asks = at < 0 ? kept.filter((part) => !NUMBERED.test(part)) : [];
  const url = `${u.origin}${path}${asks.length ? `?${asks.join("&")}` : ""}`;
  return url.length > URL_MAX ? null : url;
}
/** "music.example", as a person names a site. */
export const siteOf = (url: string): string => url.replace(/^https?:\/\//, "").replace(/[/?].*$/, "").replace(/^www\./, "");

// ---------------------------------------------------------------- what is stored

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const EVERY: Record<Unit, number> = { day: 365, week: 104, month: 60, year: 10 };
const isMinor = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

/** A price as it may be used here, or null. A page can say anything: a name is one short line without marks that turn text around. */
export function readPrice(v: unknown): PlanPrice | null {
  if (!isObj(v) || !isMinor(v.amount) || !isCurrency(v.currency)) return null;
  const unit = v.unit as Unit, every = v.every;
  if (!Object.hasOwn(EVERY, String(unit)) || typeof every !== "number" || !Number.isInteger(every) || every < 1 || every > EVERY[unit]) return null;
  const plan = (typeof v.plan === "string" ? v.plan : "").replace(/[\p{Cf}\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, PLAN_MAX).trim();
  return { plan, amount: v.amount, currency: v.currency, ...(v.guessed === true ? { guessed: true } : {}), every, unit, ...(v.each === true ? { each: true } : {}), ...(v.intro === true ? { intro: true } : {}), ...(v.tax === "with" || v.tax === "without" ? { tax: v.tax } : {}) };
}
export function readPage(v: unknown): PricePage | null {
  if (!isObj(v) || typeof v.url !== "string") return null;
  const at = pageAddress(v.url);
  if ("help" in at) return null;
  const mine = readPrice(v.mine), { now, trouble } = v, beside = (Array.isArray(v.beside) ? v.beside : []).filter(isMinor).slice(0, BESIDE_MAX), choices = (Array.isArray(v.choices) ? v.choices : []).flatMap((c) => readPrice(c) ?? []).slice(0, CHOICES_MAX);
  return {
    url: at.url, ...(mine ? { mine } : {}), ...(mine && beside.length ? { beside } : {}),
    ...(mine && isObj(now) && isMinor(now.amount) && isDay(now.since) ? { now: { amount: now.amount, since: now.since, ...(isDay(now.sure) ? { sure: now.sure } : {}) } } : {}),
    ...(!mine && choices.length ? { choices } : {}), ...(!mine && v.none === true ? { none: true as const } : {}), ...(isDay(v.read) ? { read: v.read } : {}),
    ...(isObj(trouble) && isDay(trouble.since) && (trouble.why === "unread" || trouble.why === "gone" || trouble.why === "currency") ? { trouble: { why: trouble.why, since: trouble.since } } : {}),
  };
}

// ---------------------------------------------------------------- what a look means

/** What the bill costs, to find it among the prices: its amount in the smallest parts of its own currency. */
export interface Costs { amount: number; currency: string; every: number; unit: Unit }

/** Twelve months are a year and seven days a week: the same rhythm said two ways. */
const rhythm = (p: { every: number; unit: Unit }): string => (p.unit === "year" ? `m${p.every * 12}` : p.unit === "month" ? `m${p.every}` : `d${p.every * (p.unit === "week" ? 7 : 1)}`);
export const samePlace = (a: { currency: string; every: number; unit: Unit }, b: { currency: string; every: number; unit: Unit }): boolean => a.currency === b.currency && rhythm(a) === rhythm(b);
export const fits = (p: PlanPrice, c: Costs): boolean => samePlace(p, c) && p.amount === c.amount;
const named = (p: PlanPrice): string => p.plan.normalize("NFKC").toLowerCase();

/** Prices that can be somebody's: none for the first months only, each once. */
const real = (prices: readonly PlanPrice[]): PlanPrice[] => {
  const seen = new Set<string>();
  return prices.flatMap((p) => { const ok = readPrice(p); if (!ok || ok.intro) return []; const key = priceKey(ok); if (seen.has(key)) return []; seen.add(key); return [ok]; });
};
/** Says which of the choices is meant. */
export const priceKey = (p: PlanPrice): string => [named(p), p.currency, rhythm(p), p.amount, p.tax ?? ""].join("|");

/** A bare "$" is most likely the dollar the person pays in; without one it stays the US dollar the Browser took it for. */
export function inTheirs<P extends { currency: string; guessed?: true }>(p: P, code: string): P {
  const theirs = currencyOf(code);
  return p.guessed && p.currency !== code && theirs.symbol.endsWith("$") && theirs.digits === currencyOf(p.currency).digits ? { ...p, currency: code } : p;
}
const asPaid = (prices: readonly PlanPrice[], code: string): PlanPrice[] => prices.map((p) => inTheirs(p, code));
const sameName = (mine: PlanPrice, prices: readonly PlanPrice[]): PlanPrice[] => prices.filter((p) => samePlace(p, mine) && named(p) === named(mine));
const besideOf = (mine: PlanPrice, prices: readonly PlanPrice[]): Pick<PricePage, "beside"> => {
  const beside = [...new Set(sameName(mine, prices).map((p) => p.amount))].filter((a) => a !== mine.amount).slice(0, BESIDE_MAX);
  return beside.length ? { beside } : {};
};

/** What the same plan costs on the page now. */
function find(mine: PlanPrice, beside: readonly number[], prices: readonly PlanPrice[]): { amount: number } | { why: Trouble } {
  const here = prices.filter((p) => samePlace(p, mine));
  if (!here.length) return { why: prices.length && !prices.some((p) => p.currency === mine.currency) ? "currency" : "gone" };
  // A page that says now that tax comes on top shows another kind of number.
  const same = sameName(mine, here).filter((p) => (!p.tax || !mine.tax || p.tax === mine.tax)), amounts = new Set(same.map((p) => p.amount));
  if (amounts.has(mine.amount)) return { amount: mine.amount };
  // Those beside it are known. Only when each of them is still there is the one that is new the person's; else it may be any of them.
  if (beside.some((a) => !amounts.has(a))) return { why: "gone" };
  const fresh = [...amounts].filter((a) => !beside.includes(a)), [amount] = fresh;
  if (fresh.length !== 1 || amount === undefined || amount > mine.amount * FAR || amount * FAR < mine.amount) return { why: "gone" };
  return { amount };
}

const without = <K extends keyof PricePage>(p: PricePage, ...keys: K[]): PricePage => { const next = { ...p }; for (const k of keys) delete next[k]; return next; };
const troubled = (p: PricePage, why: Trouble, today: string): PricePage => ({ ...p, trouble: { why, since: p.trouble?.why === why ? p.trouble.since : today } });

/** The page after a look at it. `soon`: the decision cannot wait for a second look. */
export function looked(p: PricePage, look: Look, costs: Costs, today: string, soon = false): PricePage {
  if ("failed" in look) return troubled(p, "unread", today);
  const prices = asPaid(real(look.prices), p.mine?.guessed ? p.mine.currency : costs.currency), read = { ...p, read: today };
  if (p.none) return without(read, "trouble");
  if (!p.mine) {
    if (!prices.length) return troubled(without(read, "choices"), "gone", today);
    const at = prices.filter((x) => fits(x, costs)), [only] = at;
    if (only && at.length === 1) return without({ ...read, mine: only, ...besideOf(only, prices) }, "choices", "trouble");
    // Those with the bill's own rhythm and currency first.
    return without({ ...read, choices: [...prices].sort((a, b) => Number(samePlace(b, costs)) - Number(samePlace(a, costs))).slice(0, CHOICES_MAX) }, "trouble");
  }
  const found = find(p.mine, p.beside ?? [], prices);
  // What was seen before stays: a page that is hard to read today does not take a known change away.
  if ("why" in found) return troubled(read, found.why, today);
  if (found.amount === p.mine.amount) return without({ ...without(read, "beside"), ...besideOf(p.mine, prices) }, "now", "trouble");
  const was = p.now?.amount === found.amount ? p.now : undefined, sure = was?.sure ?? (was || soon ? today : undefined);
  return without({ ...read, now: { amount: found.amount, since: was?.since ?? today, ...(sure ? { sure } : {}) } }, "trouble");
}

/** The person says which price is theirs. Null when it is not among the choices any more. */
export function choose(p: PricePage, key: string): PricePage | null {
  const mine = p.choices?.find((c) => priceKey(c) === key);
  return mine ? without({ ...without(p, "beside"), mine, ...besideOf(mine, p.choices ?? []) }, "choices", "none", "now", "trouble") : null;
}
export const chooseNone = (p: PricePage): PricePage => without({ ...p, none: true }, "choices", "mine", "beside", "now", "trouble");
/** Asks again which price is theirs, at the next look. */
export const chooseAgain = (p: PricePage): PricePage => ({ url: p.url });
/** The new price was answered, by taking it or by saying that one's own stays: it is what the next look is compared with. */
export const answered = (p: PricePage): PricePage => (p.mine && p.now ? without({ ...p, mine: { ...p.mine, amount: p.now.amount } }, "now") : p);

// ---------------------------------------------------------------- what is said

export interface PriceOut { key: string; plan: string; amount: number; currency: string; every: number; unit: Unit; tax?: "with" | "without"; guessed?: true; each?: true }
/** `waiting`: not looked at yet. `choose`: the person says which price is theirs. `same`, `changed`: against the last known price. */
export type PageState = "waiting" | "choose" | "same" | "changed" | "none";
export interface PageOut {
  url: string; site: string; state: PageState;
  mine?: PriceOut;
  /** `was` and `amount` are the page's own, in `currency`. `yours`: the old price is what the bill costs, so the new one can be taken as it is. */
  change?: { was: number; amount: number; currency: string; since: string; yours: boolean };
  choices?: PriceOut[];
  read?: string;
  trouble?: { why: Trouble; since: string };
}
const decimal = (minor: number, code: string): number => minor / 10 ** currencyOf(code).digits;
const priceOut = (p: PlanPrice): PriceOut => ({ key: priceKey(p), plan: p.plan, amount: decimal(p.amount, p.currency), currency: p.currency, every: p.every, unit: p.unit, ...(p.tax ? { tax: p.tax } : {}), ...(p.guessed ? { guessed: true } : {}), ...(p.each ? { each: true } : {}) });

export function pageOut(p: PricePage, costs: Costs): PageOut {
  const { mine, now } = p, change = mine && now?.sure ? { was: decimal(mine.amount, mine.currency), amount: decimal(now.amount, mine.currency), currency: mine.currency, since: now.since, yours: fits(mine, costs) } : undefined;
  return {
    url: p.url, site: siteOf(p.url), state: change ? "changed" : mine ? "same" : p.none ? "none" : p.choices ? "choose" : "waiting",
    ...(mine ? { mine: priceOut(mine) } : {}), ...(change ? { change } : {}), ...(!mine && p.choices ? { choices: p.choices.map(priceOut) } : {}), ...(p.read ? { read: p.read } : {}), ...(p.trouble ? { trouble: p.trouble } : {}),
  };
}
