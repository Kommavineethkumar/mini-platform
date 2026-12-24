// What the setup form says about a price or stock while a person writes: what the thing costs and whether it can be bought now, which of
// several prices is meant, and sentences to start from. By the watcher's own reading (core/shop.ts), so it never promises what a check
// would not find. Pure.
import type { Choice, ShopReading } from "../../shop/core/read";
import type { Hint, PageNow } from "./ask";
import { BACK_IN_STOCK, PRICE_DROPS, judgeShop, priceWords, readShopText, sells, shopNow, shopRuleName, targetAsk, targetFor, type ShopRule } from "./shop";
import type { ShopState } from "./types";

export const CHOICES_SHOWN = 6;

const read = new WeakMap<PageNow, ShopReading>();
/** The page as a shop's, or null when it sells nothing. Read once for each page, since the form asks at every key. */
export function shopOf(page: PageNow | null | undefined): ShopReading | null {
  if (!page?.url) return null;
  let r = read.get(page);
  if (!r) { r = readShopText({ ...page, url: page.url }); read.set(page, r); }
  return sells(r) ? r : null;
}

/** What a shop's page suggests: to wait until it is back, or for a lower price, with an amount to start from. */
export function shopAsks(page: PageNow | null | undefined): string[] {
  const shop = shopOf(page), price = shop?.price, target = price && targetFor(price.n);
  if (!shop) return [];
  const lower = [...(price || shop.choices.length ? [PRICE_DROPS] : []), ...(price && target ? [targetAsk({ n: target, u: price.u })] : [])];
  return shop.stock.state === "out" ? [BACK_IN_STOCK, ...lower.slice(0, 1)] : lower;
}
/** The amount at the end of a sentence, to be typed over: where it begins and ends. */
export function amountIn(ask: string): [number, number] | null {
  const m = /^When it costs \D*?(\d[\d.,]*)/.exec(ask);
  return m?.[1] ? [m[0].length - m[1].length, m[0].length] : null;
}

const waitWords = (rule: ShopRule): string => (rule.kind === "stock" ? `when it can be bought${rule.size ? ` in size ${rule.size}` : ""}` : rule.below !== undefined ? `when it costs ${shopRuleName(rule)}` : rule.any ? "when the price changes" : rule.by ? `when it is ${rule.by}% cheaper` : "when it gets cheaper");

/** `plain`: sentences for a page that says nothing of a price or stock. */
export function shopHint(rule: ShopRule, page: PageNow | null | undefined, held: ShopState, plain: string[]): Hint {
  const wait = `Mini tells you ${waitWords(rule)}.`;
  if (!page?.url) return { kind: "away", text: wait, better: [] };
  const text = { ...page, url: page.url }, now = shopNow(text, rule, held), all = shopOf(page) ?? readShopText(text), p = now.price, cost = p && priceWords(p);
  const cannot = (says: string, better: string[]): Hint => ({ kind: "cannot", text: says, better });

  if (rule.kind === "stock") {
    const size = rule.size, sizes = all.sizes.map((s) => s.name);
    if (now.problem && size && sizes.length) return cannot(`Mini doesn’t find size ${size} on this page. It sees ${sizes.slice(0, CHOICES_SHOWN).join(", ")}${sizes.length > CHOICES_SHOWN ? " and others" : ""}.`, [BACK_IN_STOCK]);
    if (now.problem) return cannot("The page doesn’t say whether it can be bought.", plain);
    if (now.out) return { kind: "there", text: `${size ? `Size ${size} is` : "It’s"} sold out now. ${wait}`, better: [] };
    // Sold out in one size only: that is most likely the one that is meant.
    const gone = size ? [] : all.sizes.filter((s) => s.stock === "out").slice(0, 2).map((s) => `When size ${s.name.replace(/^size\s+/i, "")} is back in stock`);
    return { kind: "already", text: `${size ? `Size ${size}` : "It"} can be bought now, so there is nothing to wait for.`, better: [...gone, ...(all.price ? [PRICE_DROPS] : [])] };
  }

  if (now.problem === "no_price") {
    if (!all.choices.length) return cannot("Mini finds no price on this page.", plain);
    return { kind: "choose", text: all.why === "sizes" ? "The price depends on which one you want. Choose it:" : "There is more than one price here. Choose yours:", better: [], choices: all.choices.slice(0, CHOICES_SHOWN) };
  }
  if (now.problem) return cannot(cost ? `This shop’s price is ${cost}. Write your amount in the same currency.` : "This shop’s price is in another currency.", p ? [targetAsk({ n: targetFor(p.n) ?? p.n, u: p.u })] : []);
  if (!p) return { kind: "away", text: `It’s sold out and shows no price now. ${wait}`, better: [BACK_IN_STOCK] };
  const { met } = judgeShop(rule, now, held), lower = targetFor(p.n);
  if (met && rule.below !== undefined) return { kind: "already", text: `It costs ${cost} already, so there is nothing to wait for.`, better: [...(lower ? [targetAsk({ n: lower, u: p.u })] : []), PRICE_DROPS] };
  return { kind: "away", text: `It costs ${cost} now${now.out ? " and is sold out" : ""}. ${wait}`, better: now.out ? [BACK_IN_STOCK] : [] };
}

/** What a price to choose is of: its size, or the page's own words beside it. Those are the page's: draw them as text. */
export function choiceOf(c: Choice): string {
  if (c.size) return c.size;
  const beside = (c.quote ?? "").replace(/(?:\p{Sc}|\bRs\.?)\s?\d[\d.,]*|\d[\d.,]*\s?\p{Sc}/u, " ").replace(/\s+/g, " ").replace(/^[\s:,–—-]+|[\s:,–—-]+$/g, "");
  return beside.length > 1 ? beside : "";
}
