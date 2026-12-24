// What the setup form says back while a person writes what to look for: what is on the page now, what Mini cannot do, and words that
// would work better. Pure, and by the watcher's own rules (core/rule.ts), so the form never promises what a check would not find.
//
// What is asked for is read in the languages of core/askWords.ts. The hints themselves are in English, as all of Mini is.
import { clean } from "./page";
import { goesOn, judge, lineWith, priceMeant, ruleOf } from "./rule";
import { BACK_IN_STOCK, isShopRule, PRICE_DROPS, priceWords, readShopText, sells, shopNow, shopRuleName, targetAsk, targetFor, type ShopRule } from "./shop";
import { choicesOf, chooseWords } from "./priceChoice";
import type { Choice } from "../../shop/core/read";
import { NEW_POSTS, newWords } from "../posts/words";
import type { Reading, Rule, ShopState } from "./types";

/** What the form needs of a page: its own lines, in memory only. */
export type PageNow = Pick<Reading, "title" | "lines" | "extra"> & Partial<Pick<Reading, "url" | "data" | "shop">> & { /** The posts it lists, when it lists any: how many, and the newest by name. */ posts?: PostsNow };
export interface PostsNow { n: number; newest: string[] }

export interface Hint {
  /**
   * new: from here on. there and away: the words are on the page now, or not, and Mini waits for the other. already: what is asked for
   * is so now. reader: only a model can tell. cannot: Mini cannot do this. unfinished: the quotes are still empty.
   * choose: the page has several prices, and the person says which one they mean.
   */
  kind: "new" | "there" | "away" | "already" | "reader" | "cannot" | "unfinished" | "choose";
  text: string;
  /** The page's own line it goes by. Text from the page: draw it as text. */
  quote?: string;
  /** Sentences that would work, or work better. Pressed, one takes the place of what was typed. */
  better: string[];
  /** With `choose`. */
  choices?: Choice[];
}

export const ANY_CHANGE = "When anything changes";
/** The start of a sentence with words to look for: the cursor goes between the quotes. */
export const SAYS_START = "When it says “”";
export const saysAsk = (words: string): string => `When it says “${words}”`;
export const goneAsk = (words: string): string => `When “${words}” is gone`;

/** Words that say "not now" on a page: when one of them goes, what the person waits for has most likely happened. */
const NOT_NOW = ["Sold out", "Out of stock", "Currently unavailable", "Not available", "Unavailable", "Coming soon", "Fully booked", "No appointments", "Registration closed", "Applications closed", "Join the waitlist",
  "Ausverkauft", "Ausgebucht", "Nicht verfügbar", "Nicht lieferbar", "Demnächst", "Épuisé", "Complet", "Rupture de stock", "Indisponible", "Agotado", "Agotadas", "No disponible", "Próximamente", "Esaurito", "Non disponibile", "Prossimamente",
  "Esgotado", "Indisponível", "Em breve", "Uitverkocht", "Niet beschikbaar", "Binnenkort", "स्टॉक में नहीं", "स्टॉक में नहीं है", "उपलब्ध नहीं", "उपलब्ध नहीं है", "आउट ऑफ स्टॉक", "जल्द आ रहा है", "विक्री संपली", "उपलब्ध नाही", "স্টক শেষ", "স্টকে নেই", "শীঘ্রই আসছে",
  "விற்றுத் தீர்ந்தது", "கையிருப்பில் இல்லை", "விரைவில்", "స్టాక్ లేదు", "అందుబాటులో లేదు", "త్వరలో", "સ્ટોકમાં નથી", "ઉપલબ્ધ નથી"] as const;
/** What a page usually says once a thing has happened. First match wins. */
const USUAL: readonly [RegExp, string][] = [
  [/\b(?:tickets?|sale|presale)\b/i, "Buy tickets"],
  [/\b(?:stock|available|availability|restock\w*|buy)\b/i, "Add to cart"],
  [/\b(?:regist\w*|sign[- ]?ups?|enrol\w*|admissions?)\b/i, "Register"],
  [/\b(?:appl(?:y|ications?)|jobs?|hiring|vacanc\w+)\b/i, "Apply now"],
  [/\b(?:book(?:ing)?s?|appointments?|reserv\w*|slots?|tables?)\b/i, "Book now"],
  [/\b(?:download\w*|releas\w*|version|launch\w*)\b/i, "Download"],
];
/** Something to do, not something to look for: "buy it when…", "email Sam if…". */
const DO = /^(?:please\s+)?(?:can you\s+|could you\s+)?(?:auto(?:matically)?\s+)?(?:buy|purchase|order|book|reserve|get me|pay|bid|sign\s+(?:me\s+)?(?:up|in)|log\s+(?:me\s+)?in|register me|apply for|send|email|text|call|message|post|reply|click|press|fill|submit|cancel|add)\b/i;
/** The same in other languages. In German or Spanish it comes first; in Hindi, Bengali or Tamil last ("… to kharid lo"). */
const DO_FIRST = /^(?:bitte\s+|por favor\s+)?(?:kauf(?:e|en)?|bestell(?:e|en)?|buch(?:e|en)|reservier(?:e|en)|ach[eè]te(?:z)?|commande(?:z)?|r[eé]serve(?:z)?|c[oó]mpra(?:lo|la|me)?|compre|reserva|p[ií]de(?:lo|la|me)|ordina(?:lo|la|mi)?|prenota(?:lo|mi)?|koop|bestel|boek|reserveer)(?!\p{L})/iu;
const DO_LAST = /\s(?:(?:तो|तब|to|toh|tab)\s+)?(?:(?:खरीद|ख़रीद|kharid|khareed)\s+(?:लो|लेना|दो|देना|लीजिए|lo|lena|do|dena|lijiye)|(?:बुक|ऑर्डर|book|order)\s+(?:कर|kar)\s*(?:दो|देना|दीजिए|लो|लेना|do|dena|dijiye|lo|lena)|(?:புக்|ஆர்டர்|book|order)\s+(?:பண்ணு|பண்ணிடு|பண்ணுங்க|செய்|செய்யவும்)|வாங்கிடு|வாங்கிவிடு|(?:কিনে|বুক করে|অর্ডার করে)\s+(?:দাও|নাও|দিও|নিও|দিন|নিন))\s*$/iu;
const WHEN_ELSE = /(?<!\p{L})(?:wenn|sobald|falls|quand|lorsque?|d[eè]s que|si|cuando|en cuanto|quando|appena|se|assim que|als|zodra|wanneer)\s.+$/iu;
const WHEN = /\b(?:when(?:ever)?|if|once|as soon as)\s+(.+)$/i;

/** Up to two of the page's own "not now" words, as they stand on it. */
export function waitingWords(page: PageNow | null | undefined): string[] {
  if (!page) return [];
  const lines = [...page.lines, ...page.extra], found: string[] = [];
  for (const words of NOT_NOW) {
    if (found.length >= 2) break;
    if (found.some((f) => f.toLowerCase().includes(words.toLowerCase()))) continue;
    // A sentence that happens to hold the words ("our shop is not available in…") is not a label.
    const line = lineWith(lines.filter((l) => l.length <= 60), words);
    if (line) found.push(words);
  }
  return found;
}

/** What to start from in an empty form: what this page itself suggests, then the plain ways to ask. */
export function starters(page: PageNow | null | undefined): string[] {
  const shop = shopAsks(page);
  return [ANY_CHANGE, ...(page?.posts && page.posts.n > 1 && !shop.length ? [NEW_POSTS] : []), ...shop, ...(shop.includes(BACK_IN_STOCK) ? [] : waitingWords(page).map(goneAsk))];
}

const shopText = (page: PageNow) => ({ ...page, url: page.url ?? "" });
/** On a page that sells one thing: back in stock while it is out, else a target below what it costs now, and any lower price. */
function shopAsks(page: PageNow | null | undefined): string[] {
  if (!page) return [];
  const shop = readShopText(shopText(page));
  if (!sells(shop)) return [];
  // Tickets and appointments are "sold out" too, and never "back in stock": without a price the page's own words are the better ones.
  if (shopNow(shopText(page), { kind: "stock" }).out) return shop.price || shop.sizes.length ? [BACK_IN_STOCK] : [];
  const target = shop.price && targetFor(shop.price.n);
  return shop.price ? [...(target ? [targetAsk({ n: target, u: shop.price.u })] : []), PRICE_DROPS] : [];
}
/** A price or stock, by the watcher's own reading of the page. */
function shopHint(rule: ShopRule, page: PageNow, held: ShopState): Hint {
  const now = shopNow(shopText(page), rule, held), costs = now.price ? priceWords(now.price) : "";
  if (rule.kind === "stock") {
    const size = rule.size ? ` in size ${rule.size}` : "";
    if (now.problem) return { kind: "away", text: `The page doesn’t say whether it can be bought${size}. Mini looks again at each check, and says so if it can’t tell.`, better: betterAsks("", page) };
    return now.out ? { kind: "there", text: `It can’t be bought${size} now. Mini tells you when it can.`, better: [] } : { kind: "already", text: `It can be bought${size} now, so there is nothing to wait for.`, better: [...(rule.size ? [] : sizesOut(page)), ...starters(page)].filter((s) => s !== BACK_IN_STOCK && s !== ANY_CHANGE).slice(0, 3) };
  }
  if (now.problem === "other_money") return { kind: "cannot", text: `This page shows its price in other money: ${costs}.`, better: shopAsks(page) };
  const read = now.problem && !held.pick && !held.size ? readShopText(shopText(page)) : null, choices = read ? choicesOf(read) : [];
  if (read && choices.length) return { kind: "choose", text: chooseWords(read), better: [], choices };
  if (now.problem) return { kind: "away", text: "Mini doesn’t see one clear price on the page. It looks again at each check, and says so if it can’t tell.", better: betterAsks("", page) };
  if (!costs || now.out) return { kind: "there", text: `It can’t be bought now${costs ? `, at ${costs}` : ""}. Mini waits until it can, and goes by the price then.`, better: [BACK_IN_STOCK] };
  if (rule.below !== undefined) return now.price && now.price.n <= rule.below
    ? { kind: "already", text: `It costs ${costs} now, so there is nothing to wait for.`, better: shopAsks(page) }
    : { kind: "there", text: `It costs ${costs} now. Mini tells you when it’s ${shopRuleName(rule)}.`, better: [] };
  return { kind: "there", text: `It costs ${costs} now. Mini tells you when ${rule.any ? "that changes" : rule.by ? `it’s ${rule.by}% less` : "it’s less"}.`, better: [] };
}

/** Sold out in one size only: that is most likely the one that is meant. */
const sizesOut = (page: PageNow): string[] => readShopText(shopText(page)).sizes.filter((s) => s.stock === "out").slice(0, 2).map((s) => `When size ${s.name.replace(/^size\s+/i, "")} is back in stock`);

/** New posts: what the page lists now, so that the person sees which ones Mini goes by. */
function postsHint(ask: string, page: PageNow | null | undefined): Hint {
  const newest = page?.posts?.newest[0];
  if (newest) return { kind: "new", text: `Mini tells you of ${newWords({ n: 2 }, ask).replace("2 ", "")} here from now on. The newest is:`, quote: newest, better: [] };
  return { kind: "new", text: `Mini tells you when there are ${newWords({ n: 2 }, ask).replace("2 ", "")} here.`, better: [] };
}

/** Better ways to ask for the same thing: words that are on the page now and would go, then the words such pages use, then any change. */
export function betterAsks(ask: string, page: PageNow | null | undefined): string[] {
  const said = clean(ask), out = waitingWords(page).map(goneAsk);
  const usual = USUAL.find(([re]) => re.test(said))?.[1];
  if (usual && !(page && lineWith([...page.lines, ...page.extra], usual))) out.push(saysAsk(usual));
  // One or two plain words by themselves: "tickets" was most likely meant as words to look for.
  const amount = page ? priceMeant(said) : null, costs = page && amount?.below !== undefined ? readShopText(shopText(page)) : null;
  if (costs && amount?.below !== undefined && sells(costs)) out.unshift(targetAsk({ n: amount.below, ...(amount.u ?? costs.price?.u ? { u: amount.u ?? costs.price?.u } : {}) }));
  const bare = said.replace(/[.!?“”"]+/g, "").trim();
  if (bare && bare.split(/\s+/).length <= 2 && !DO.test(bare)) out.unshift(saysAsk(bare));
  return [...new Set([...out, ANY_CHANGE])].filter((s) => s !== said).slice(0, 3);
}

/** An act the person asked for, and what is left to look for without it. Null when it is something to look for. */
export function actIn(ask: string): { rest: string | null } | null {
  const said = clean(ask).replace(/[.!।]+$/, "");
  if (DO_FIRST.test(said) && !/^["“”„«]/.test(said)) return { rest: WHEN_ELSE.exec(said)?.[0].trim() ?? null };
  if (DO_LAST.test(said)) return { rest: said.replace(DO_LAST, "").trim() || null };
  if (!DO.test(said) || /^["“”„«]/.test(said)) return null;
  const rest = WHEN.exec(said)?.[1]?.trim();
  return { rest: rest ? `When ${rest}` : null };
}

/** What the words come to on this page, now. `page` is absent while it is read, or when it could not be. */
export function hintFor(ask: string, page: PageNow | null | undefined, rule: Rule = ruleOf(ask), held: ShopState = {}): Hint {
  if (/["“”„«]\s*["”»]/.test(ask)) return { kind: "unfinished", text: "Type the words between the quotes, as they stand on the page.", better: [] };
  const act = actIn(ask);
  if (act) return { kind: "cannot", text: "Mini can look and tell you. It can’t buy, book or send anything for you.", better: [...(act.rest ? [act.rest] : []), ...betterAsks(act.rest ?? ask, page)].filter((s, i, a) => a.indexOf(s) === i).slice(0, 3) };
  if (rule.kind === "posts") return postsHint(ask, page);
  if (goesOn(rule)) return { kind: "new", text: page ? "Mini can read this page. It tells you what is new from now on." : "Mini tells you what is new from now on.", better: [] };
  if (rule.kind === "answer" || rule.kind === "meaning") return { kind: "reader", text: "Mini has to understand the page to tell this.", better: betterAsks(ask, page) };
  if (isShopRule(rule)) return page ? shopHint(rule, page, held) : { kind: "away", text: `Mini tells you when ${rule.kind === "stock" ? `it can be bought${rule.size ? ` in size ${rule.size}` : ""}` : rule.below !== undefined ? `it costs ${shopRuleName(rule)}` : rule.any ? "the price changes" : "the price drops"}.`, better: [] };
  if (!page) return { kind: rule.not ? "there" : "away", text: rule.not ? `Mini tells you when “${rule.words}” is gone.` : `Mini tells you when “${rule.words}” appears.`, better: [] };
  const now = judge(rule, { title: page.title, lines: page.lines, extra: page.extra, url: "", data: [], password: false, via: "fetch" }, undefined);
  if (rule.not) {
    const line = lineWith([...page.lines, ...page.extra], rule.words) ?? undefined;
    return now.met
      ? { kind: "already", text: `“${rule.words}” isn’t on the page now, so there is nothing to wait for.`, better: [saysAsk(rule.words), ANY_CHANGE] }
      : { kind: "there", text: "It’s on the page now. Mini tells you when it’s gone.", ...(line ? { quote: line } : {}), better: [] };
  }
  return now.met
    ? { kind: "already", text: "The page says this already. Mini would tell you the next time, after it has gone.", ...(now.quote ? { quote: now.quote } : {}), better: [goneAsk(rule.words), ANY_CHANGE] }
    : { kind: "away", text: "Not on the page now. Mini tells you when it appears.", better: [] };
}
