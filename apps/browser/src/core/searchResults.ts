// The pure half of browser.search.v1: turns the candidates the results page gave (core/scripts.ts searchScript) into a short,
// clean list, and says why a page gave none. No DOM and no host calls, so fixtures can test it. Everything in a result comes
// from a third party's page: nothing here is ever worded into a hint or an error.
import { INVISIBLE } from "./injection";

export interface SearchResult { title: string; url: string; snippet: string }
export interface RawCandidate { title: string; href: string; snippet: string }
/** What searchScript returns: the page's host, the heading links it found in page order, and the start of the page's text. */
export interface RawSearchPage { host: string; candidates: RawCandidate[]; text: string }
export type SearchFailure = "blocked" | "no_results" | "unreadable";

const TITLE_MAX = 200;
const SNIPPET_MAX = 300;
const URL_MAX = 2000;
/** The whole list stays about this long, so a ten-result answer cannot flood the Agent's context. */
const OUTPUT_MAX = 9000;

/** Words a page shows when it wants a person, not a program (checks, unusual-traffic and consent walls). */
const BLOCKED_RE = /unusual traffic|captcha|not a robot|verify (?:that )?you(?:'re| are) (?:a )?(?:human|person)|are you a (?:human|robot|person)|before you continue|systems have detected/i;

/** The site a host belongs to: its last two labels, three under a short country suffix (example.co.uk). Mirrors `reg` in searchScript. */
export function registrableHost(host: string): string {
  const labels = host.toLowerCase().split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const [second = "", last = ""] = labels.slice(-2);
  return labels.slice(last.length === 2 && second.length <= 3 ? -3 : -2).join(".");
}

const parseUrl = (s: string): URL | null => { try { return new URL(s); } catch { return null; } };
const isWeb = (u: URL) => u.protocol === "https:" || u.protocol === "http:";

/** Google /url?q=, DuckDuckGo /l/?uddg= and Bing /ck/a?u=a1<base64>: the address a result stands for, never fetched. */
function redirectTarget(u: URL): string | null {
  const host = u.hostname.toLowerCase();
  if (/(^|\.)google\.[a-z.]+$/.test(host) && u.pathname === "/url") return u.searchParams.get("q") ?? u.searchParams.get("url");
  if (/(^|\.)duckduckgo\.com$/.test(host) && /^\/l\/?$/.test(u.pathname)) return u.searchParams.get("uddg");
  if (/(^|\.)bing\.com$/.test(host) && u.pathname === "/ck/a") {
    const v = u.searchParams.get("u");
    if (!v?.startsWith("a1")) return null;
    try {
      const b64 = v.slice(2).replace(/-/g, "+").replace(/_/g, "/");
      return atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    } catch { return null; }
  }
  return null;
}

/** True for the three engines' own redirect addresses, which stand for another site even when they cannot be decoded. */
function isRedirectShape(u: URL): boolean {
  const host = u.hostname.toLowerCase();
  return (/(^|\.)google\./.test(host) && u.pathname === "/url") || (/(^|\.)duckduckgo\.com$/.test(host) && /^\/l\/?$/.test(u.pathname)) || (/(^|\.)bing\.com$/.test(host) && u.pathname === "/ck/a");
}

/** An engine redirect turned into the web address it points to (decoded once); anything else, or a target that is not http(s), comes back unchanged. */
export function unwrapRedirect(href: string): string {
  const u = parseUrl(href);
  if (!u) return href;
  const target = redirectTarget(u);
  const t = target ? parseUrl(target) : null;
  return t && isWeb(t) ? t.href : href;
}

const isControl = (ch: string) => { const n = ch.charCodeAt(0); return n < 32 || (n >= 127 && n <= 159); };
/** Control characters become a space, then runs of white space one space (C0 and C1, found by code so no pattern holds them). */
export const spaceOutControls = (s: string): string => Array.from(s, (ch) => (isControl(ch) ? " " : ch)).join("").replace(/\s+/g, " ").trim();
const clean = (s: unknown): string => spaceOutControls((typeof s === "string" ? s : "").replace(INVISIBLE, ""));
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** The page's candidates as a clean list: web addresses only, redirects unwrapped, the engine's own links dropped, repeats removed, page order kept. */
export function parseResults(raw: RawSearchPage | null | undefined, limit: number): SearchResult[] {
  if (!raw || typeof raw.host !== "string" || !Array.isArray(raw.candidates)) return [];
  const engine = registrableHost(raw.host);
  const seen = new Set<string>();
  const out: SearchResult[] = [];
  let size = 0;
  for (const c of raw.candidates) {
    if (out.length >= limit) break;
    if (!c || typeof c.href !== "string" || c.href.length > URL_MAX) continue;
    const title = cut(clean(c.title), TITLE_MAX);
    if (!title) continue;
    const unwrapped = unwrapRedirect(c.href);
    const u = parseUrl(unwrapped);
    if (!u || !isWeb(u) || u.username || u.password) continue;
    // An engine redirect that cannot be decoded is still a normal link to another site; any other link back to the engine is its own page.
    if (registrableHost(u.hostname) === engine && !(unwrapped === c.href && isRedirectShape(u))) continue;
    u.hash = "";
    if (u.href.length > URL_MAX || seen.has(u.href)) continue;
    const result = { title, url: u.href, snippet: cut(clean(c.snippet), SNIPPET_MAX) };
    const add = result.title.length + result.url.length + result.snippet.length;
    if (out.length && size + add > OUTPUT_MAX) break;
    seen.add(u.href);
    size += add;
    out.push(result);
  }
  return out;
}

/** Why a page gave no results: not readable at all, a check for a person, or really nothing found. Decided here, never by the model. */
export function classifyFailure(raw: RawSearchPage | null | undefined): SearchFailure {
  if (!raw || typeof raw.host !== "string" || !raw.host || typeof raw.text !== "string") return "unreadable";
  return BLOCKED_RE.test(raw.text) ? "blocked" : "no_results";
}
