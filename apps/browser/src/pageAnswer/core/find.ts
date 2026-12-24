// Reading the answer off the page without a model: a value of the right shape on a line that says what was asked for. It answers
// only when there is one such value on the whole page; two different ones, or a line that says much else, is for a reader. Pure.
import { readNumber } from "../../core/compareValues";
import { clean, cut } from "../../watch/core/page";
import { lineWith, same } from "../../watch/core/rule";
import type { Reading } from "../../watch/core/types";
import { LINE_CHARS, PART_CHARS, type PageAnswer, type Part } from "./types";
import { has, SHAPE_WORDS, STOP, type Shape, type Want, wantOf, wordsOf } from "./want";

const NUM = String.raw`\d{1,3}(?:[ '’\u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?|\d[\d.,]*\d|\d`;
const SIGN = String.raw`(?:\b[A-Z]{1,2})?\$|[€£¥₹₩₺₽₪฿₫₴₦]|\b(?:USD|EUR|GBP|INR|JPY|CNY|CAD|AUD|NZD|SGD|HKD|CHF|SEK|NOK|DKK|PLN|CZK|HUF|AED|SAR|ZAR|BRL|MXN)\b|\bRs\.?`;
const AFTER = String.raw`€|£|₹|zł|Kč|kr\b|(?:USD|EUR|GBP|INR|JPY|CNY|CAD|AUD|NZD|SGD|HKD|CHF|SEK|NOK|DKK|PLN|CZK|HUF|AED|SAR|ZAR|BRL|MXN)\b`;
const MONEY = new RegExp(String.raw`(?:${SIGN})\s?(?:${NUM})(?:[.,]?[-–—])?|(?<![\d.,])(?:${NUM})\s?(?:${AFTER})`, "gu");
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DATE = String.raw`\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}(?:st|nd|rd|th)?\.? (?:of )?${MONTH}\b\.?(?:,? \d{4}\b)?|\b${MONTH}\.? \d{1,2}(?:st|nd|rd|th)?\b(?:,? \d{4}\b)?|\b\d{1,2}[./]\d{1,2}[./]\d{2,4}\b`;
const TIME = String.raw`(?<!\d)\d{1,2}[:h]\d{2}(?:\s?[ap]\.?m\b\.?)?|(?<![\d.])\d{1,2}(?:\.\d{2})?\s?[ap]\.?m\b\.?|(?<![\d.])\d{1,2}(?:\.\d{2})? Uhr\b|\b(?:noon|midnight)\b`;
const SHUT = String.raw`\b(?:closed|geschlossen|ferm[ée]|cerrado|chiuso)\b`;
const VALUE: Record<Exclude<Shape, "words">, RegExp> = {
  money: MONEY,
  phone: /(?<![\d./-])(?:\+\s?\d|\(?\d)[\d\s().\-/\u00a0]{6,20}\d(?![\d/])/g,
  email: /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu,
  percent: /(?<![\d.,])\d+(?:[.,]\d+)?\s?%/g,
  when: new RegExp(`${DATE}|${TIME}|${SHUT}`, "giu"),
  count: new RegExp(String.raw`(?<![\d.,\p{L}])(?:${NUM})(?![\d\p{L}%])`, "gu"),
};

/** The values of a shape on a line, as the page wrote them. Times and dates that belong together ("10:00 – 16:00") are one. */
export function valuesOn(line: string, shape: Exclude<Shape, "words">): { text: string; from: number; to: number }[] {
  const out: { text: string; from: number; to: number }[] = [];
  for (const m of line.matchAll(VALUE[shape])) {
    const from = m.index, to = from + m[0].length, last = out[out.length - 1];
    if (shape === "phone" && !phoneLike(m[0])) continue;
    if (shape === "when" && last && /^[\s,.;–—-]*(?:to|until|till|bis|at|from|and|&|à|a)?[\s,–—-]*$/iu.test(line.slice(last.to, from))) { last.to = to; last.text = line.slice(last.from, to); continue; }
    out.push({ text: m[0].trim(), from, to });
  }
  return out;
}
function phoneLike(s: string): boolean {
  const digits = s.replace(/\D/g, "").length;
  return digits >= 7 && digits <= 15 && !/^\d{4}-\d{2}-\d{2}$|^\d{1,2}[./]\d{1,2}[./]\d{2,4}$|^\d{4}\s?[–-]\s?\d{4}$/.test(s.trim());
}

/** Two ways to write one value are one value: "$129" and "$129.00", "10:00-16:00" and "10:00 – 16:00". */
export function valueKey(text: string): string {
  return same(text).replace(/([.,]00)(?!\d)/g, "").replace(/\s*-+\s*/g, "-").replace(/(\d)\s+(?=[%€£a-z])/g, "$1").replace(/[\s.,;:!]+$/, "");
}

/** Words beyond the value, the ask and its shape that a line may have and still plainly be about it. */
const SPARE = 3;
/** Beside a date or a time these change what it means ("until 6 March"): then the answer is the whole phrase, never the date alone. */
const BOUND = /\b(?:until|till|from|before|by|after|since|week|month|except|between|bis|ab|vor|nach|jusqu|depuis|hasta|desde)\b/i;
/** A paragraph's sentences, each looked at alone: what stands three sentences on is about something else. */
const sentences = (line: string): string[] => (line.length < 60 ? [line] : line.split(/(?<=[.!?;])\s+(?=[\p{Lu}\d€£$])/u));
const SHORT = 60;

interface Found { part: Part; key: string }

/** The one value asked for on this line, `many` when it holds several, null when the line is about something else. */
function onLine(line: string, above: string, want: Want, shape: Exclude<Shape, "words">): Found | "many" | null {
  const values = valuesOn(line, shape);
  if (!values.length) return null;
  const own = wordsOf(line), up = above && above.length <= SHORT && !valuesOn(above, shape).length ? wordsOf(above) : [];
  const names = (ws: string[]) => ws.some((w) => SHAPE_WORDS[shape].test(w));
  const beside = want.words.every((w) => has(own, w)), over = !beside && up.length > 0 && want.words.every((w) => has([...own, ...up], w));
  if (!beside && !over) return null;
  const v = values[0] as (typeof values)[number], label = over || (!names(own) && names(up) && !want.words.length);
  if (values.length > 1 && new Set(values.map((x) => valueKey(x.text))).size > 1) return "many";
  const rest = wordsOf(`${line.slice(0, v.from)} ${line.slice(values[values.length - 1]?.to ?? v.to)}`).concat(label ? up : []).filter((w) => !STOP.has(w) && !SHAPE_WORDS[shape].test(w) && !want.words.some((x) => has([w], x)));
  if (rest.length > SPARE) return "many";
  // Asked for "the price" alone, a sum on a line that says something else ("Free delivery over $50") is not it.
  if (!want.words.length && rest.length && !names(own)) return "many";
  const bound = shape === "when" && BOUND.test(`${line.slice(0, v.from)} ${line.slice(v.to)}`);
  if (bound && line.length > SHORT) return "many";
  return { part: { text: bound ? line : cut(v.text, PART_CHARS), line: cut(line, LINE_CHARS), ...(label ? { label: cut(above, SHORT) } : {}) }, key: valueKey(v.text) };
}

/** A figure with its unit: "75 cm", "£1,280 pcm". A label over it, or before it, is its name. */
const FIGURE = /^[£€$¥₹]?\d[\d.,]*\s?(?:[%°]?[\p{L}²³]{0,8}|%|°)$/u;
/** The label and the value of a line or of two: "Status: In transit", "Cord length" over "75 cm", "Cord length 75 cm". */
function pairOf(line: string, next: string, want: Want): [label: string, value: string] | null {
  const m = /^([^:：]{2,60})\s*[:：]\s*(.*)$/u.exec(line);
  if (m) return [m[1] ?? "", m[2] ?? ""];
  if (FIGURE.test(next) && line.length <= SHORT) return [line, ""];
  const at = line.search(/(?<=[\p{L})])\s?[£€$¥₹]?\d/u), value = at > 0 ? line.slice(at).trim() : "";
  return value && FIGURE.test(value) && wordsOf(line.slice(0, at)).length === want.words.length ? [line.slice(0, at), value] : null;
}

/** A label that is what was asked for, and what stands behind it. */
function labelled(lines: readonly string[], want: Want): Found | "many" | null {
  let found: Found | null = null;
  for (const [i, line] of lines.entries()) {
    const pair = pairOf(line, lines[i + 1] ?? "", want);
    if (!pair) {
      // The same label with more behind it than Mini can take apart ("Salary £34,200 to £38,900 a year, full time").
      const first = wordsOf(line.slice(0, 80)).slice(0, want.words.length);
      if (want.words.every((w) => has(first, w))) return "many";
      continue;
    }
    const label = wordsOf(pair[0]).filter((w) => !/^(?:the|of|your|our)$/.test(w));
    if (label.length !== want.words.length || !want.words.every((w) => has(label, w))) continue;
    const same_ = clean(pair[1]), next = lines[i + 1] ?? "", text = same_ || (next.length <= 120 && !/[:：]$/.test(next) ? next : "");
    if (!text || text.length > 80 || /[.!?]\s+\S/.test(text)) return "many";
    const f = { part: { text: cut(text, PART_CHARS), line: cut(same_ ? line : next, LINE_CHARS), ...(same_ ? {} : { label: cut(line, SHORT) }) }, key: valueKey(text) };
    if (found && found.key !== f.key) return "many";
    found ??= f;
  }
  return found;
}

/** The one price the page states about itself for search engines, when it states one. */
function statedPrice(data: readonly string[]): number | null {
  const seen = new Set<number>();
  let steps = 0, products = 0;
  const walk = (v: unknown): void => {
    if (!v || typeof v !== "object" || ++steps > 4000) return;
    if (Array.isArray(v)) { for (const x of v) walk(x); return; }
    const o = v as Record<string, unknown>, type = String(o["@type"] ?? "");
    if (/Product$/.test(type)) products++;
    if (/AggregateOffer/.test(type) && o.lowPrice !== o.highPrice) { seen.add(-1); seen.add(-2); }
    if (/Offer/.test(type) || "priceCurrency" in o) { const p = typeof o.price === "number" ? o.price : typeof o.price === "string" ? readNumber(o.price, "en", true) : null; if (p !== null) seen.add(p); }
    for (const x of Object.values(o)) walk(x);
  };
  for (const d of data) { try { walk(JSON.parse(d)); } catch { /* not JSON: says nothing */ } }
  return products === 1 && seen.size === 1 ? [...seen][0] ?? null : null;
}
const amount = (text: string): number | null => readNumber(text.replace(/[^\d.,'’\s]/g, " ").trim().replace(/[.,]+$/, ""), undefined, true);

const found = (parts: Part[]): PageAnswer => ({ says: "found", parts, by: "mini" });
const NONE: PageAnswer = { says: "none", parts: [], by: "mini" };

/** Every line of a page: its own, then those of its menus and its foot, where hours and phone numbers often stand. */
export const everyLine = (r: Reading): string[] => [...r.lines, ...r.extra];

/**
 * The answer, when it can be read off the page. Null when only a reader can tell: also when nothing was found, because the page may
 * put it in other words. `none` only where nothing else is possible: exact words that are not there.
 */
export function findPlain(ask: string, page: Reading): PageAnswer | null {
  const want = wantOf(ask), lines = everyLine(page);
  if (!want) return null;
  if (want.quoted) {
    const line = lineWith(lines, want.quoted);
    if (!line) return NONE;
    if (want.shape === "words") return found([{ text: cut(line, PART_CHARS), line: cut(line, LINE_CHARS) }]);
    const full = lines.filter((l) => lineWith([l], want.quoted ?? "")), shape = want.shape;
    const got = full.flatMap((l) => valuesOn(l, shape).map((v) => ({ part: { text: v.text, line: cut(l, LINE_CHARS) }, key: valueKey(v.text) })));
    return got[0] && new Set(got.map((g) => g.key)).size === 1 ? found([got[0].part]) : null;
  }
  if (want.shape === "words") { const f = labelled(lines, want); return f && f !== "many" ? found([f.part]) : null; }

  let one: Found | null = null, clash = false;
  for (const [i, line] of lines.entries()) {
    for (const [k, said] of sentences(line).entries()) {
      const f = onLine(said, k ? "" : lines[i - 1] ?? "", want, want.shape);
      if (!f) continue;
      if (f === "many" || (one && one.key !== f.key)) clash = true; else one ??= f;
    }
  }
  if (one && !clash) return found([one.part]);
  if (want.shape === "money" && !want.words.length) {
    // Several sums on a shop's page, and the page itself says which one is the price: the line that has it.
    const stated = statedPrice(page.data);
    if (stated !== null) for (const [i, line] of page.lines.entries()) {
      const values = valuesOn(line, "money"), v = values.find((x) => amount(x.text) === stated);
      if (v && values.length === 1 && wordsOf(line).length <= 8) return found([{ text: v.text, line: cut(line, LINE_CHARS), ...(/^(?:price|preis|prix|precio|prezzo)\b/i.test(page.lines[i - 1] ?? "") ? { label: cut(page.lines[i - 1] ?? "", SHORT) } : {}) }]);
    }
  }
  return null;
}
