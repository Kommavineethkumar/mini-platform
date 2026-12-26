// The times a step names, for a timer started while cooking: "Simmer for 20 to 25 minutes" is 20, the moment to look. Pure.
import { NUMBER, readNumber } from "./amount";

const DAY = 24 * 60, MOST = 3;
const N = `(${NUMBER}|half an|an)`, HOURS = "h|hrs?|hours?", MINUTES = "m|mins?|minutes?";
/** "20 minutes", "20–25 min", "1 hour 30 minutes", "1½ hours", "half an hour". */
const TIME = new RegExp(`(?<![\\p{L}\\p{N}.,/])${N}(?:\\s*(?:-|–|to|or)\\s*${NUMBER})?[\\s-]*(${HOURS}|${MINUTES})(?!\\p{L})(?:\\s*(?:and\\s+)?(\\d{1,2})\\s*(?:${MINUTES})(?!\\p{L}))?`, "giu");

/** Whole minutes from 1 to a day, in the order they stand and each once, at most three. */
export function timesIn(step: string): number[] {
  const out: number[] = [];
  for (const [, n = "", unit = "", more] of step.matchAll(TIME)) {
    const word = n.toLowerCase(), hours = /^h/i.test(unit), much = word === "half an" ? 0.5 : word === "an" ? 1 : readNumber(n);
    // "An minute" and "half an minute" are nothing a recipe says.
    if (much === null || (!hours && /an$/.test(word))) continue;
    const minutes = Math.round(much * (hours ? 60 : 1)) + (hours ? Number(more ?? 0) : 0);
    if (minutes >= 1 && minutes <= DAY && !out.includes(minutes)) out.push(minutes);
  }
  return out.slice(0, MOST);
}
