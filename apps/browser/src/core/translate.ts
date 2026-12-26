// Translate a page (Labs, `labsTranslate`; docs/design/translate-page.md): the pure part. Which languages there are and which the
// person reads, whether a passage's numbers survived, and what the bar says. Nothing here touches a page or the host.
import { TRANSLATE_LANGUAGES, type TranslateLanguage } from "@mini/types";
import type { Kept } from "./translatePage";

const NAMES = new Map<string, string>(TRANSLATE_LANGUAGES);

/** The language's English name, as Mini's own words are in English. */
export const languageName = (code: TranslateLanguage): string => NAMES.get(code) ?? code;

/** Codes pages and systems still use for a language the list has under another. */
const ALIAS: Record<string, TranslateLanguage> = { no: "nb", nn: "nb", iw: "he", in: "id", tl: "fil", sh: "sr" };

/** The list's code for a language tag (`fr-CA` → `fr`, `zh-TW` → `zh-Hant`), or null for one Mini does not translate. */
export function languageOf(tag: unknown): TranslateLanguage | null {
  if (typeof tag !== "string") return null;
  const parts = tag.trim().toLowerCase().split(/[-_]/), base = parts[0] ?? "";
  if (!/^[a-z]{2,3}$/.test(base)) return null;
  if (base === "zh") return parts.some((p) => p === "hant" || p === "tw" || p === "hk" || p === "mo") ? "zh-Hant" : "zh-Hans";
  if (base === "pt") return parts[1] === "br" ? "pt-BR" : "pt";
  const code = ALIAS[base] ?? base;
  return NAMES.has(code) ? (code as TranslateLanguage) : null;
}

/** Two codes a reader of one also reads: the same language, whatever the country. Chinese in the two scripts counts as two. */
export const sameLanguage = (a: TranslateLanguage, b: TranslateLanguage): boolean => a === b || (a.startsWith("pt") && b.startsWith("pt"));

/** The languages this device is set to, in order, without repeats. */
export function personLanguages(tags: readonly string[]): TranslateLanguage[] {
  const out: TranslateLanguage[] = [];
  for (const t of tags) { const l = languageOf(t); if (l && !out.includes(l)) out.push(l); }
  return out;
}

const RTL = new Set<string>(["ar", "fa", "he", "ur"]);
export const directionOf = (code: TranslateLanguage): "ltr" | "rtl" => (RTL.has(code) ? "rtl" : "ltr");

/** The language's name in itself ("français"), or nothing where the engine has none or it is the same word. */
export function ownName(code: TranslateLanguage): string {
  try {
    const n = new Intl.DisplayNames([code], { type: "language", fallback: "none" }).of(code) ?? "";
    return n.toLowerCase() === languageName(code).toLowerCase() ? "" : n;
  } catch { return ""; }
}

export interface LanguageRow { code: TranslateLanguage; name: string; own: string }
/** The language menu: the person's own languages, then ones used lately, then all of them; with words typed, only what matches. */
export function languageRows(person: readonly TranslateLanguage[], recent: readonly TranslateLanguage[], query = ""): { first: LanguageRow[]; rest: LanguageRow[] } {
  const row = (code: TranslateLanguage): LanguageRow => ({ code, name: languageName(code), own: ownName(code) });
  const near = [...new Set([...person, ...recent])].slice(0, 6);
  const all = TRANSLATE_LANGUAGES.map(([c]) => c);
  const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const q = plain(query.trim());
  if (q) {
    const hits = all.map(row).filter((r) => plain(r.name).includes(q) || plain(r.own).includes(q) || r.code.toLowerCase() === q);
    return { first: hits.sort((a, b) => Number(plain(b.name).startsWith(q)) - Number(plain(a.name).startsWith(q))), rest: [] };
  }
  return { first: near.map(row), rest: all.filter((c) => !near.includes(c)).map(row) };
}

// ---------------------------------------------------------------- numbers

/** Every decimal digit as 0-9. Unicode keeps each script's ten digits in one run that starts at its zero. */
export function plainDigits(s: string): string {
  return s.replace(/\p{Nd}/gu, (c) => {
    const at = c.codePointAt(0) ?? 0;
    if (at < 0x80) return c;
    let zero = at;
    while (at - zero < 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero--;
    // Runs of ten that touch (mathematical digits) are left as they are: no page counts in them.
    return String(at - zero);
  });
}

const GROUPS = /\d+(?:(?:[.,'\u2019\u066b\u066c\u00b7]|[ \u00a0\u2009\u202f](?=\d{3}(?!\d)))\d+)*/g;

/** One written number and what it may stand for: "1.234" is a thousand-odd to some readers and one-and-a-bit to others. */
interface Written { parts: string[]; values: Set<string> }
function numbersIn(text: string): Written[] {
  return (plainDigits(text).match(GROUPS) ?? []).map((raw) => {
    const parts = raw.split(/\D/), seps = raw.replace(/\d/g, "");
    // A space only groups thousands, and only after a short first part: "in 2020 300 people" is two numbers.
    if (/[ \u00a0\u2009\u202f]/.test(seps) && (parts[0] ?? "").length > 3) return { parts, values: new Set<string>() };
    const whole = (p: string[]) => p.length === 1 || ((p[0] ?? "").length <= 3 && p.slice(1, -1).every((x) => x.length === 2 || x.length === 3) && p.at(-1)?.length === 3);
    const values = new Set<string>();
    const int = (p: string[]) => p.join("").replace(/^0+(?=\d)/, "");
    if (whole(parts)) values.add(int(parts));
    if (parts.length > 1 && whole(parts.slice(0, -1))) values.add(`${int(parts.slice(0, -1))}.${parts.at(-1)}`);
    return { parts, values };
  });
}

const ROMAN: [number, string][] = [[50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
const roman = (n: number): string => { let out = ""; for (const [v, r] of ROMAN) while (n >= v) { out += r; n -= v; } return out; };

const monthNames = new Map<string, string[]>();
/** What the twelve months are called in a language (long and short), so "12月" and "December" are known to be one. */
function monthsOf(code: string): string[] {
  const known = monthNames.get(code);
  if (known) return known;
  const out: string[] = [];
  try {
    for (const month of ["long", "short"] as const) {
      const f = new Intl.DateTimeFormat(`${code}-u-ca-gregory-nu-latn`, { month, day: "numeric", timeZone: "UTC" });
      for (let m = 0; m < 12; m++) out.push((f.formatToParts(Date.UTC(2024, m, 10)).find((p) => p.type === "month")?.value ?? "").replace(/\.$/, "").toLowerCase());
    }
  } catch { /* no names for it: then a month is only ever a number */ }
  monthNames.set(code, out);
  return out;
}

/**
 * Whether every number of `source` is still in `translated`, and no new one came with it. Separators, order and the script of the
 * digits may change; the value may not. Three things a careful translator does are allowed: a month written as a number on one side
 * and by name on the other, a century in Roman numerals, and a small count written out ("two people", "2人").
 */
export function numbersKept(source: string, translated: string, from: TranslateLanguage | null, to: TranslateLanguage): boolean {
  const bare = (s: string) => s.replace(/\u27e6\/?\d+\/?\u27e7/g, "\u2063");
  const a = bare(source), b = bare(translated);
  const left = numbersIn(a), right = numbersIn(b);
  for (let i = left.length - 1; i >= 0; i--) {
    const j = right.findIndex((r) => [...(left[i]?.values ?? [])].some((v) => r.values.has(v)));
    if (j >= 0) { left.splice(i, 1); right.splice(j, 1); }
  }
  // What is left may be the same digits grouped another way (24.12.2026 and 24/12/2026, "12 300 people" and "300 people in 12").
  const runs = left.flatMap((w) => w.parts), others = right.flatMap((w) => w.parts);
  for (let i = runs.length - 1; i >= 0; i--) {
    const n = runs[i] ?? "";
    const j = others.findIndex((o) => o === n || (Number(o) === Number(n) && o.length <= 2 && n.length <= 2 && left.every((w) => w.parts.length === 1)));
    if (j >= 0) { runs.splice(i, 1); others.splice(j, 1); }
  }
  /** `n` is a month or a century in `here`, and `there` says the same one in words. */
  const saidInWords = (n: string, here: string, there: string, code: string | null): boolean => {
    const v = Number(n);
    if (v >= 1 && v <= 12 && new RegExp(`(?<!\\d)0?${v}\\s?[月월]`).test(plainDigits(here))) {
      const low = there.toLowerCase();
      if ((code ? [code] : ["en", "fr", "de", "es", "it", "pt", "ru"]).some((c) => { const m = monthsOf(c); return [m[v - 1], m[v + 11]].some((x) => !!x && low.includes(x)); })) return true;
    }
    return v <= 50 && roman(v).length > 1 && new RegExp(`(?<![\\p{L}])${roman(v)}(?![A-Z])`, "u").test(there);
  };
  return runs.every((n) => saidInWords(n, a, b, to)) && others.every((n) => (Number(n) >= 1 && Number(n) <= 12) || saidInWords(n, b, a, from));
}

/** Whether an answer can stand in for its passage: `same` needs no change, `number` and `lost` keep the original. */
export function checkPassage(source: string, answer: string | null, from: TranslateLanguage | null, to: TranslateLanguage): "ok" | "number" | "lost" {
  if (answer === null || !answer.trim()) return "lost";
  if (answer === source) return "ok";
  // Far longer than the passage: the model talked instead of translating. Scripts differ, so the bounds are wide.
  if (answer.length > source.length * 6 + 120 || (source.length > 160 && answer.length < source.length / 12)) return "lost";
  if (/<\/?passage/i.test(answer)) return "lost";
  return numbersKept(source, answer, from, to) ? "ok" : "number";
}

// ---------------------------------------------------------------- words

/** What the bar says about passages that stayed in their own language, or nothing. */
export function keptWords(k: Kept): string {
  const n = k.number + k.lost + k.long;
  if (!n) return "";
  const kept = n === 1 ? "1 passage kept as it was" : `${n} passages kept as they were`;
  const it = n === 1 ? "its" : "their";
  if (k.number === n) return `${kept}, because a number changed.`;
  if (k.lost === n) return `${kept}, because ${it} translation came back damaged.`;
  if (k.long === n) return `${kept}, because ${n === 1 ? "it is" : "they are"} too long.`;
  return `${kept}, because ${it} translation didn't match the page.`;
}
