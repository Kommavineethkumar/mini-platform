// What the setup form says back while a person writes what to look for: what is on the page now, what Mini cannot do, and words that
// would work better. Pure, and by the watcher's own rules (core/rule.ts), so the form never promises what a check would not find.
//
// The hints read English only, like `ruleOf`. In any other language words in quotes work, and nothing here is said about them.
import { clean } from "./page";
import { judge, lineWith, ruleOf } from "./rule";
import { shopAsks, shopHint } from "./priceAsk";
import { isShopRule } from "./shop";
import type { Reading, Rule, ShopState } from "./types";
import type { Choice } from "../../shop/core/read";

/** What the form needs of a page: its own lines, in memory only. */
export type PageNow = Pick<Reading, "title" | "lines" | "extra"> & Partial<Pick<Reading, "url" | "data" | "shop">>;

export interface Hint {
  /**
   * new: from here on. there and away: the words are on the page now, or not, and Mini waits for the other. already: what is asked for
   * is so now. reader: only a model can tell. cannot: Mini cannot do this. unfinished: the quotes are still empty.
   * choose: the page has several prices, and only the person knows which one they mean.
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
const NOT_NOW = ["Sold out", "Out of stock", "Currently unavailable", "Not available", "Unavailable", "Coming soon", "Fully booked", "No appointments", "Registration closed", "Applications closed", "Join the waitlist"] as const;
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
export const starters = (page: PageNow | null | undefined): string[] => { const shop = shopAsks(page); return [ANY_CHANGE, ...(shop.length ? shop : waitingWords(page).map(goneAsk))]; };

/** Better ways to ask for the same thing: words that are on the page now and would go, then the words such pages use, then any change. */
export function betterAsks(ask: string, page: PageNow | null | undefined): string[] {
  const said = clean(ask), shop = shopAsks(page), out = shop.length ? shop : waitingWords(page).map(goneAsk);
  const usual = USUAL.find(([re]) => re.test(said))?.[1];
  if (usual && !shop.length && !(page && lineWith([...page.lines, ...page.extra], usual))) out.push(saysAsk(usual));
  // One or two plain words by themselves: "tickets" was most likely meant as words to look for.
  const bare = said.replace(/[.!?“”"]+/g, "").trim();
  if (bare && bare.split(/\s+/).length <= 2 && !DO.test(bare)) out.unshift(saysAsk(bare));
  return [...new Set([...out, ANY_CHANGE])].filter((s) => s !== said).slice(0, 3);
}

/** An act the person asked for, and what is left to look for without it. Null when it is something to look for. */
export function actIn(ask: string): { rest: string | null } | null {
  const said = clean(ask);
  if (!DO.test(said) || /^["“”„«]/.test(said)) return null;
  const rest = WHEN.exec(said)?.[1]?.trim();
  return { rest: rest ? `When ${rest}` : null };
}

/** What the words come to on this page, now. `page` is absent while it is read, or when it could not be. */
export function hintFor(ask: string, page: PageNow | null | undefined, rule: Rule = ruleOf(ask), held: ShopState = {}): Hint {
  if (/["“”„«]\s*["”»]/.test(ask)) return { kind: "unfinished", text: "Type the words between the quotes, as they stand on the page.", better: [] };
  const act = actIn(ask);
  if (act) return { kind: "cannot", text: "Mini can look and tell you. It can’t buy, book or send anything for you.", better: [...(act.rest ? [act.rest] : []), ...betterAsks(act.rest ?? ask, page)].filter((s, i, a) => a.indexOf(s) === i).slice(0, 3) };
  if (rule.kind === "change") return { kind: "new", text: page ? "Mini can read this page. It tells you what is new from now on." : "Mini tells you what is new from now on.", better: [] };
  if (rule.kind === "meaning") return { kind: "reader", text: "Mini has to understand the page to tell this.", better: betterAsks(ask, page) };
  if (isShopRule(rule)) return shopHint(rule, page, held, [saysAsk("Add to cart"), ANY_CHANGE]);
  if (!page) return { kind: rule.not ? "there" : "away", text: rule.not ? `Mini tells you when “${rule.words}” is gone.` : `Mini tells you when “${rule.words}” appears.`, better: [] };
  const now = judge(rule, { ...page, url: "", data: [], password: false, via: "fetch" }, undefined);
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
