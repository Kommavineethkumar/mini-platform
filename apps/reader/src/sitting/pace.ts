// The person's own reading pace, for the minutes "Read to here" (Labs) shows: learnt from how long each page was in front of them,
// kept on this device and used for nothing else. Pure. Until enough pages have been read it is the everyday pace of the Reader.
import { WORDS_PER_MINUTE } from "../readingProgress";

/** Words read and the time they took. Old pages count for less as new ones come. */
export interface Pace { words: number; ms: number }
export const PACE_KEY = "mini.reader.pace.v1";
export const NO_PACE: Pace = { words: 0, ms: 0 };

/** A page is only a sample when it has a fair amount of text and the time on it looks like reading: not leafing, not lunch. */
const MIN_WORDS = 80, MIN_MS = 8_000, MAX_MS = 10 * 60_000, SLOWEST = 80, FASTEST = 600;
/** Words before the person's own pace is used, and the most that are remembered. */
export const ENOUGH = 3000;
const REMEMBERED = 12_000;

const wpm = (p: Pace): number => (p.words / p.ms) * 60_000;

/** `p` with one more page: its words, and how long it was in front of the person. */
export function withPage(p: Pace, words: number, ms: number): Pace {
  if (!(words >= MIN_WORDS) || !(ms >= MIN_MS) || ms > MAX_MS) return p;
  const here = wpm({ words, ms });
  if (here < SLOWEST || here > FASTEST) return p;
  const keep = Math.min(1, Math.max(0, REMEMBERED - words) / Math.max(1, p.words));
  return { words: Math.round(p.words * keep + words), ms: Math.round(p.ms * keep + ms) };
}

export function readPace(raw: unknown): Pace {
  const { words, ms } = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof Pace, unknown>>;
  if (typeof words !== "number" || typeof ms !== "number" || !(words > 0) || !(ms > 0) || words > REMEMBERED * 2) return NO_PACE;
  const at = wpm({ words, ms });
  return at >= SLOWEST && at <= FASTEST ? { words, ms } : NO_PACE;
}

/** Words a minute to reckon with. */
export const paceOf = (p: Pace): number => (p.words >= ENOUGH && p.ms > 0 ? Math.min(450, Math.max(120, Math.round(wpm(p)))) : WORDS_PER_MINUTE);
