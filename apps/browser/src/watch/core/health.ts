// Whether what came back is the page at all. A watch must never take an error page, a robot check, a sign-in form or half a page for
// news, and must never go quiet about a page it cannot read. Pure.
import { looksSignedIn } from "../../core/lookAgain";
import { sizeOf, wordsOn } from "./page";
import type { Memory, ProblemCode, Reading } from "./types";

/** An answer that is no page, by its number. */
export function statusProblem(status: number): ProblemCode | null {
  if (status >= 200 && status < 300) return null;
  if (status === 404 || status === 410) return "gone";
  if (status === 401 || status === 407) return "sign_in";
  if (status === 429) return "slow_down";
  if (status === 402 || status === 403 || status === 451) return "refused";
  return status >= 500 ? "site_error" : "gone";
}

/** Below this many words a page is a shell its script has yet to fill, a robot check, or nothing. */
const FEW = 25;
const ROBOT = /just a moment|verify(ing)? (that )?you('| a)re (a )?human|are you a (robot|human)|checking (your|if the site)|access (is |to this page (has been )?)?denied|unusual traffic|enable (javascript|cookies)|captcha|security check|request blocked|pardon our interruption/i;
const SCRIPT_ONLY = /(enable|requires?|needs?|turn on|without) (your )?javascript|javascript (is )?(disabled|required|not enabled)/i;

/** Sent on to a sign-in, or from a page to the site's front page: the page asked for is not what came. */
function movedTo(asked: string, got: string): ProblemCode | null {
  try {
    const a = new URL(asked), b = new URL(got);
    if (looksSignedIn(got) && !looksSignedIn(asked)) return "sign_in";
    return a.pathname !== "/" && a.pathname.length > 4 && b.pathname === "/" && !b.search && a.hostname.replace(/^www\./, "") === b.hostname.replace(/^www\./, "") ? "gone" : null;
  } catch { return null; }
}

/** What is wrong with a page that did arrive, or null when it is fine to judge. */
export function readingProblem(r: Reading, asked = r.url): ProblemCode | null {
  const moved = movedTo(asked, r.url);
  if (moved) return moved;
  const words = wordsOn(r.lines, 400), all = `${r.title}\n${r.lines.slice(0, 40).join("\n")}`;
  if (r.password && (words < 150 || looksSignedIn(r.url))) return "sign_in";
  if (words < 120 && ROBOT.test(all) && !SCRIPT_ONLY.test(all)) return "refused";
  if (words === 0 || (words < FEW && (SCRIPT_ONLY.test(`${all}\n${r.extra.join("\n")}`) || r.via === "fetch"))) return "empty";
  return null;
}

/** Problems of a plain request that opening the page may get past: the page needs its scripts, or lets only a browser in. */
export const worthOpening = (p: ProblemCode): boolean => p === "empty" || p === "refused" || p === "sign_in";

/** Far less on the page than last time: half loaded, a notice in its place, or truly emptied. A second look decides. */
export function muchLess(before: Memory | undefined, now: Reading): boolean {
  if (!before || before.via !== now.via) return false;
  const was = sizeOf(before.lines);
  return was >= 600 && sizeOf(now.lines) < was * 0.25;
}

/** Told after two checks in a row: waiting will hardly help, and the person can do something about it. */
export const soon = (p: ProblemCode): boolean => lasting(p) || p === "part_gone";
/** Problems that a later check is unlikely to get past, told one check sooner. */
export const lasting = (p: ProblemCode): boolean => p === "gone" || p === "sign_in" || p === "not_public" || p === "no_model" || p === "not_a_page";

const WORDS: Record<ProblemCode, string> = {
  offline: "The site did not answer.",
  site_error: "The site is not working right now.",
  gone: "There is no page at this address any more.",
  refused: "The site does not let Mini read this page in the background.",
  slow_down: "The site asked to be checked less often.",
  sign_in: "This page needs a sign-in, so Mini cannot check it in the background.",
  not_a_page: "This address is a file, not a page.",
  too_large: "The page is too large to check.",
  empty: "The page came back without any words on it.",
  looks_wrong: "The page came back with much less on it than usual.",
  part_gone: "The part you picked is not on the page any more, or Mini cannot tell which one it is.",
  not_public: "This address is not on the public web.",
  no_model: "Mini needs an AI service to understand what to look for.",
  model_failed: "Your AI service did not answer.",
};
/** One sentence for a person. The screens that explain more start from the code. */
export const problemWords = (p: ProblemCode): string => WORDS[p];
