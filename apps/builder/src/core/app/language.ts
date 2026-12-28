// The language a made app is in, and where the person who has it open is (docs/design/builder-app-languages.md).
//
// Mini writes in English everywhere and lets the country decide only how a date, a time and an amount look (@mini/types/region). A made
// app may be in any language: its own `<html lang>` says which. So its days, months and relative times are in the app's words, its lists
// sort by that language, and the country of whoever looks still decides the clock, the first day of the week and the marks in a number.
// Two people with different settings see one record written two ways; what is saved is the same (records.ts keeps dates as YYYY-MM-DD and
// numbers as numbers).
//
// An app in English gets exactly what Mini's own apps get (`installHome`), and one that is told no country stays as it was.
// Pure: no DOM, no Preact. `bootLanguage` is serialised into the page.
import { type Home, installHome } from "@mini/types/homeBoot";
import { attrsOf } from "./look";
import { hasWords } from "./words";

/** Languages written from right to left. */
const OTHER_WAY = new Set(["ar", "ckb", "dv", "fa", "he", "ks", "ps", "sd", "ug", "ur", "yi"]);
/** Languages whose letters reach further above and below the line than Latin ones. */
const TALL = new Set(["ar", "as", "bn", "bo", "ckb", "fa", "gu", "hi", "km", "kn", "lo", "ml", "mr", "my", "ne", "or", "pa", "ps", "sa", "sd", "si", "ta", "te", "th", "ug", "ur"]);
/** Languages whose letters stand close or join, where a changed distance between them reads as a fault. */
const UNSPACED = new Set([...TALL, "he", "ja", "ko", "yi", "zh"]);

/** Letters that say the language by themselves, for a page that names none. The first that fits holds. */
const LETTERS: ReadonlyArray<readonly [RegExp, string]> = [
  [/[\u3040-\u30ff]/gu, "ja"], [/\p{Script=Hangul}/gu, "ko"], [/\p{Script=Han}/gu, "zh"], [/\p{Script=Tamil}/gu, "ta"], [/\p{Script=Telugu}/gu, "te"],
  [/\p{Script=Kannada}/gu, "kn"], [/\p{Script=Malayalam}/gu, "ml"], [/\p{Script=Bengali}/gu, "bn"], [/\p{Script=Gujarati}/gu, "gu"], [/\p{Script=Gurmukhi}/gu, "pa"],
  [/\p{Script=Devanagari}/gu, "hi"], [/\p{Script=Sinhala}/gu, "si"], [/\p{Script=Thai}/gu, "th"], [/\p{Script=Hebrew}/gu, "he"], [/\p{Script=Greek}/gu, "el"],
  [/\p{Script=Arabic}/gu, "ar"], [/\p{Script=Cyrillic}/gu, "ru"],
];
/** Which of the languages that share those letters it is. */
const CLOSER: Readonly<Record<string, ReadonlyArray<readonly [RegExp, string]>>> = {
  ar: [[/[ٹڈڑےں]/u, "ur"], [/[پچژگ]/u, "fa"]],
  ru: [[/[іїєґ]/iu, "uk"]],
};

/** A tag as a formatter takes it, or "" when it is not one. */
function known(tag: string): string {
  try {
    const l = new Intl.Locale(tag.trim());
    return l.language && l.language !== "und" ? l.baseName : "";
  } catch {
    return "";
  }
}

/** What the page shows before its script runs: titles, labels, buttons. */
const shown = (html: string) => html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|svg)\b[\s\S]*?<\/\1\s*>/gi, " ").replace(/<[^>]*>/g, " ");

/**
 * The language of a made app, as a tag: what its `<html lang>` says. A page that says none, or English, while most of what it shows is
 * in other letters is in the language of those. English when nothing says otherwise.
 */
export function pageLanguage(html: string): string {
  const said = known(attrsOf(/<html\b([^>]*)>/i.exec(html)?.[1] ?? "").get("lang") ?? "");
  if (said && !isEnglish(said)) return said;
  const text = shown(html), letters = text.match(/\p{L}/gu)?.length ?? 0;
  if (letters > 0 && /[^\p{Script=Latin}\P{L}]/u.test(text))
    for (const [of, code] of LETTERS) {
      // Japanese is written with Chinese characters too, so a few of its own letters are enough.
      const n = (text.match(of)?.length ?? 0) * (code === "ja" ? 4 : 1);
      if (n > letters / 2) return CLOSER[code]?.find(([sign]) => sign.test(text))?.[1] ?? code;
    }
  return said || "en";
}

const languageOf = (tag: string) => tag.split("-")[0] ?? "";
export const isEnglish = (tag: string): boolean => languageOf(tag) === "en";
export const isRightToLeft = (tag: string): boolean => OTHER_WAY.has(languageOf(tag)) || /-(?:Arab|Hebr)\b/.test(tag);

/** The word list for a language (words.ts), or "" when Mini has none and its own words stay English. The Chinese one is in simplified characters. */
export function wordsFor(tag: string): string {
  const code = languageOf(tag);
  return hasWords(code) && !(code === "zh" && /-(?:Hant|TW|HK|MO)\b/.test(tag)) ? code : "";
}

/**
 * Room for the app's language, after the kit's own rules. Nothing for English. Words are longer in many languages, so a button, a tab
 * and the head of a column may take a second line, and a long word breaks where the language allows it.
 */
export function languageCss(tag: string): string {
  if (isEnglish(tag)) return "";
  const code = languageOf(tag);
  return [
    "body{overflow-wrap:break-word}",
    ".button{white-space:normal;max-width:100%;padding-block:5px;line-height:1.3;text-align:center}", // style-ok: a line's own room, in a made app's page, which has no tokens
    // A name that opens its record keeps to the side of its column when it takes two lines.
    ".data-table td .button{text-align:start}",
    ".view-tabs>button{white-space:normal;line-height:1.3}",
    ".data-table th{white-space:normal;vertical-align:bottom}",
    "h1,h2,h3,.label,.button,.data-table th,.view-tabs>button{hyphens:auto;hyphenate-limit-chars:12 4 4}",
    // An address or a code is no word of the language.
    "a,code,input,select,textarea{hyphens:manual}",
    ...(UNSPACED.has(code) ? ["h1,h2,h3,.digits,.result>strong,.result.big>strong{letter-spacing:0}"] : []),
    ...(TALL.has(code) ? ["body{line-height:1.65}", "h1{line-height:1.4}", "h2,h3{line-height:1.5}", ".button,.data-table th,.view-tabs>button{line-height:1.5}"] : []),
    ...(code === "ko" ? ["body{word-break:keep-all}"] : []),
    ...(code === "ja" ? ["h1,h2,h3,.button{word-break:auto-phrase}"] : []),
    // Arrows that point to what comes before and after.
    ...(isRightToLeft(tag) ? [".mk-turn svg{transform:scaleX(-1)}"] : []),
  ].join("\n");
}

/** What the page's language needs in the page (`bootLanguage`). */
interface PageLanguage { tag: string; english: boolean; right: boolean }

// biome-ignore-start lint/suspicious/noExplicitAny: the page's own window, whose Intl is taken over here
/**
 * Makes the page write in its language, the way that is usual where the person is. Runs in the page before anything of the app's and
 * stands by itself. `home`: where the person is, as Mini gives it to every app. A call that names a locale is left as it is.
 */
function bootLanguage(win: any, page: PageLanguage, install: (win: any, home: Home) => void, home?: Home): void {
  const Dates = Intl.DateTimeFormat;
  try {
    if (home) {
      new Dates(home.dates);
      new Intl.NumberFormat(home.numbers);
    }
  } catch {
    home = undefined;
  }
  try {
    if (page.english || Dates.supportedLocalesOf([page.tag]).length === 0) {
      if (home) install(win, home);
      if (page.english) return;
    }
    const root = win.document?.documentElement;
    if (root) {
      root.lang = page.tag;
      if (page.right && !root.dir) root.dir = "rtl";
    }
    if (Dates.supportedLocalesOf([page.tag]).length === 0) return;
    const own = new Intl.Locale(page.tag), country = home?.country || own.maximize().region || "";
    const base = own.region || !country ? page.tag : `${page.tag}-${country}`;
    // One calendar and one set of figures for everybody, as in Mini: the date fields of a form have no other.
    const cycle = home ? new Dates(home.dates, { hour: "numeric" }).resolvedOptions().hourCycle : undefined;
    const tag = `${base}-u-ca-gregory${cycle ? `-hc-${cycle}` : ""}-nu-latn`;
    const week = new Intl.Locale(country ? `und-${country}` : page.tag) as any, days = week.getWeekInfo ? week.getWeekInfo() : week.weekInfo;
    install(win, { country, dates: tag, numbers: home ? home.numbers : `${base}-u-nu-latn`, first: home?.first ?? days?.firstDay ?? 1, off: home?.off ?? days?.weekend ?? [6, 7] });

    const unsaid = (l: unknown) => l === undefined || (Array.isArray(l) && l.length === 0);
    for (const name of ["Collator", "PluralRules", "RelativeTimeFormat", "ListFormat", "DisplayNames", "Segmenter"]) {
      const made = win.Intl[name];
      if (made) win.Intl[name] = new Proxy(made, {
        construct: (t, [l, o], target) => Reflect.construct(t, [unsaid(l) ? tag : l, o], target),
        apply: (t, self, [l, o]) => Reflect.apply(t, self, [unsaid(l) ? tag : l, o]),
      });
    }
    // One collator for all the plain comparisons of a sort, which is many times faster than one for each.
    const plain = new Intl.Collator(tag), text = win.String.prototype, compare = text.localeCompare;
    const set = (name: string, value: unknown) => Object.defineProperty(text, name, { configurable: true, writable: true, enumerable: false, value });
    set("localeCompare", function localeCompare(this: unknown, that: unknown, l?: unknown, o?: unknown) {
      return unsaid(l) && o === undefined ? plain.compare(String(this), String(that)) : compare.call(this, that, unsaid(l) ? tag : l, o);
    });
    for (const name of ["toLocaleLowerCase", "toLocaleUpperCase"]) {
      const was = text[name];
      set(name, { [name](this: unknown, l?: unknown) { return was.call(this, unsaid(l) ? tag : l); } }[name]);
    }
  } catch {
    // An engine without one of these writes as it did.
  }
}
// biome-ignore-end lint/suspicious/noExplicitAny: up to here

/** Where an installed app's page finds the person's country: Mini puts it in the page's address (CONTRACT § 5, `mb.h`). */
const HOME_IN_ADDRESS = 'function(){try{return JSON.parse(new URLSearchParams(location.search).get("mb")).h||undefined}catch(e){}}()';

/**
 * The script that goes before everything else in a made app's page. `home`: where the person is, when whoever builds the page knows it
 * (the preview, in Builder's own page). Without it the installed page reads it from its address.
 */
export function languageBoot(html: string, home?: Home | null): string {
  const tag = pageLanguage(html), page: PageLanguage = { tag, english: isEnglish(tag), right: isRightToLeft(tag) };
  return `(${bootLanguage.toString()})(window,${JSON.stringify(page)},${installHome.toString()},${home === undefined ? HOME_IN_ADDRESS : home ? JSON.stringify(home) : "undefined"});`;
}
