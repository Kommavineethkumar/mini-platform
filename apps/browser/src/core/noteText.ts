// What the Browser's reading actions say in words, ready to save as a note: `text` beside today's `bookmarks`, `entries` and
// `markdown`. Pure. Links are made by `markdownLink` (tabsMarkdown.ts), so a page's title stays one clean, escaped line.
import { historyUrlKey } from "./history";
import { EXPORT_CHARS_AGENT, markdownLink } from "./tabsMarkdown";
import type { HistoryEntry } from "./types";
import { parseUrl } from "./url";

/** A Markdown list from `tabsMarkdown` without its first heading ("# Open tabs"): the note it goes into has its own title. */
export const withoutTop = (markdown: string): string => markdown.replace(/^# [^\n]*\n+/, "");

const SEARCH_HOST = /^(?:www\.|search\.|html\.|lite\.|[a-z]{2}\.)?(?:google\.[a-z.]{2,6}|bing\.com|duckduckgo\.com|search\.yahoo\.com|yahoo\.com|ecosia\.org|startpage\.com|search\.brave\.com|brave\.com|qwant\.com|kagi\.com|baidu\.com|yandex\.[a-z.]{2,6}|perplexity\.ai)$/;
const SEARCH_WORDS = /[?&](?:q|p|query|text|wd)=/;
/** A page of results of a search engine: what was looked for, not what was read. */
export function isSearchPage(url: string): boolean {
  const u = parseUrl(url);
  return !!u && SEARCH_HOST.test(u.host) && SEARCH_WORDS.test(u.search);
}

const SIGN_IN_HOST = /^(?:accounts?|login|signin|sign-in|auth|sso|idp|identity|passport)\./;
const SIGN_IN_PATH = /\/(?:log[-_]?(?:in|out)|sign[-_]?(?:in|out|up)|logon|oauth2?|openid|saml2?|sso|auth(?:enticate|orize|entication|orization)?|callback|password[-_]?reset|reset[-_]?password|forgot(?:[-_]password)?|two-factor|2fa|mfa|otp|verify)(?:\.[a-z]+)?(?:\/|$)/i;
const SECRET_PARAM = /[?&#](?:code|token|access_token|id_token|refresh_token|auth|session|sessionid|sid|otp|password|secret|signature|sig|key|api_?key|samlresponse|reset_token)=/i;
/** A sign-in, sign-out or password page, or an address that carries a code or a key: never copied into a note. */
export function isSignInPage(url: string): boolean {
  const u = parseUrl(url);
  return !!u && (SIGN_IN_HOST.test(u.host) || SIGN_IN_PATH.test(u.pathname) || SECRET_PARAM.test(url) || u.href.slice(0, u.href.indexOf(u.host)).includes("@"));
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Thu 24 Dec", by hand: the worker's runtime ignores the options of `toLocaleDateString`. */
const dayOf = (at: number): string => { const d = new Date(at); return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`; };

/**
 * Pages by the day they were last opened, newest first, one line for each address. Search results, sign-in pages and what is
 * not a web page are left out. It stops before `max` characters, and says how many pages that left out.
 */
export function historyText(entries: readonly HistoryEntry[], max = EXPORT_CHARS_AGENT): string {
  const seen = new Set<string>();
  const rows: { day: string; line: string }[] = [];
  for (const e of entries) {
    const key = historyUrlKey(e.url);
    if (seen.has(key) || isSearchPage(e.url) || isSignInPage(e.url)) continue;
    const link = markdownLink(e.title, e.url);
    if (!link) continue;
    seen.add(key);
    rows.push({ day: dayOf(e.visitedAt), line: `- ${link}` });
  }
  let out = "", day = "", shown = 0;
  for (const r of rows) {
    const piece = r.day === day ? `\n${r.line}` : `${out ? "\n\n" : ""}## ${r.day}\n\n${r.line}`;
    if (out.length + piece.length > max) break;
    out += piece;
    day = r.day;
    shown++;
  }
  const left = rows.length - shown;
  return left ? `${out}${out ? "\n\n" : ""}${left} more ${left === 1 ? "page is" : "pages are"} not listed here.` : out;
}
