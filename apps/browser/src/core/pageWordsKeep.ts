// Find pages by what they said (Labs, `labsPageWords`; docs/design/find-by-words.md): which pages may be kept. Only what a person
// read and anyone could have read. When in doubt, no. The lists of banks, health, mail and sign-in pages are the ones Look again
// goes by (core/lookAgain.ts), so a site a person excluded there is excluded here, and the other way round. Pure.
import probe from "./pageWords.page.js?raw";
import { looksSignedIn, normalisePageUrl, onNeverList, siteOf } from "./lookAgain";
import { signedInEntryFor, type SignedInSite } from "./lookAgainSignedIn";
import { urlLooksSecret } from "./share";
import { isLocalHost } from "./url";

/** Why a page's words are not kept. `mine` and `signed-in` are the person's to change. */
export type LeftOut = "mine" | "signed-in" | "private-kind" | "near" | "results" | "secret" | "no-copy" | "box" | "personal" | "short";

/** Web apps that show one person's messages, files and plans at addresses that look like any other. */
const PERSONAL_HOSTS = [
  "web.whatsapp.com", "web.telegram.org", "messages.google.com", "chat.google.com", "discord.com", "slack.com", "teams.microsoft.com",
  "teams.live.com", "messenger.com", "docs.google.com", "drive.google.com", "calendar.google.com", "keep.google.com", "photos.google.com",
  "contacts.google.com", "meet.google.com", "onedrive.live.com", "sharepoint.com", "office.com", "dropbox.com", "notion.so", "trello.com",
  "asana.com", "linear.app", "atlassian.net", "figma.com", "chatgpt.com", "claude.ai", "gemini.google.com", "copilot.microsoft.com",
  "zoho.com", "zoho.eu", "zoho.in", "ring.com", "tinder.com", "bumble.com", "hinge.co", "grindr.com",
];
/** Host names of tools people use at work or for themselves: kept only when the page says it is an article. */
const TOOL_HOST = /^(app|apps|chat|calendar|messages?|intranet|crm|hr|payroll|erp|vpn|meet|console|my[a-z]*)\./i;
const SEARCH_PATH = /\/(search|suche|recherche|buscar|busca|zoeken|results|s|web|find)(\.[a-z]+)?\/?$/i;
const SEARCH_WORD = /^(q|query|search|search_query|s|k|p|text|wd|keywords?|suche)$/i;
const SEARCH_SITE = /(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|search\.yahoo\.com|ecosia\.org|startpage\.com|qwant\.com|search\.brave\.com|baidu\.com|yandex\.[a-z.]+|naver\.com|kagi\.com|perplexity\.ai)$/i;
/** Names a home or office network gives its own machines. */
const NEAR = /\.(local|lan|home|internal|intranet|corp|home\.arpa|test|localhost)$/i;

let nearAllowed = false;
/** Tests only: pages served by this computer count as ordinary ones. */
export function allowNearForTests(on: boolean): void { nearAllowed = on; }

/** The page as it is filed: its address without the part after # and without what only says where a click came from. */
export const pageAddress = normalisePageUrl;

export interface KeepRules { never: readonly string[]; signedIn: readonly SignedInSite[] }

/** Why this address is never kept, before anything is asked of the page; null when it may be. */
export function addressLeftOut(url: string, rules: KeepRules): LeftOut | null {
  const page = normalisePageUrl(url), host = page && siteOf(page);
  if (!page || !host) return "private-kind";
  if (rules.never.some((n) => host === n || host.endsWith(`.${n}`))) return "mine";
  if (!nearAllowed && (isLocalHost(host) || NEAR.test(host) || host.startsWith("["))) return "near";
  if (onNeverList(page) || looksSignedIn(page) || PERSONAL_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return "private-kind";
  if (signedInEntryFor(rules.signedIn, host)) return "signed-in";
  if (urlLooksSecret(url)) return "secret";
  const u = new URL(page);
  const asked = [...u.searchParams.keys()].some((k) => SEARCH_WORD.test(k));
  if (asked && (SEARCH_SITE.test(host) || SEARCH_PATH.test(u.pathname))) return "results";
  return null;
}

/** What the page answered about itself. */
export interface PageSigns { url: string; box: boolean; hiddenBox: boolean; leave: boolean; editor: boolean; inbox: boolean; article: boolean; noCopy: boolean; scrolled: boolean }
/** The script without the words above it: an engine may put `return` in front. */
export const PAGE_SIGNS_SCRIPT = probe.slice(probe.indexOf("(() => {")).trim();
/** The page's answer, as untrusted input: null for anything that is not one. */
export function readSigns(raw: unknown): PageSigns | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const flags = ["box", "hiddenBox", "leave", "editor", "inbox", "article", "noCopy", "scrolled"] as const;
  if (typeof r.url !== "string" || r.url.length > 20_000 || flags.some((f) => typeof r[f] !== "boolean")) return null;
  return r as unknown as PageSigns;
}

/**
 * Why a page that may be kept by its address is left out after all. A page behind or with a password, a code or a card box never
 * is kept. One that may be about one person (a way to sign out, a box to write in, a count of unread mail, a sign-in out of sight)
 * is kept only when it says itself that it is an article: that is written for everyone.
 */
export function signsLeftOut(url: string, s: PageSigns): LeftOut | null {
  if (s.box) return "box";
  if (s.noCopy) return "no-copy";
  const host = siteOf(url) ?? "";
  if ((s.hiddenBox || s.leave || s.editor || s.inbox || TOOL_HOST.test(host)) && !s.article) return "personal";
  return null;
}

/** What the page's own response said about copies (webview `docCache`); an engine that cannot say answers null. */
export const responseLeftOut = (r: { noStore: boolean | null; private: boolean | null } | null | undefined): LeftOut | null =>
  r?.noStore === true || r?.private === true ? "no-copy" : null;
