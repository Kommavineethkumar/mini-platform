// The person's words as something Mini can check. What can be read off the page is ("when it says Sold out", "when anything changes"):
// that costs nothing, sends nothing anywhere and gives the same answer twice. Everything else is for a model (core/meaning.ts). Pure.
//
// Prices and stock have a file of their own (core/shop.ts). A reader of dates adds its own kind to `Rule`, a pattern to PATTERNS and a case to `judge`.
import { postsWord } from "../posts/words";
import { figureChange, meaningfulChanges, noiseKey, wordCount } from "../../core/lookAgain";
import { foldLetters, IN_WORD } from "../../core/letters";
import { askIn } from "./askWords";
import { clean, cut } from "./page";
import { judgeShop, readShopRule, shopNow, shopRuleOf, shopRuleWords } from "./shop";
import type { PriceNews, Reading, Rule } from "./types";

export const QUOTE_MAX = 200, LINES_TOLD = 6;

/** Words in quotes, in the ways they are written: “ ”, „ “, « », » «, ‹ ›, 「 」, and a pair of single ones that are no apostrophe. */
const QUOTED = /["“”„«»‹›「『]\s*(?<a>[^"“”„«»‹›「」『』]{1,120}?)\s*["“”«»‹›」』]|(?<![\p{L}\p{M}\p{N}])['‘‚]\s*(?<b>[^'‘’‚]{1,120}?)(?<!\s)['’‘](?![\p{Script=Latin}\p{N}])/u;
/** The words in quotes, and what stands before and behind them. */
export function quotedIn(s: string): { words: string; before: string; after: string } | null {
  const m = QUOTED.exec(s), words = m?.groups?.a ?? m?.groups?.b;
  return m && words ? { words, before: s.slice(0, m.index).trim(), after: s.slice(m.index + m[0].length).trim() } : null;
}
const SAYS = "(?:says?|shows?|mentions?|contains?|includes?|reads?|has the words?|displays?)";
/** "tell me when", "let me know if", "notify me once": what comes before what is asked for. */
const LEAD = /^(?:please\s+)?(?:(?:tell|notify|alert|ping|remind|inform)\s+me|let\s+me\s+know|notify|watch(?:\s+for)?)?\s*(?:when(?:ever)?|if|once|as soon as|that)?\s*/i;
const PAGE = "(?:it|this|(?:this|the)\\s+(?:web\\s*)?(?:page|site|website)|the text)";
const CHANGE = new RegExp(`^(?:(?:${PAGE}|anything|something|any\\s*thing(?:\\s+on\\s+${PAGE})?)\\s+(?:changes?|updates?|is\\s+(?:updated|changed)|is\\s+new|gets?\\s+updated)|any\\s+(?:changes?|updates?)|changes?|updates?|something\\s+new)(?:\\s+(?:on|to|here)(?:\\s+${PAGE})?)?$`, "i");
const DETAIL = "(?:(?:a|an|the|any)\\s+)?(?:times?|dates?\\s+and\\s+times?|gates?|platforms?|status(?:es)?|opening\\s+hours|details?)";
const DETAILS = new RegExp(`^${DETAIL}(?:(?:\\s*,\\s*(?:or\\s+|and\\s+)?|\\s+(?:or|and)\\s+)${DETAIL})*\\s+changes?$`, "i");
const POST = "(?:(?:blog|news|forum|job)\\s+)?(?:posts?|articles?|stories|story|entry|entries|episodes?|videos?|jobs?|vacanc(?:y|ies)|openings?|roles?|releases?|items?|listings?|news)";
/** "new posts", "there is a new job", "something new is posted". */
const POSTS = new RegExp(`^(?:(?:there(?:['’]s|\\s+is|\\s+are)|(?:it|they|${PAGE})\\s+(?:has|have|posts?|publishes|lists?|adds?))\\s+)?(?:(?:a|any|some)\\s+)?new\\s+${POST}(?:\\s+(?:is|are|gets?)\\s+(?:posted|published|added|listed|out|up|here))?(?:\\s+(?:here|on\\s+${PAGE}))?$|^(?:something|anything)(?:\\s+new)?\\s+is\\s+(?:posted|published)(?:\\s+(?:here|on\\s+${PAGE}))?$`, "i");
const PATTERNS: readonly { re: RegExp; not?: true }[] = [
  { re: new RegExp(`^(?:${PAGE}\\s+)?(?:no\\s+longer|doesn['’]?t|does\\s+not|stops?)\\s+(?:say|show|mention|contain|include|read|display)(?:s|ing)?\\s+(.+)$`, "i"), not: true },
  { re: new RegExp(`^(?:${PAGE}\\s+)?${SAYS}\\s+(.+)$`, "i") },
];
const GONE = /^(?:(?:is|are)\s+)?(?:gone|removed|no\s+longer\s+there|not\s+there(?:\s+any\s*more)?|disappears?|goes\s+away)$/i;
const THERE = /^(?:appears?|shows\s+up|is\s+(?:there|on\s+(?:it|the\s+page|this\s+page))|comes\s+up)$/i;

/** Whether it waits for something to happen, again and again, and not for something to be so. */
export const goesOn = (rule: Rule): rule is Extract<Rule, { kind: "change" | "details" | "posts" }> => rule.kind === "change" || rule.kind === "details" || rule.kind === "posts";

/** What the words come to: read as English first, then as the other languages Mini knows the wordings of (core/askWords.ts). */
export const ruleOf = (ask: string): Rule => ruleIn(ask, false);
/** "If it goes under 20" names no money: only on a page that sells something is that a price. The form offers it as one there. */
export const priceMeant = (ask: string): Extract<Rule, { kind: "price" }> | null => { const r = ruleIn(ask, true); return r.kind === "price" && r.below !== undefined ? r : null; };
function ruleIn(ask: string, sells: boolean): Rule {
  const said = clean(ask).replace(/[\s.!?।॥۔؟]+$/, ""), rule = englishRule(said, sells);
  return rule.kind === "meaning" ? askIn(said, quotedIn(said), { question: /[?؟]\s*$/.test(ask), sells }) ?? rule : rule;
}
/** Without quotes only a short, plain phrase is taken as words to look for; the rest is for a reader. */
function englishRule(said: string, sells: boolean): Rule {
  const core = said.replace(LEAD, "").trim();
  if (!core || CHANGE.test(core)) return { kind: "change" };
  if (DETAILS.test(core)) return { kind: "details" };
  if (POSTS.test(core)) return { kind: "posts" };
  const shop = shopRuleOf(core, sells);
  if (shop) return shop;
  const quoted = quotedIn(core);
  if (quoted) {
    // "says “Sold out”", "“Sold out” disappears": only the words, and what is to become of them.
    const { words, before, after } = quoted;
    if (!before && GONE.test(after)) return { kind: "says", words, not: true };
    if (!before && (!after || THERE.test(after))) return { kind: "says", words };
    for (const p of PATTERNS) if (!after && p.re.test(`${before} x`)) return { kind: "says", words, ...(p.not ? { not: true as const } : {}) };
    return { kind: "meaning" };
  }
  for (const p of PATTERNS) {
    const words = p.re.exec(core)?.[1]?.trim();
    // "says tickets are on sale": the page may put it in other words. "says Sold out" is what it says.
    if (words && plainWords(words)) return { kind: "says", words, ...(p.not ? { not: true as const } : {}) };
  }
  return { kind: "meaning" };
}
const VAGUE = /\b(?:is|are|was|were|be|been|will|has|have|had|that|which|who|or|and|any|some|something|anything|new|more|less|than|under|over|below|above|about|like|if|when|a|an|the|my|our|your)\b/i;
const plainWords = (s: string): boolean => s.length <= 60 && s.split(/\s+/).length <= 4 && !VAGUE.test(s);

/** What Mini will do, in a sentence, so the person can put it right before the first check. */
export function ruleWords(rule: Rule, ask = "", part = false): string {
  const page = part ? "the part you picked" : "the page";
  if (rule.kind === "change") return part ? "Tells you when the part you picked changes. The rest of the page does not count." : "Tells you when something on the page changes. Dates and counters do not count.";
  if (rule.kind === "posts" && !part) return `Tells you when there are new ${postsWord(ask)}. Goes by the site’s own feed, or by the list on the page.`;
  if (rule.kind === "posts") return "Tells you when there is something new in the part you picked.";
  if (rule.kind === "details") return `Tells you when a time, a gate or a status ${part ? "in the part you picked" : "on the page"} changes.`;
  if (rule.kind === "says") return rule.not ? `Tells you when ${page} no longer says “${rule.words}”.` : `Tells you when ${page} says “${rule.words}”.`;
  if (rule.kind === "price" || rule.kind === "stock") return shopRuleWords(rule);
  if (rule.kind === "answer") return `Brings you “${cut(clean(ask), 120)}” from ${page}, ${rule.speak === "each" ? "every time" : "when it is different"}.`;
  return `Reads ${page} for “${cut(clean(ask), 120)}”, with your AI service.`;
}

export function readRule(raw: unknown): Rule | null {
  const r = raw as { kind?: unknown; words?: unknown; not?: unknown; speak?: unknown } | null;
  if (r?.kind === "answer") return { kind: "answer", speak: r.speak === "each" ? "each" : "different" };
  if (r?.kind === "change" || r?.kind === "details" || r?.kind === "posts" || r?.kind === "meaning") return { kind: r.kind };
  const shop = r && readShopRule(r as Record<string, unknown>);
  if (shop) return shop;
  const words = r?.kind === "says" && typeof r.words === "string" ? cut(clean(r.words), 120) : "";
  return words ? { kind: "says", words, ...(r?.not === true ? { not: true as const } : {}) } : null;
}

// ------------------------------------------------------------------ looking for words

/** Letters as they are compared (core/letters.ts), with one kind of quote, dash and space. */
export const same = (s: string): string => foldLetters(s).replace(/[‘’‚‛′`´]/g, "'").replace(/[“”„«»″]/g, '"').replace(/[‐-―−]/g, "-").replace(/\s+/g, " ").trim();
const LETTER = new RegExp(IN_WORD, "u"), DENSE = /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/;

/** Whether `words` stand in `text` (both through `same`) as whole words: "sale" is not in "wholesale". */
function stands(text: string, words: string): boolean {
  if (!words) return false;
  for (let i = text.indexOf(words); i >= 0; i = text.indexOf(words, i + 1)) {
    const before = text[i - 1] ?? " ", after = text[i + words.length] ?? " ", first = words[0] ?? "", last = words[words.length - 1] ?? "";
    if ((!LETTER.test(before) || !LETTER.test(first) || DENSE.test(first)) && (!LETTER.test(after) || !LETTER.test(last) || DENSE.test(last))) return true;
  }
  return false;
}

/** The line the words stand on, or the line they begin on when they run over two. Null when they are not there. */
export function lineWith(lines: readonly string[], words: string): string | null {
  const want = same(words);
  let prev = "", prevLine = "";
  for (const line of lines) {
    const here = same(line);
    if (stands(here, want)) return around(line, words);
    if (prev && stands(`${prev} ${here}`, want)) return cut(`${prevLine.slice(-80)} ${line}`.trim(), QUOTE_MAX);
    prev = here.slice(-200); prevLine = line;
  }
  return null;
}
/** A long line cut to the part with the words in it. */
function around(line: string, words: string): string {
  if (line.length <= QUOTE_MAX) return line;
  const at = line.toLowerCase().indexOf(words.toLowerCase());
  const from = at > 60 ? line.indexOf(" ", at - 60) + 1 : 0;
  return `${from ? "…" : ""}${cut(line.slice(from), QUOTE_MAX - 1)}`;
}

// ------------------------------------------------------------------ what is different

export interface Diff {
  /** Lines worth a look: new ones, gone ones, and ones whose figure changed (in `added` as they are now, in `gone` as they were). */
  added: string[];
  gone: string[];
  /** Whether any of it is a change by itself ("something changed"), not only a word on a button. */
  worth: boolean;
  /** The line to show for it. */
  quote?: string;
}

function without(lines: readonly string[], others: readonly string[]): string[] {
  const left = new Map<string, number>();
  for (const l of others) left.set(l, (left.get(l) ?? 0) + 1);
  return lines.filter((l) => { const n = left.get(l) ?? 0; if (n) left.set(l, n - 1); return !n; });
}
/** A line of figures and time words alone ("12:04", "3 minutes ago"): nothing without a line to compare it with. An amount is something. */
const bare = (l: string): boolean => wordCount(noiseKey(l)) === 0 && !/[\p{Sc}%]/u.test(l);

export function diffLines(before: readonly string[], now: readonly string[]): Diff {
  let added = without(now, before), gone = without(before, now);
  if (!added.length && !gone.length) return { added, gone, worth: false };
  // The same line with another time, date or counter in it is the same line.
  const byKey = new Map<string, string[]>();
  for (const l of gone) { const k = noiseKey(l), list = byKey.get(k); if (list) list.push(l); else byKey.set(k, [l]); }
  const quietNow = new Set<number>(), quietWas = new Map<string, number>();
  added.forEach((l, i) => {
    const was = byKey.get(noiseKey(l))?.shift();
    if (was !== undefined && !figureChange(was, l)) { quietNow.add(i); quietWas.set(was, (quietWas.get(was) ?? 0) + 1); }
  });
  added = added.filter((l, i) => !quietNow.has(i) && !bare(l));
  gone = gone.filter((l) => { const n = quietWas.get(l) ?? 0; if (n) { quietWas.set(l, n - 1); return false; } return !bare(l); });
  const entries = meaningfulChanges(before.join("\n\n"), now.join("\n\n")).entries;
  const first = entries.find((e) => e.kind !== "removed") ?? entries[0];
  if (first) return { added, gone, worth: true, quote: cut(first.text, QUOTE_MAX) };
  const swap = shortSwap(before, now, added, gone);
  return { added, gone, worth: swap !== undefined, ...(swap ? { quote: cut(swap, QUOTE_MAX) } : {}) };
}
/** A short line says little alone, but one that stands exactly where another stood is news: "Sold out" is now "Buy tickets". */
function shortSwap(before: readonly string[], now: readonly string[], added: readonly string[], gone: readonly string[]): string | undefined {
  // The same words with another figure are a counter, or a price that its own rule watches.
  const keys = new Set(gone.map(noiseKey)), came = new Set(added.filter((l) => !keys.has(noiseKey(l)))), went = new Set(gone);
  if (!came.size || !went.size) return undefined;
  // The clock beside it may have moved on: it is the same place.
  const place = (lines: readonly string[], i: number) => `${noiseKey(lines[i - 1] ?? "")}\n${noiseKey(lines[i + 1] ?? "")}`;
  const places = new Set(before.flatMap((l, i) => (went.has(l) ? [place(before, i)] : [])));
  return now.find((l, i) => came.has(l) && places.has(place(now, i)));
}
/** A few of them, short, to keep with a check or an event. */
export const told = (lines: readonly string[]): string[] => lines.slice(0, LINES_TOLD).map((l) => cut(l, QUOTE_MAX));

// ------------------------------------------------------------------ the verdict

/** Whether what was asked for holds now. `fresh`: something new on the page makes it so, even if it held before. */
export interface Verdict {
  met: boolean | null;
  fresh?: boolean;
  quote?: string;
  price?: PriceNews;
  /** So unlikely that a second look decides. */
  doubt?: true;
}

/** The rules that need no model. `diff` is absent at the first check. */
export function judge(rule: Exclude<Rule, { kind: "meaning" | "answer" }>, now: Reading, diff: Diff | undefined): Verdict {
  if (goesOn(rule)) return diff?.worth ? { met: true, fresh: true, ...(diff.quote ? { quote: diff.quote } : {}) } : { met: false };
  if (rule.kind !== "says") { const shop = shopNow(now, rule); return shop.problem ? { met: null } : judgeShop(rule, shop); }
  const line = lineWith([...now.lines, ...now.extra], rule.words) ?? (!now.part && now.title && lineWith([now.title], rule.words));
  if (rule.not) return line ? { met: false } : { met: true };
  return line ? { met: true, quote: line } : { met: false };
}
