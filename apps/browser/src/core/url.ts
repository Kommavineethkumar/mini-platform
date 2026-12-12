// Omnibox parsing: URL vs search vs internal page.
import type { SearchEngine } from "./types";

export interface ParsedUrl { href: string; protocol: string; host: string; pathname: string; search: string }

// Bound both keys and normalized URLs. Escaping non-ASCII paths can greatly expand them.
const PARSE_URL_CACHE_MAX = 2048;
const CACHE_URL_LENGTH = 512;
const parseUrlCache = new Map<string, ParsedUrl>();

/** Use the native URL parser where available and an HTTP(S) subset in QuickJS. */
export function parseUrl(raw: string): ParsedUrl | null {
  const short = raw.length <= CACHE_URL_LENGTH;
  const hit = short ? parseUrlCache.get(raw) : undefined;
  if (hit !== undefined) return hit;
  let parsed: ParsedUrl | null;
  const URLCtor = (globalThis as { URL?: typeof URL }).URL;
  if (URLCtor) {
    try { const u = new URLCtor(raw); parsed = { href: u.href, protocol: u.protocol, host: u.host, pathname: u.pathname, search: u.search }; } catch { parsed = null; }
  } else {
    const m = /^(https?):\/\/([^/?#\s]+)([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(raw.trim());
    if (!m) {
      parsed = null;
    } else {
      const protocol = `${m[1].toLowerCase()}:`;
      const hostStart = m[2].lastIndexOf("@") + 1;
      const host = m[2].slice(hostStart).toLowerCase();
      const authority = m[2].slice(0, hostStart) + host;
      const pathname = (m[3] || "/").replace(/ /g, "%20");
      const search = (m[4] ?? "").replace(/ /g, "%20");
      parsed = { href: `${protocol}//${authority}${pathname}${search}${m[5] ?? ""}`, protocol, host, pathname, search };
    }
  }
  // Keep credentials, search terms and fragments out of the shared cache.
  if (short && parsed && parsed.href.length <= CACHE_URL_LENGTH && isWebUrl(raw) && !/[?#@]/.test(raw)) {
    if (parseUrlCache.size >= PARSE_URL_CACHE_MAX) parseUrlCache.clear();
    parseUrlCache.set(raw, parsed);
  }
  return parsed;
}

export const INTERNAL_SCHEME = "mini://";
export type InternalPage = "newtab" | "history" | "bookmarks" | "extensions";
const INTERNAL_PAGES: InternalPage[] = ["newtab", "history", "bookmarks", "extensions"];

export const SEARCH_URLS: Record<SearchEngine, string> = {
  duckduckgo: "https://duckduckgo.com/?q=",
  google: "https://www.google.com/search?q=",
  bing: "https://www.bing.com/search?q=",
};

export type Parsed =
  | { kind: "empty" }
  | { kind: "url"; url: string }
  | { kind: "search"; url: string; query: string }
  | { kind: "internal"; url: string; page: InternalPage };

const BLOCKED_SCHEMES = new Set(["javascript", "data", "vbscript", "blob", "file", "view-source", "chrome", "about"]);
/** Known non-web schemes: these win over the "host:port" reading ("javascript:1" is not a host). */
const OTHER_SCHEMES = new Set(["mailto", "tel", "sms", "ftp", "ws", "wss", "magnet", "ssh", "git", "intent"]);
const SCHEME_RE = /^([a-z][a-z0-9+.-]*):/i;
const HOST_PORT_RE = /^[^\s/?#:]+:\d{1,5}(?:[/?#]|$)/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/i;
const LOCAL_SUFFIX_RE = /\.(?:local|localhost|test|internal|lan|home)$/i;

export function searchUrl(query: string, engine: SearchEngine = "duckduckgo"): string {
  return SEARCH_URLS[engine] + encodeURIComponent(query).replace(/%20/g, "+");
}

/** Split "host[:port]" out of an authority-like string (no scheme). Returns the bare host. */
function bareHost(authority: string): string {
  const a = authority.replace(/^[^@]*@/, "");
  if (a.startsWith("[")) return a.slice(0, a.indexOf("]") + 1);
  return a.replace(/:\d+$/, "");
}

/** The `host` that `vault/fill` needs to answer an HTTP-auth prompt (CONTRACT § 3): the prompt's host without the port. */
export const authHost = (authority: string): string => bareHost(authority).toLowerCase();

export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === "localhost" || h === "[::1]" || IPV4_RE.test(h) || LOCAL_SUFFIX_RE.test(h) || !h.includes(".");
}

function looksLikeHost(authority: string): boolean {
  const h = bareHost(authority);
  if (!h) return false;
  // "devbox:8080": a single label is a host only when the person gave a port
  if (!h.includes(".") && /^[a-z0-9-]+$/i.test(h) && /:\d{1,5}$/.test(authority.replace(/^[^@]*@/, ""))) return true;
  if (h.toLowerCase() === "localhost" || LOCAL_SUFFIX_RE.test(h)) return true;
  if (h.startsWith("[") && h.endsWith("]")) return /^\[[0-9a-f:.]+\]$/i.test(h);
  if (IPV4_RE.test(h)) return h.split(".").every((n) => Number(n) <= 255);
  return DOMAIN_RE.test(h);
}

export function internalPage(url: string): InternalPage | null {
  if (!url.startsWith(INTERNAL_SCHEME)) return null;
  const p = url.slice(INTERNAL_SCHEME.length).replace(/[/?#].*$/, "") as InternalPage;
  return INTERNAL_PAGES.includes(p) ? p : null;
}
export const isInternal = (url: string) => internalPage(url) !== null;

/**
 * Decide what the person meant by what they typed.
 * - "localhost:3000", "192.168.0.1:8080/x", "example.com", "https://x.dev" -> url
 * - "mini://history" -> internal
 * - explicit HTTP(S) URLs allow spaces after the authority. Other text with spaces is a search.
 * - javascript:, data:, file: ... -> search (never navigated to)
 */
export function parseInput(raw: string, engine: SearchEngine = "duckduckgo"): Parsed {
  const query = raw.trim();
  if (!query) return { kind: "empty" };
  const search = (): Parsed => ({ kind: "search", url: searchUrl(query, engine), query });
  let text = query;

  if (/\s/.test(text)) {
    // An explicit HTTP(S) address can contain pasted spaces after the host. Keep it out of search.
    if (!/^https?:\/\/[^\s/?#]+[/?#]/i.test(text) || /[^\S ]/.test(text)) return search();
    text = text.replaceAll(" ", "%20");
  }

  const internal = internalPage(text.toLowerCase());
  if (internal) return { kind: "internal", url: INTERNAL_SCHEME + internal, page: internal };

  const scheme = SCHEME_RE.exec(text);
  const known = scheme ? BLOCKED_SCHEMES.has(scheme[1]!.toLowerCase()) || OTHER_SCHEMES.has(scheme[1]!.toLowerCase()) : false;
  const hostPort = !known && HOST_PORT_RE.test(text);
  if (scheme && !hostPort) {
    const s = scheme[1]!.toLowerCase();
    if (BLOCKED_SCHEMES.has(s)) return search();
    if (s === "http" || s === "https") {
      const rest = text.slice(scheme[0].length).replace(/^\/\//, "");
      const authority = rest.replace(/[/?#].*$/, "");
      if (!looksLikeHost(authority)) return search();
      const u = parseUrl(text);
      return u ? { kind: "url", url: u.href } : search();
    }
    // mailto:, tel:, ftp: ... are not browsable here
    return search();
  }

  const authority = text.replace(/^\/\//, "").replace(/[/?#].*$/, "");
  if (!looksLikeHost(authority)) return search();
  const proto = isLocalHost(bareHost(authority)) ? "http://" : "https://";
  const u = parseUrl(proto + text.replace(/^\/\//, ""));
  return u ? { kind: "url", url: u.href } : search();
}

export function hostOf(url: string): string {
  const u = parseUrl(url);
  return u ? u.host.replace(/^www\./, "") : "";
}

/** "github.com/mini/pull/18" – host and path, no scheme, no trailing slash. */
export function displayUrl(url: string): string {
  if (isInternal(url)) return url;
  const u = parseUrl(url);
  if (!u) return url;
  return u.host.replace(/^www\./, "") + (u.pathname + u.search).replace(/\/$/, "");
}

/** Key used to compare URLs for de-duplication: no scheme, www, fragment or trailing slash. */
export function urlKey(url: string): string {
  const u = parseUrl(url);
  return u ? (u.host.replace(/^www\./, "") + u.pathname.replace(/\/$/, "") + u.search).toLowerCase() : url.toLowerCase();
}

export function isWebUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

/** Normalise a URL given by an agent or API caller: must be http(s) (a bare host is accepted). */
export function normalizeWebUrl(raw: string): string | null {
  const p = parseInput(raw);
  return p.kind === "url" ? p.url : null;
}

/** What a tab is called in lists: its title, else its host, else the address. Internal pages have fixed names. */
export function pageTitle(t: { title: string; url: string }): string {
  if (t.url.startsWith(INTERNAL_SCHEME)) {
    const p = t.url.slice(INTERNAL_SCHEME.length);
    return p === "history" ? "History" : p === "bookmarks" ? "Bookmarks" : p === "extensions" ? "Extensions" : "New tab";
  }
  return t.title || hostOf(t.url) || t.url;
}

export type Security = "secure" | "insecure" | "local" | "internal" | "none";
/** What the lock in the address field says about a page. */
export function securityOf(url: string): Security {
  if (!url) return "none";
  if (isInternal(url)) return "internal";
  if (/^https:\/\//i.test(url)) return "secure";
  if (/^http:\/\//i.test(url)) return isLocalHost(hostOf(url).replace(/:\d+$/, "")) ? "local" : "insecure";
  return "none";
}

/** The address field shows the domain only (full address while it is being edited). */
export function fieldText(url: string): string {
  if (!url || url === INTERNAL_SCHEME + "newtab") return "";
  if (isInternal(url)) return pageTitle({ title: "", url });
  return hostOf(url) || url;
}
