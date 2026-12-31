// Where the person is (`general.region`, @mini/types/region): how Mini writes days, times, numbers and weeks, and the currency an app
// begins with. Started before anything else (regionStart.ts, the first import of main.tsx), so the first formatter the shell makes already follows it.
//
// - Chosen, or kept from the first run: that, on this and every later start.
// - A first run: a guess from the languages and the time zone, kept once the host says that this is a new Mini. Where they say no
//   country nothing is kept, and the engine's own way stands.
// - A Mini in use from before this: only the language counts, never the time zone, so nothing turns round under anyone.
import { signal } from "@preact/signals";
import { guessCountry } from "@mini/types/currencies";
import { type Home, homeOf, homeWeek, parseRegion, type Region, REGION_KEY } from "@mini/types/region";
import { installHome } from "@mini/types/homeBoot";

const KEPT = "mini.region", BEGUN = "mini.onboarded";
const read = (key: string): unknown => { try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return null; } };
const keep = (r: Region | null) => { try { if (r) localStorage.setItem(KEPT, JSON.stringify(r)); else localStorage.removeItem(KEPT); } catch { /* private mode */ } };

/** The region Mini goes by now; null while the engine's own way stands. */
export const region = signal<Region | null>(null);

function use(r: Region | null): void {
  region.value = r;
  try {
    if (r) installHome(globalThis, homeOf(r));
    else if ((globalThis as { miniHome?: Home }).miniHome) { const { language } = navigator; installHome(globalThis, { country: "", dates: language, numbers: language, ...homeWeek(language) }); }
  } catch { /* a country this engine does not know: its own way stands */ }
}

const full = (l: string): Intl.Locale | null => { try { return new Intl.Locale(l).maximize(); } catch { return null; } };
/** From the languages and the time zone. */
export function guessRegion(languages: readonly string[] = navigator.languages, zone: string | undefined = Intl.DateTimeFormat().resolvedOptions().timeZone): Region | null {
  // "en" alone names no country, while "ja" plainly does.
  const country = guessCountry(languages.map((l) => (/^en$/i.test(l) ? l : full(l)?.toString() ?? l)), zone);
  return country ? { country } : null;
}
/** From the language alone, and only where it is not English: then the engine would write its own words between Mini's. */
export function regionOfLanguage(language: string = navigator.language): Region | null {
  const l = full(language);
  return l?.region && l.language !== "en" ? { country: l.region } : null;
}

/** Before the host has answered: what this window kept, else what a new Mini, or one in use, would begin with. */
export function startRegion(): void { use(parseRegion(read(KEPT)) ?? (read(BEGUN) === null ? guessRegion() : regionOfLanguage())); }

/** The host has answered: what it keeps stands. A new Mini keeps the guess, so that a journey later on changes nothing. */
export function settleRegion(stored: unknown, firstRun: boolean, save: (r: Region) => void): void {
  const chosen = parseRegion(stored), next = chosen ?? (firstRun ? region.peek() : regionOfLanguage());
  if (JSON.stringify(next) !== JSON.stringify(region.peek())) use(next);
  keep(chosen ?? (firstRun ? next : null));
  if (!chosen && firstRun && next) save(next);
}

/** The person's own choice. What is already drawn follows once it is opened again. */
export function chooseRegion(next: Region | null): void { use(next); keep(next); }
export { REGION_KEY };
