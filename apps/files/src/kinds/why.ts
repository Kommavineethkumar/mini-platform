import { appOf, type Family, WORDS } from "./kind";
import { PACK_WORDS, PackError } from "./pack";
import { Problem } from "./read";

/** What went wrong, in words for the person. Anything Files did not expect is a damaged file. */
export function wordsFor(e: unknown, family: Family): { message: string; retry: boolean } {
  const [app, , ending] = appOf(family);
  if (e instanceof Problem) return { message: e.message, retry: e.retry };
  if (e instanceof PackError) return { message: e.problem === "macro" ? WORDS.macro(app, ending) : e.problem === "password" ? WORDS.password(app) : PACK_WORDS[e.problem], retry: false };
  return { message: PACK_WORDS.damaged, retry: false };
}
