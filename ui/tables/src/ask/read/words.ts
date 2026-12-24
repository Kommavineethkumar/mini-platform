// The pieces of pattern that several steps of the reading share. They are matched against marks (../line.ts), not against letters.
import type { Every } from "../../types";
import { ROW, ROW_OF, SPENDING } from "../lexicon";

export const UNIT = "days?|weeks?|months?|quarters?|years?";
export const unitOf = (w: string): Every => w.replace(/s$/, "") as Every;
export const EVERY: Record<string, Every> = { daily: "day", weekly: "week", monthly: "month", quarterly: "quarter", yearly: "year", annual: "year", annually: "year" };
export const NTH: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, "1st": 1, "2nd": 2, "3rd": 3, "4th": 4 };
const words = (set: Iterable<string>): string => [...set].join("|");
export const SPEND = words(SPENDING), ROWS = [...ROW, ...ROW_OF].flatMap((w) => [w, w.endsWith("y") ? `${w.slice(0, -1)}ies` : `${w}s`]).join("|");
export const MOST = "most|highest|top", LEAST = "fewest|lowest|bottom", THE = "(?:(?:the|a|an|our|my|your|their|its|all|of|for) )*";
/** The same small words after one, with conditions that have been read already among them. */
export const LED = "(?: (?:the|a|an|our|my|your|their|its|all|of|for|F))*";
