// An answer in words, apart from answer.ts, so that a screen or widget that only shows one does not load what finds it. Pure.
import type { PageAnswer } from "./types";

export const NOT_SAID = "The page doesn’t seem to say.";
export const NOT_SAID_LONG = "Mini didn’t find this in the parts it read. The page is very long.";
export const STILL_LOADING = "The page was still loading when Mini read it. Look again in a moment.";
export const NOT_SURE = "Mini can’t tell which part of the page answers this.";
/** Why an answer may be missing that the person can see in their own tab. */
export const AS_VISITOR = "Mini read the page without signing in, so it may see less than you do.";

/** The answer to show: the page's own words, one piece on a line, or a plain sentence that there is none. */
export function answerWords(a: PageAnswer): string {
  if (a.says === "none") return a.partly ? NOT_SAID_LONG : NOT_SAID;
  if (a.says === "unsure") return a.late ? STILL_LOADING : NOT_SURE;
  return a.parts.map((p) => p.text).join("\n");
}
