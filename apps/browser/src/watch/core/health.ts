// Whether what came back is the page at all. A watch must never take an error page, a robot check, a sign-in form or half a page for
// news, and must never go quiet about a page it cannot read. Pure. What is said about it, and when, is core/trouble.ts.
import { looksSignedIn } from "../../core/lookAgain";
import { sizeOf, wordsOn } from "./page";
import type { Memory, ProblemCode, Reading } from "./types";

/** An answer that is no page, by its number. */
export function statusProblem(status: number): ProblemCode | null {
  if (status >= 200 && status < 300) return null;
  if (status === 404 || status === 410) return "gone";
  if (status === 401) return "sign_in";
  if (status === 407) return "offline"; // the network's own gate, not the site
  if (status === 408) return "slow";
  if (status === 429) return "slow_down";
  return status >= 500 ? "site_error" : "refused";
}

/** A plain request that brought no answer: what the host said of it (`net.fetch`, crates/mini-caps/src/net.rs). */
export function errorProblem(e: { code?: string; message?: string; detail?: { reason?: string } } | null | undefined): ProblemCode {
  const code = e?.code ?? "", words = e?.message ?? "";
  if (code === "timeout") return "slow";
  if (code === "forbidden") return "not_public";
  if (e?.detail?.reason === "certificate") return "unsafe";
  if (/larger than/.test(words)) return "too_large";
  if (/no such address|failed to lookup address|dns error/i.test(words)) return "no_site";
  if (code === "upstream_error" || code === "invalid_input") return "offline";
  return /^capability_|^denied|^request_/.test(code) ? "not_allowed" : "mini_error";
}

/** Below this many words a page is a shell its script has yet to fill, a robot check, or nothing. */
const FEW = 25;
/** A page with more words than this is a page, also when it speaks of errors or sign-ins. */
const NOTICE = 150;
const HUMAN = /just a moment|verify(ing)? (that )?you('| a)re (a )?human|are you a (robot|human)|checking (your|if the site)|unusual traffic|captcha|security check|pardon our interruption/i;
const REFUSED = /access (is |to this page (has been )?)?denied|request blocked|enable (javascript|cookies)/i;
const SCRIPT_ONLY = /(enable|requires?|needs?|turn on|without) (your )?javascript|javascript (is )?(disabled|required|not enabled)/i;
// What a page's own name says when a site answers "200, all well" to a page that is not there, or while it is being worked on.
const GONE = /\b(404|410)\b|\b(page|item|listing|product|article|content) (was |is |could )?(not|no longer|cannot|can't) (be )?(found|available|exist)|\bnot found\b|\bno longer (exists|available)\b|nicht gefunden|introuvable|no encontrada|non trovata|não encontrada/i;
const DOWN = /\b50[0234]\b|\b(down for|under|scheduled) maintenance\b|\btemporarily unavailable\b|\bservice unavailable\b|\bbad gateway\b|\binternal server error\b|wartungsarbeiten/i;

interface At { host: string; path: string; front: boolean }
const at = (url: string): At | null => {
  try {
    const u = new URL(url), path = u.pathname.replace(/\/(index\.[a-z]+)?$/i, "").toLowerCase();
    // "/en" and "/de-at" are front pages too.
    return { host: u.hostname.replace(/^www\./, ""), path, front: !u.search && /^(\/[a-z]{2}([-_][a-z]{2})?)?$/.test(path) };
  } catch { return null; }
};

/** How much of the page as it was is still on it: 0 none of its lines, 1 all of them. */
export function stillThere(before: readonly string[], now: readonly string[]): number {
  const was = new Set(before), is = new Set(now);
  return was.size ? [...was].filter((l) => is.has(l)).length / was.size : 0;
}

/**
 * What is wrong with a page that did arrive, or null when it is fine to judge. `before` is the page as it was at the last good check:
 * most of it still there is the page, whatever else is on it, and none of it at another address is another page.
 */
export function readingProblem(r: Reading, asked = r.url, before?: Memory): ProblemCode | null {
  const kept = before && before.via === r.via && before.lines.length ? stillThere(before.lines, r.lines) : undefined;
  if (kept !== undefined && kept >= 0.9) return null;
  const from = at(asked), to = at(r.url), went = !!from && !!to && (from.host !== to.host || from.path !== to.path);
  if (r.check === "page") return "human_check";
  if (went && looksSignedIn(r.url) && !looksSignedIn(asked)) return "sign_in";
  // From a page to the site's front page: how many shops say that it is gone.
  if (went && from.host === to.host && to.front && !from.front && from.path.length > 3) return "gone";
  // Only an address that used to stay where it was can move. "Latest post" leads to another page every time, and that is news.
  const was = before?.url ? at(before.url) : null, stayed = !!was && was.host === from?.host && was.path === from.path;
  if (went && kept !== undefined && kept < 0.5 && stayed) return "moved";
  const words = wordsOn(r.lines, 400), all = `${r.title}\n${r.lines.slice(0, 40).join("\n")}`;
  if (r.password && (words < NOTICE || looksSignedIn(r.url))) return "sign_in";
  if (words < 120 && (HUMAN.test(all) || (r.check === "box" && (words < FEW || (kept !== undefined && kept < 0.3))))) return "human_check";
  if (words < 120 && REFUSED.test(all) && !SCRIPT_ONLY.test(all)) return "refused";
  if (words < NOTICE) {
    if (GONE.test(r.title)) return "gone";
    if (DOWN.test(r.title)) return "site_error";
  }
  if (words === 0 || (words < FEW && (SCRIPT_ONLY.test(`${all}\n${r.extra.join("\n")}`) || r.via === "fetch"))) return "empty";
  return null;
}

/**
 * Problems of a plain request that opening the page may get past: the page needs its scripts, or lets only a browser in. A check that
 * you are human is not among them: Mini leaves it to the person.
 */
export const worthOpening = (p: ProblemCode): boolean => p === "empty" || p === "refused" || p === "sign_in";

/** Far less on the page than last time: half loaded, a notice in its place, or truly emptied. A second look decides. */
export function muchLess(before: Memory | undefined, now: Reading): boolean {
  if (!before || before.via !== now.via) return false;
  const was = sizeOf(before.lines);
  return was >= 600 && sizeOf(now.lines) < was * 0.25;
}

const LASTING: ReadonlySet<ProblemCode> = new Set<ProblemCode>(["gone", "moved", "sign_in", "human_check", "refused", "unsafe", "too_large", "not_a_page", "part_gone", "table_gone", "not_public", "never_kept", "blocked", "not_allowed", "no_model"]);
/** Problems that stay until the person does something. The others pass by themselves, or don't. */
export const lasting = (p: ProblemCode): boolean => LASTING.has(p);
