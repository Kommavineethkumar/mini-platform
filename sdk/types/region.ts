// Where the person is, as far as it changes how Mini writes things: the clock, the order of a date, the first day of the week, the
// decimal mark and the currency to begin with. One choice for the whole of Mini (Settings, General, "Where you are"), kept by the
// shell as the core setting `general.region` and given to every app's page before it draws (`mb.h`, CONTRACT § 5).
//
// Mini's words are English everywhere, so its days and months are too: a page writes a date with English names in the person's own
// order. An engine set to Japanese would otherwise put "金" between English words, and one left at American English would show
// someone in Berlin "3/5" and "2:00 PM". `installHome` (homeBoot.ts) makes that the engine's default, so everything written without naming a
// locale (`toLocaleTimeString([])`, `new Intl.DateTimeFormat(undefined, …)`) follows by itself. A worker's `Intl` is English only and
// stays so: it is told the country alone (`miniCountry`), and writes a date in the order used there, whether by `sayDate` (@mini/sdk/days)
// or by naming no locale.
import { currencyIn, currencyOf, guessCurrency, timesUsual } from "./currencies";
import type { Home } from "./homeBoot";

export type { Home };

export const REGION_KEY = "general.region";
export type FirstDay = 1 | 6 | 7;
/** What the person chose. Without a clock or a first day, the country's own stand. */
export interface Region { country: string; clock?: 12 | 24; week?: FirstDay }

type WeekLocale = Intl.Locale & { weekInfo?: { firstDay?: number; weekend?: number[] }; getWeekInfo?: () => { firstDay?: number; weekend?: number[] } };
function weekOf(tag: string): { first: number; off: number[] } {
  try {
    const l = new Intl.Locale(tag) as WeekLocale, w = l.getWeekInfo?.() ?? l.weekInfo, off = w?.weekend;
    return { first: w?.firstDay ?? 1, off: Array.isArray(off) && off.length > 0 && off.length < 7 ? off : [6, 7] };
  } catch { return { first: 1, off: [6, 7] }; }
}

const isCountry = (c: unknown): c is string => typeof c === "string" && /^[A-Z]{2}$/.test(c);

/** A kept choice, or null when it is not one. */
export function parseRegion(raw: unknown): Region | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { country, clock, week } = raw as Record<string, unknown>;
  if (!isCountry(country)) return null;
  return { country, ...(clock === 12 || clock === 24 ? { clock } : {}), ...(week === 1 || week === 6 || week === 7 ? { week } : {}) };
}

/** Languages whose amounts come with marks for their own direction, which do not belong in an English sentence. */
const OTHER_WAY = new Set(["ar", "ckb", "dv", "fa", "he", "ps", "sd", "ug", "ur", "yi"]);

/** How Mini writes there. */
export function homeOf({ country, clock, week }: Region): Home {
  const own = new Intl.Locale(`und-${country}`).maximize(), language = own.language && own.language !== "und" ? own.language : "en";
  const there = `${language}-${country}-u-ca-gregory-nu-latn`, english = `en-${country}`;
  // Not every country has an English of its own in the engine; "en-BR" would silently be American. Then the English that has the
  // country's order of day, month and year, with its clock said beside it.
  const has = (() => { try { return Intl.DateTimeFormat.supportedLocalesOf([english]).length > 0 && new Intl.DateTimeFormat(english).resolvedOptions().locale.startsWith(english); } catch { return false; } })();
  let base = english, twelve: boolean | undefined;
  if (!has) {
    const order = new Intl.DateTimeFormat(there, { year: "numeric", month: "numeric", day: "numeric" }).formatToParts(new Date(2026, 2, 5)).map((p) => p.type).filter((t) => t === "day" || t === "month" || t === "year");
    base = order[0] === "day" ? "en-GB" : order[0] === "year" ? "en-CA" : "en-US";
    twelve = new Intl.DateTimeFormat(there, { hour: "numeric" }).resolvedOptions().hour12;
  }
  if (clock) twelve = clock === 12;
  const dates = twelve === undefined ? base : `${base}-u-hc-${twelve ? "h12" : "h23"}`;
  const comma = !OTHER_WAY.has(language) && new Intl.NumberFormat(there).format(1.5).includes(",");
  const days = weekOf(`und-${country}`);
  return { country, dates, numbers: comma ? `${language}-${country}-u-nu-latn` : base, first: week ?? days.first, off: days.off };
}

const homeHere = (): Home | undefined => (globalThis as { miniHome?: Home }).miniHome;

let engine: { said: string | undefined; tag: string | undefined } | undefined;
/** The language the engine names, when it names one. On a Linux computer with none set (`LC_ALL=C.UTF-8`) it says "C", which no formatter takes: every date a page wrote threw, and the page did not open. */
function engineLanguage(): string | undefined {
  const said = globalThis.navigator?.language;
  if (!engine || engine.said !== said) {
    let tag: string | undefined;
    try { tag = said ? new Intl.Locale(said).toString() && said : undefined; } catch { /* no language */ }
    engine = { said, tag };
  }
  return engine.tag;
}

/** The first day of the person's week and their days off, 1 for Monday to 7 for Sunday. Monday where nothing says. */
export function homeWeek(locale?: string): { first: number; off: number[] } {
  const home = homeHere();
  if (home && !locale) return { first: home.first, off: home.off };
  return weekOf(locale ?? engineLanguage() ?? "en-GB");
}

/** The locale that writes the person's days and times: English names, their order and clock. */
export const homeDates = (): string | undefined => homeHere()?.dates ?? engineLanguage();

let clockOf: { home: Home | undefined; twelve: boolean } | undefined;
/** Whether the person's clock reads 1 to 12. Kept until the home changes: a list asks it for every row. */
export function homeHour12(): boolean {
  const home = homeHere();
  if (!clockOf || clockOf.home !== home) {
    let twelve = true;
    try { twelve = new Intl.DateTimeFormat(home?.dates, { hour: "numeric" }).resolvedOptions().hour12 ?? true; } catch { /* an engine that cannot say */ }
    clockOf = { home, twelve };
  }
  return clockOf.twelve;
}

/** The locale that writes the person's numbers and amounts. */
export const homeNumbers = (): string | undefined => homeHere()?.numbers ?? engineLanguage();

/** The currency to begin with, from where the person said they are, else from their languages ("ja" is "ja-Jpan-JP") and their time zone. */
export function homeCurrency(): string {
  const home = homeHere(), own = home && currencyIn(home.country);
  if (own) return own;
  const nav = globalThis.navigator, languages = (nav?.languages ?? (nav?.language ? [nav.language] : [])).map((l) => { try { return new Intl.Locale(l).maximize().toString(); } catch { return l; } });
  let zone: string | undefined;
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* the languages have to do */ }
  return guessCurrency(languages, zone);
}

/** An amount to show as an example, as big and as written as amounts are there: "12.50", "12,50", "600" rupees, "1200" yen. */
export function exampleAmount(code: string): string {
  const { digits } = currencyOf(code), times = timesUsual(code);
  if (times > 1 || digits === 0) return String(12 * (times > 1 ? times : 100));
  const point = (() => { try { return new Intl.NumberFormat(homeNumbers()).formatToParts(1.5).find((p) => p.type === "decimal")?.value ?? "."; } catch { return "."; } })();
  return `12${point}5${"0".repeat(digits - 1)}`;
}
