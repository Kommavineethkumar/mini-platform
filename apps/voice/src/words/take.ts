// What was just said into a box and stands there as it came: it can be written for another place, or put back to the exact words, for
// as long as the person has not changed it by hand. Pure.
import type { Dictated, Place } from "@mini/sdk/dictation";
import type { Made } from "./made";

export interface Take { /** What was in the box before. */ base: string; made: Made; /** The person asked for the exact words. */ exact?: boolean }
/** What is said, after what is there already. */
export const joined = (was: string, words: string) => [was.trimEnd(), words].filter(Boolean).join(" ");
/** What was made of it for that place; `plain` has no writing style. */
export const shownIn = (t: Take, where: Place | "plain"): Dictated => (where === "plain" ? t.made.plain : t.made.as[where]);
export const textOf = (t: Take, where: Place | "plain"): string => joined(t.base, t.exact ? t.made.heard : shownIn(t, where).text);
