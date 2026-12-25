// What a person asks to be told of, in other languages than English, and in two at once ("price 1000 se kam ho to batao"). Pure, and no
// model. The words are in core/askLanguages.ts; docs/design/watch-languages.md says which languages, and how sure each is.
//
// The order of words differs too much for one pattern: a verb stands first, last or in two parts. So a sentence is taken as a set of known
// words. Each word has to be known, or nothing is said: "when the blue one is back" is for a reader, not a watch on any stock. Where
// two languages read a sentence in two ways, or one of them says that it is something else, nothing is said either.
import { foldLetters } from "../../core/letters";
import { isSize } from "../../shop/core/stock";
import { ASK_LANGUAGES, type AskPart, type AskWords, MIXED, MONEY_WORDS, PERCENT_BEFORE, PERCENT_WORDS, TIMES_WORDS } from "./askLanguages";
import { isCurrency } from "../../core/compareValues";
import { cut } from "./page";
import { type ShopRule, typedNumber } from "./shop";
import type { Rule } from "./types";

const AMOUNT = "#", PERCENT = "%", QUOTE = "”", SIZE = "§";
const HOLDS = /[^\p{L}\p{M}\p{N}#%”§]+/gu;
/** A sentence, or a phrase of the lists, as it is compared: words apart by one space, without accents, dots or dashes. */
const folded = (s: string): string => foldLetters(s).replace(/ß/g, "ss");
/** Tamil doubles the letter that the next word begins with: "எனக்குச் சொல்", "எனக்குத் தெரிவி". */
const JOINED = /(?<=[\u0b80-\u0bff]{2})[கசதப]்(?=\s|$)/gu;
const plainly = (s: string): string => folded(s).replace(HOLDS, " ").trim().replace(/\s+/g, " ").replace(JOINED, "");
const PHRASE_MAX = 5;
const either = (words: string): string => words.split("|").map((w) => folded(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")).sort((a, b) => b.length - a.length).join("|");
/** A short or a Latin word has to end where it ends; to one of another script an ending may be joined. */
const ended = (words: string): string => {
  const all = words.split("|"), loose = all.filter((w) => folded(w).length > 2 && !/[a-z₹$€£¥৳]/i.test(w)), whole = all.filter((w) => !loose.includes(w));
  return [loose.length ? either(loose.join("|")) : "", whole.length ? `(?:${either(whole.join("|"))})(?![\\p{L}\\p{M}])` : ""].filter(Boolean).join("|");
};

const NUMBER = String.raw`\d{1,3}(?:[ .,'’]\d{2,3})+(?:[.,]\d{1,2})?(?!\d)|\d+(?:[.,]\d{1,2})?(?!\d)`;
const ALL_MONEY = MONEY_WORDS.map(([, w]) => w).join("|"), ALL_TIMES = TIMES_WORDS.map(([, w]) => w).join("|");
const MONEY = new RegExp(`(?:(?<![\\p{L}\\p{M}])(?<s1>${either(ALL_MONEY)})\\s?\\.?\\s*)?(?<![\\d.,])(?<n>${NUMBER})(?:\\s*(?<x>${ended(ALL_TIMES)}))?(?:\\s*(?<s2>${ended(ALL_MONEY)}))?(?:\\s*\\/-)?`, "gu");
const PERCENTS = new RegExp(`(?<![\\p{L}\\p{M}])(?:${either(PERCENT_BEFORE)})\\s*(\\d{1,2})(?![\\d.,])|(?<![\\d.,])(\\d{1,2})\\s*(?:${ended(PERCENT_WORDS)})`, "gu");
/** "1 करोड़ 20 लाख", "1 lakh 20 hazaar": one amount in two parts. */
const TWO_PARTS = new RegExp(`(?<![\\d.,])(\\d{1,3}(?:\\.\\d{1,2})?)\\s*(${either(ALL_TIMES)})\\s+(\\d{1,2}(?:\\.\\d{1,2})?)\\s*(${ended(ALL_TIMES)})`, "gu");
const wordFor = <T>(list: readonly (readonly [T, string])[], said: string): T | undefined => list.find(([, w]) => w.split("|").some((x) => folded(x) === said.replace(/\s+/g, " ")))?.[0];

interface Book { exact: Map<string, AskPart>; open: { start: string; words: number; part: AskPart }[]; sizes: RegExp[] }
const books = new Map<string, Book>();
function bookOf(lang: string, words: AskWords): Book {
  const had = books.get(lang);
  if (had) return had;
  const exact = new Map<string, AskPart>(), open: Book["open"] = [];
  const parts = Object.keys(words) as AskPart[];
  for (const part of parts) for (const list of [words[part], MIXED[part] ?? ""]) for (const phrase of list.split("|")) {
    const key = plainly(phrase.replace(/\*$/, ""));
    if (!key) continue;
    if (phrase.endsWith("*")) open.push({ start: key, words: key.split(" ").length, part });
    else if (!exact.has(key)) exact.set(key, part);
  }
  const names = either([words.size, MIXED.size].filter(Boolean).join("|")), EDGE = String.raw`(?<![\p{L}\p{M}\p{N}])`, END = String.raw`(?![\p{L}\p{M}\p{N}])`, NAME = String.raw`[\p{L}\p{N}][\p{L}\p{N}.,/]{0,7}`;
  // "size 42", and "42 size" as most Indian languages say it.
  const book = { exact, open, sizes: [new RegExp(`${EDGE}(?:${names})\\s*:?\\s*["“”„»«]?(?<z>${NAME})${END}["“”»«]?`, "u"), new RegExp(`${EDGE}["“”„»«]?(?<z>${NAME})["“”»«]?\\s+(?:${names})${END}`, "u")] };
  books.set(lang, book);
  return book;
}

/** The parts of a sentence in one language, or null when it holds a word that the language's lists do not. */
function partsOf(text: string, book: Book): AskPart[] | null {
  // "or less" is said of an amount. Without one, "or falls" is the second half of "rises or falls".
  const tokens = text.split(" ").filter(Boolean), amount = tokens.includes(AMOUNT), out: AskPart[] = [];
  for (let i = 0; i < tokens.length;) {
    let took = 0;
    for (let n = Math.min(PHRASE_MAX, tokens.length - i); n > 0 && !took; n--) {
      const phrase = tokens.slice(i, i + n).join(" "), part = book.exact.get(phrase) ?? book.open.find((o) => o.words === n && phrase.startsWith(o.start))?.part;
      if (part && (amount || part !== "less")) { out.push(part); took = n; }
    }
    if (!took && /^[#%”§]$/.test(tokens[i] ?? "")) took = 1;
    if (!took) return null;
    i += took;
  }
  return out;
}

interface Found { /** The page sells something, so an amount is a price. */ sells: boolean; quote?: string; amount?: { n: number; u: string; money: boolean }; percent?: number; size?: string }
/** "other": the sentence is understood, and it is none of what a watch can wait for. */
function meantBy(parts: readonly AskPart[], text: string, found: Found): Rule | "other" {
  const has = (p: AskPart) => parts.includes(p), count = (p: AskPart) => parts.filter((x) => x === p).length, only = (...allowed: AskPart[]) => parts.every((p) => p === "fill" || p === "thing" || p === "again" || allowed.includes(p));
  const amounts = text.split(AMOUNT).length - 1, shop = (rule: ShopRule): Rule => rule;
  if (found.quote !== undefined) {
    // "“Sold out” is not gone" turns itself round: it is left to a reader.
    if (!only("says", "not", "gone", "back", "change") || amounts || (has("not") && (has("gone") || has("change")))) return "other";
    return { kind: "says", words: cut(found.quote, 120), ...(has("not") || has("gone") || has("change") ? { not: true as const } : {}) };
  }
  // "Under 750 goes" is one verb with "is gone" in several Indian languages.
  if (has("not") || (has("gone") && !(amounts && has("under"))) || has("says") || has("by") || has("over") || amounts > 1 || count("under") > 1) return "other";
  if (has("moves")) return !amounts && found.percent === undefined && only("moves", "price", "change", "rise", "drop", "or", "some") ? shop({ kind: "price", any: true }) : "other";
  // "Whether it goes up or down" is any move of the price, and up alone is nothing to wait for.
  if (has("rise")) return has("price") && (has("drop") || has("cheap")) && found.percent === undefined && !amounts && only("price", "rise", "drop", "cheap", "or", "change", "some") ? shop({ kind: "price", any: true }) : "other";
  const lower = has("drop") || has("cheap");
  // "Wieder in 42": a number of clothes or shoes, when nothing says money.
  if (amounts && found.amount && !found.amount.money && !found.size && found.amount.n >= 15 && found.amount.n <= 60 && (has("again") || has("stock")) && only("again", "stock")) return shop({ kind: "stock", size: String(found.amount.n) });
  if (amounts) {
    const m = found.amount, under = has("under") || has("less");
    if (!m || found.size || has("change") || has("owner") || has("rise") || has("detail") || has("percent") || has("some") || has("or") || found.percent !== undefined) return "other";
    // "The price drops by 200": from what, only a page can say. An amount without a word for money or price may be a temperature.
    if ((!under && lower) || !(found.sells || m.money || has("price") || has("cheap") || (under && has("stock")))) return "other";
    return shop({ kind: "price", below: m.n, ...(m.u ? { u: m.u } : {}) });
  }
  if (has("under") || has("less")) return "other";
  if (lower) return (has("price") || has("cheap")) && only("price", "drop", "cheap", "percent", "size") ? shop({ kind: "price", ...(found.percent ? { by: found.percent } : {}) }) : "other";
  if (found.percent !== undefined) return "other";
  if (has("price")) return has("change") && only("price", "change", "some", "or") ? shop({ kind: "price", any: true }) : "other";
  if (has("stock") || has("back") || (found.size && (has("size") || has("again")) && only("size"))) return only("stock", "back", "size") && (!has("size") || !!found.size) ? shop({ kind: "stock", ...(found.size ? { size: found.size } : {}) }) : "other";
  if (has("detail")) return has("change") && only("detail", "change", "or", "some", "owner") ? { kind: "details" } : "other";
  return has("change") && only("change", "some", "or") ? { kind: "change" } : "other";
}

const LETTER_SIZE = /(?<![\p{L}\p{M}\p{N}'’])(?:XXS|XS|S|M|L|XL|XXL|XXXL|[2-6]XL)(?![\p{L}\p{M}\p{N}'’])/gu;
const EUROPE = /^[^\p{L}]*\p{Script=Latin}/u, WHEN = /(?:^| )(?:wenn|wann|sobald|falls|quand|lorsqu?e?|des|si|cuando|cuanto|quando|appena|assim|logo|se|als|zodra|wanneer|jab|agar|to|toh)(?= |$)/u;
/** The rule a sentence comes to, or null when it is for a reader. `quoted`: the words in quotes in it, and what stands around them. */
export function askIn(said: string, quoted: { words: string; before: string; after: string } | null, { question = false, sells = false } = {}): Rule | null {
  // "What has changed?", "Will the price fall?": a question wants an answer, unless it asks to be told when.
  if (said.length > 300 || (question && EUROPE.test(said) && !WHEN.test(plainly(said)))) return null;
  let answer: string | null = null;
  for (const [lang, words] of Object.entries(ASK_LANGUAGES)) {
    const book = bookOf(lang, words), found: Found = { sells };
    let text = said;
    // A size first: "size 42" is no amount, and "size “M”" no words to look for.
    const letters = [...said.matchAll(LETTER_SIZE)];
    if (letters.length === 1 && !quoted) { found.size = letters[0]?.[0]; text = said.replace(LETTER_SIZE, ` ${SIZE} `); }
    text = folded(text);
    if (!found.size) for (const re of book.sizes) {
      const m = re.exec(text), size = m?.groups?.z;
      if (!m || !size || !(isSize(size) || (lang === "pt" && /^(?:pp|p|gg?g?|xg)$/.test(size)))) continue;
      found.size = /[a-z]/.test(size) ? size.toUpperCase() : size;
      text = `${text.slice(0, m.index)} ${m[0].replace(size, ` ${SIZE} `).replace(/["“”„»«]/g, " ")} ${text.slice(m.index + m[0].length)}`;
      break;
    }
    if (quoted && !found.size) { found.quote = quoted.words; text = `${folded(quoted.before)} ${QUOTE} ${folded(quoted.after)}`; }
    text = text.replace(PERCENTS, (_, a: string | undefined, b: string | undefined) => { found.percent = Number(a ?? b); return ` ${PERCENT} `; });
    // "85L" is 85 lakh; with a space it may be litres, or the French article.
    text = text.replace(/(\d)l(?![\p{L}\p{M}\p{N}'’])/gu, "$1 lakh");
    text = text.replace(TWO_PARTS, (all, a: string, x: string, b: string, y: string) => {
      const by = wordFor(TIMES_WORDS, x) ?? 0, less = (wordFor(TIMES_WORDS, y) ?? 0) * Number(b);
      return by >= 1e5 && less > 0 && less < by ? String(Math.round(Number(a) * by + less)) : all;
    });
    let odd = false;
    text = text.replace(MONEY, (...m) => {
      const g = m[m.length - 1] as Record<string, string | undefined>, n = typedNumber((g.n ?? "").replace(/[ '’]/g, "")), sign = g.s1 ?? g.s2, by = g.x ? wordFor(TIMES_WORDS, g.x) : 1, u = sign ? wordFor(MONEY_WORDS, sign) : "";
      if (n === null || by === undefined || u === undefined || (u.length === 3 && !isCurrency(u))) odd = true;
      else found.amount = { n: Math.round(n * by * 100) / 100, u, money: !!sign };
      return ` ${AMOUNT} `;
    });
    if (odd) continue;
    // "stockல", "page-এ": an ending joined to a word of another script.
    text = text.replace(/(\p{Script=Latin})(?=[\p{L}\p{M}])(?!\p{Script=Latin})/gu, "$1 ").replace(HOLDS, " ").replace(/([#%”§])/g, " $1 ").trim().replace(/\s+/g, " ").replace(JOINED, "");
    const parts = partsOf(text, book);
    if (!parts || !parts.some((p) => p !== "fill") && found.quote === undefined) continue;
    const meant = JSON.stringify(meantBy(parts, text, found));
    if (answer !== null && answer !== meant) return null;
    answer = meant;
  }
  const rule = answer === null ? null : (JSON.parse(answer) as Rule | "other");
  return rule === "other" ? null : rule;
}
