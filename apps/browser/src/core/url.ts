// Omnibox parsing: URL vs search vs internal page.
import type { CustomSearch, SearchChoice, SearchEngine } from "./types";

export interface ParsedUrl { href: string; protocol: string; host: string; pathname: string; search: string }

// Bound both keys and normalized URLs. Escaping non-ASCII paths can greatly expand them.
const PARSE_URL_CACHE_MAX = 2048;
const CACHE_URL_LENGTH = 512;
const parseUrlCache = new Map<string, ParsedUrl>();

// Lookup table for fast ASCII URL path/query/hash safety (zero regex overhead).
// 1 = safe in path/query/hash (not space/control/quote/angle/backslash/backtick/brace/caret/pipe)
// 2 = safe in query/hash only (excludes `'`)
const URL_CHAR_SAFE = new Uint8Array(128);
for (let c = 0x21; c <= 0x7e; c++) URL_CHAR_SAFE[c] = 1;
for (const bad of [34 /* " */, 60 /* < */, 62 /* > */, 92 /* \ */, 94 /* ^ */, 96 /* ` */, 123 /* { */, 124 /* | */, 125 /* } */]) {
  URL_CHAR_SAFE[bad] = 0;
}
URL_CHAR_SAFE[39 /* ' */] = 2; // safe in path, encoded in query only on special cases (bail in query)

/**
 * Zero-regex linear charCode fast path for canonical lowercase ASCII http(s) URLs without
 * credentials, ports, dot-segments, non-ASCII, or characters needing percent-encoding.
 * Falls back to WHATWG `new URL()` for everything else.
 */
function fastParseHttpUrl(raw: string): ParsedUrl | null {
  const len = raw.length;
  if (len < 11 || len > 2048) return null;
  let i: number;
  let protocol: string;
  if (raw.charCodeAt(0) === 104 && raw.charCodeAt(1) === 116 && raw.charCodeAt(2) === 116 && raw.charCodeAt(3) === 112) {
    if (raw.charCodeAt(4) === 115 && raw.charCodeAt(5) === 58 && raw.charCodeAt(6) === 47 && raw.charCodeAt(7) === 47) {
      protocol = "https:";
      i = 8;
    } else if (raw.charCodeAt(4) === 58 && raw.charCodeAt(5) === 47 && raw.charCodeAt(6) === 47) {
      protocol = "http:";
      i = 7;
    } else {
      return null;
    }
  } else {
    return null;
  }

  // Host: lowercase [a-z0-9.-]+ with at least one dot, no empty labels, and alphabetic TLD.
  const hostStart = i;
  let lastDot = -1;
  let prevDot = true;
  while (i < len) {
    const c = raw.charCodeAt(i);
    if (c === 47 /* / */ || c === 63 /* ? */ || c === 35 /* # */) break;
    if ((c >= 97 && c <= 122) || (c >= 48 && c <= 57)) {
      prevDot = false;
    } else if (c === 46 /* . */) {
      if (prevDot) return null;
      lastDot = i;
      prevDot = true;
    } else if (c === 45 /* - */) {
      if (prevDot) return null;
    } else {
      return null;
    }
    i++;
  }
  const hostEnd = i;
  if (lastDot <= hostStart || prevDot || raw.charCodeAt(hostEnd - 1) === 45) return null;
  // Require purely alphabetic TLD (len 2..24) so numeric/IPv4 forms always use WHATWG URL.
  const tldLen = hostEnd - lastDot - 1;
  if (tldLen < 2 || tldLen > 24) return null;
  for (let k = lastDot + 1; k < hostEnd; k++) {
    const c = raw.charCodeAt(k);
    if (c < 97 || c > 122) return null;
  }
  const host = raw.slice(hostStart, hostEnd);

  // Pathname
  let hasPath = false;
  const pathStart = i;
  if (i < len && raw.charCodeAt(i) === 47 /* / */) {
    hasPath = true;
    let prevSlash = true;
    i++;
    while (i < len) {
      const c = raw.charCodeAt(i);
      if (c === 63 /* ? */ || c === 35 /* # */) break;
      if (c >= 128 || URL_CHAR_SAFE[c] === 0) return null;
      if (prevSlash && c === 46 /* . */) return null; // bail on "/." or "/.."
      prevSlash = c === 47;
      i++;
    }
  }
  const pathname = hasPath ? raw.slice(pathStart, i) : "/";

  // Search
  let search = "";
  if (i < len && raw.charCodeAt(i) === 63 /* ? */) {
    const qStart = i;
    i++;
    if (i === len || raw.charCodeAt(i) === 35 /* # */) return null; // bare "?" has search === ""
    while (i < len) {
      const c = raw.charCodeAt(i);
      if (c === 35 /* # */) break;
      if (c >= 128 || URL_CHAR_SAFE[c] !== 1) return null;
      i++;
    }
    search = raw.slice(qStart, i);
  }

  // Hash
  const hashStart = i;
  if (i < len && raw.charCodeAt(i) === 35 /* # */) {
    i++;
    while (i < len) {
      const c = raw.charCodeAt(i);
      if (c >= 128 || URL_CHAR_SAFE[c] === 0) return null;
      i++;
    }
  }
  const href = hasPath ? raw : `${protocol}//${host}/${search}${hashStart < len ? raw.slice(hashStart) : ""}`;
  return { href, protocol, host, pathname, search };
}

const NATIVE_URL = (globalThis as { URL?: typeof URL }).URL;

/** Use the native URL parser where available and an HTTP(S) subset in QuickJS. */
export function parseUrl(raw: string): ParsedUrl | null {
  const short = raw.length <= CACHE_URL_LENGTH;
  const hit = short ? parseUrlCache.get(raw) : undefined;
  if (hit !== undefined) return hit;
  const URLCtor = (globalThis as { URL?: typeof URL }).URL;
  let parsed: ParsedUrl | null = URLCtor === NATIVE_URL ? fastParseHttpUrl(raw) : null;
  if (parsed === null) {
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
  }
  // Keep credentials, search terms and fragments out of the shared cache.
  if (short && parsed && parsed.href.length <= CACHE_URL_LENGTH && isWebUrl(raw)
    && raw.indexOf("?") < 0 && raw.indexOf("#") < 0 && raw.indexOf("@") < 0) {
    if (parseUrlCache.size >= PARSE_URL_CACHE_MAX) parseUrlCache.clear();
    parseUrlCache.set(raw, parsed);
  }
  return parsed;
}

export const INTERNAL_SCHEME = "mini://";
export type InternalPage = "newtab" | "history" | "bookmarks" | "readlater" | "collections" | "answers" | "watched" | "extensions" | "compare" | "updates" | "data" | "apis";
const INTERNAL_PAGES: InternalPage[] = ["newtab", "history", "bookmarks", "readlater", "collections", "answers", "watched", "extensions", "compare", "updates", "data", "apis"];

export const SEARCH_URLS: Record<SearchEngine, string> = {
  duckduckgo: "https://duckduckgo.com/?q=",
  google: "https://www.google.com/search?q=",
  bing: "https://www.bing.com/search?q=",
};

const SEARCH_NAMES: Record<SearchEngine, string> = { duckduckgo: "DuckDuckGo", google: "Google", bing: "Bing" };

/** The engine's plain name for words on screen, or "the web" when the saved value is not one we know. */
export function searchName(engine: SearchChoice): string {
  if (typeof engine === "object" && engine !== null) return engine.name || "the web";
  return Object.hasOwn(SEARCH_NAMES, engine) ? SEARCH_NAMES[engine] : "the web";
}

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
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,24}|xn--[a-z0-9-]{2,59})$/i;
/** Endings in other scripts that make a name typed without https:// an address. "т.е" and "см.рис" have the shape of one and are words. */
const OTHER_ENDINGS = new Set(("рф рус дети москва онлайн сайт орг ком укр бел мкд срб қаз мон бг ею ελ ευ გე հայ ישראל "
  + "中国 中國 香港 台湾 台灣 新加坡 公司 网络 網絡 网址 在线 中文网 政务 公益 한국 닷컴 닷넷 みんな コム ไทย भारत বাংলা ভারত இந்தியா இலங்கை ලංකා "
  + "السعودية امارات مصر الاردن عمان قطر تونس المغرب الجزائر فلسطين سورية العراق البحرين موقع شبكة ایران پاکستان بھارت").split(" "));
/** Endings that no site has and files and code have: "package.json", "report.pdf" and "node.js" are searched for, not opened as sites. */
const FILE_ENDINGS = new Set("bmp cfg conf cpp css csv dll doc docx env exe gif heic html ini ipynb jpeg jpg js json jsx kt lock log mjs odt pdf php png ppt pptx rtf scss sql svg tsx txt vue wav webp xls xlsx xml yaml yml".split(" "));
/** An email address on its own: its words, not a site to sign in to under that name. */
const EMAIL_RE = /^[^\s@/?#:]+@[^\s@/?#:]+$/;
/** What some apps put around an address they copy (zero-width marks, text-direction marks): it can't be seen, and it is no part of the address. */
const UNSEEN_ENDS = /^[\s\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]+|[\s\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]+$/g;
const LOCAL_SUFFIX_RE = /\.(?:local|localhost|test|internal|lan|home)$/i;

export function searchUrl(query: string, engine: SearchChoice = "duckduckgo"): string {
  // A person's own engine gets standard encoding; a function replacement keeps `$` in the words from being read as a pattern.
  if (typeof engine === "object" && engine !== null) return engine.template.replaceAll("%s", () => encodeURIComponent(query));
  return SEARCH_URLS[engine] + encodeURIComponent(query).replace(/%20/g, "+");
}

const CUSTOM_ADDRESS_MAX = 500;
const CUSTOM_NAME_MAX = 40;
// Plain ASCII names only (xn-- for other scripts): no parser's own host rules, or a width-folded digit, can change the answer.
const CUSTOM_HOST_RE = /^([a-z0-9._-]+)(?::(\d{1,5}))?$/i;

/**
 * A search engine the person typed in: a name and an https address with `%s` (one to three times) where the words go.
 * Null for anything else: other schemes, credentials, a fragment, spaces, an IP, local or one-word host, a bad port.
 * The same answer with or without a global URL, so the host is checked here and not left to the parser.
 */
export function parseCustomSearch(name: unknown, address: unknown): CustomSearch | null {
  if (typeof name !== "string" || typeof address !== "string") return null;
  const template = address.trim();
  if (template.length > CUSTOM_ADDRESS_MAX || /[\s\\#]|\p{Cc}/u.test(template)) return null;
  const marks = template.split("%s").length - 1;
  if (marks < 1 || marks > 3 || !/^https:\/\//i.test(template)) return null;
  const authority = template.slice("https://".length).replace(/[/?#].*$/, "");
  if (authority.includes("@") || authority.includes("%s")) return null;
  if (parseUrl(template)?.protocol !== "https:") return null;
  // The host and port come from what was typed (an empty one, `%`, a bad character or a port past 65535 is refused here).
  const hostPort = CUSTOM_HOST_RE.exec(authority);
  if (!hostPort) return null;
  const [, rawHost = "", port] = hostPort;
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) return null;
  const hostname = rawHost.toLowerCase().replace(/\.+$/, "");
  // A last label that starts with a digit is a number in some spelling (127.1, 0x7f.1), never a real top-level name.
  if (!hostname || hostname.split(".").some((label) => !label) || isLocalHost(hostname) || /(?:^|\.)\d[^.]*$/.test(hostname)) return null;
  const cleaned = Array.from(name.replace(/\p{Cc}/gu, " ").trim()).slice(0, CUSTOM_NAME_MAX).join("").trim();
  return { name: cleaned || displayHost(`https://${hostname}/`), template };
}

/** Split "host[:port]" out of an authority-like string (no scheme). Returns the bare host. */
function bareHost(authority: string): string {
  const a = authority.replace(/^[^@]*@/, "");
  if (a.startsWith("[")) return a.slice(0, a.indexOf("]") + 1);
  return a.replace(/:\d+$/, "");
}

/** The `host` that `vault/fill` needs to answer an HTTP-auth prompt (CONTRACT § 3): the prompt's host without the port. */
export const authHost = (authority: string): string => bareHost(authority).toLowerCase();

/** An IPv4 address on this computer or a private network (10., 172.16–31., 192.168., 169.254., and 100.64–127. of a VPN), not one out on the internet. */
function isPrivateIPv4(h: string): boolean {
  const [a = 0, b = 0] = h.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

/** Whether a host is one of the person's own network, as far as its name says. Every IP address counts: `onOwnNetwork` leaves the public ones out. */
export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === "localhost" || h === "[::1]" || IPV4_RE.test(h) || LOCAL_SUFFIX_RE.test(h) || !h.includes(".");
}

/** `isLocalHost` without the IP addresses out on the internet: what is sent there over http can be read on its way. */
function onOwnNetwork(host: string): boolean {
  if (IPV4_RE.test(host)) return isPrivateIPv4(host);
  // 2000::/3 is the public part of IPv6; the rest is this computer, its network or a private one.
  return isLocalHost(host) && !/^\[[23][0-9a-f]{3}:/i.test(host);
}

/**
 * A name with letters of other scripts ("bücher.de", "пример.рф"). After https:// (`said`) also one that only an address is written as:
 * a single name on the person's own network ("intranet"), or one with an underscore in it.
 */
function looksLikeOtherHost(host: string, said: boolean): boolean {
  const labels = host.toLowerCase().split(".");
  const top = labels[labels.length - 1] ?? "";
  const plain = said ? /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/ : /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  const other = (l: string) => { try { return /[^\x00-\x7f]/.test(l) && !/^-|-$/.test(l) && idnTable().plain.test(l); } catch { return false; } };
  if (!labels.every((l) => plain.test(l) || other(l))) return false;
  if (labels.length === 1) return said && !/^\d+$/.test(top);
  return /^(?:[a-z]{2,24}|xn--[a-z0-9-]{2,59})$/.test(top) || (other(top) && (said || OTHER_ENDINGS.has(top)));
}

/** `said`: the person wrote http:// or https:// before it. */
function looksLikeHost(authority: string, said = false): boolean {
  // "example.com." is the same site, written with the dot that ends every full name (or a sentence).
  const h = bareHost(authority).replace(/(?<=[^.])\.$/, "");
  if (!h) return false;
  // "devbox:8080": a single label is a host only when the person gave a port
  if (!h.includes(".") && /^[a-z0-9-]+$/i.test(h) && /:\d{1,5}$/.test(authority.replace(/^[^@]*@/, ""))) return true;
  if (h.toLowerCase() === "localhost" || LOCAL_SUFFIX_RE.test(h)) return true;
  if (h.startsWith("[") && h.endsWith("]")) return /^\[[0-9a-f:.]+\]$/i.test(h);
  if (IPV4_RE.test(h)) return h.split(".").every((n) => Number(n) <= 255);
  return DOMAIN_RE.test(h) || looksLikeOtherHost(h, said);
}

export function internalPage(url: string): InternalPage | null {
  if (!url.startsWith(INTERNAL_SCHEME)) return null;
  const p = url.slice(INTERNAL_SCHEME.length).replace(/[/?#].*$/, "") as InternalPage;
  return INTERNAL_PAGES.includes(p) ? p : null;
}
export const isInternal = (url: string) => internalPage(url) !== null;

/** "localhost/…", "devbox:8080/…", "nas.local/…": a server's name, or any with a port, and then a path. */
function ownServerPath(text: string): boolean {
  const authority = /^([^\s/?#@]+)\//.exec(text)?.[1] ?? "";
  const host = bareHost(authority);
  return looksLikeHost(authority) && (host !== authority || host.toLowerCase() === "localhost" || LOCAL_SUFFIX_RE.test(host));
}

/**
 * Decide what the person meant by what they typed.
 * - "localhost:3000", "192.168.0.1:8080/x", "example.com", "https://x.dev" -> url
 * - "mini://history" -> internal
 * - explicit HTTP(S) URLs, and paths on a local server or a port, allow spaces after the authority. Other text with spaces is a search.
 * - javascript:, data:, file: ... -> search (never navigated to)
 * - an email address or a file's name on its own ("ada@example.com", "package.json") -> search
 */
export function parseInput(raw: string, engine: SearchChoice = "duckduckgo"): Parsed {
  const query = raw.replace(UNSEEN_ENDS, "");
  if (!query) return { kind: "empty" };
  const search = (): Parsed => ({ kind: "search", url: searchUrl(query, engine), query });
  let text = query;

  if (/\s/.test(text)) {
    // An explicit HTTP(S) address can contain pasted spaces after the host. Keep it out of search.
    // So can one of the person's own server ("localhost:8000/My notes.html"): no words are written like that.
    if ((!/^https?:\/\/[^\s/?#]+[/?#]/i.test(text) && !ownServerPath(text)) || /[^\S ]/.test(text)) return search();
    text = text.replaceAll(" ", "%20");
  }

  const internal = internalPage(text.toLowerCase());
  if (internal) return { kind: "internal", url: INTERNAL_SCHEME + internal, page: internal };

  const scheme = SCHEME_RE.exec(text);
  const known = scheme ? BLOCKED_SCHEMES.has(scheme[1].toLowerCase()) || OTHER_SCHEMES.has(scheme[1].toLowerCase()) : false;
  const hostPort = !known && HOST_PORT_RE.test(text);
  if (scheme && !hostPort) {
    const s = scheme[1].toLowerCase();
    if (BLOCKED_SCHEMES.has(s)) return search();
    if (s === "http" || s === "https") {
      const rest = text.slice(scheme[0].length).replace(/^\/\//, "");
      const authority = rest.replace(/[/?#].*$/, "");
      if (!looksLikeHost(authority, true)) return search();
      const u = parseUrl(text);
      return u ? { kind: "url", url: u.href } : search();
    }
    // mailto:, tel:, ftp: ... are not browsable here
    return search();
  }

  const authority = text.replace(/^\/\//, "").replace(/[/?#].*$/, "");
  if (!looksLikeHost(authority) || EMAIL_RE.test(text)) return search();
  const host = bareHost(authority);
  if (host === text && FILE_ENDINGS.has(text.slice(text.lastIndexOf(".") + 1).toLowerCase())) return search();
  const proto = isLocalHost(host) ? "http://" : "https://";
  const u = parseUrl(proto + text.replace(/^\/\//, ""));
  return u ? { kind: "url", url: u.href } : search();
}

export function hostOf(url: string): string {
  const u = parseUrl(url);
  if (!u) return "";
  return u.host.startsWith("www.") ? u.host.slice(4) : u.host;
}

// International names. The engine reports them as `xn--` text; a person should read `bücher.de`, unless the name could pass for another
// site. The rule mirrors ui/shell/src/state/trustModel.ts `isMixedScript` (spec 5.5 rule 4) but works per label: the shell's whole-host
// rule keeps every `xn--` name raw. It is kept in step by hand, not imported. Any doubt leaves the label in its `xn--` form.
// The tables are built on first use inside unicodeHost's try, so a runtime without \p{...} escapes only ever shows the raw host.
const IDN_SCRIPTS = ["Latin", "Cyrillic", "Greek", "Armenian", "Hebrew", "Arabic", "Thai", "Hangul", "Han", "Hiragana", "Katakana"];
const IDN_JAPANESE = ["Han", "Hiragana", "Katakana"];
const IDN_KOREAN = ["Han", "Hangul"];
// Cyrillic and Greek letters that look like Latin ones, and Latin-script letters that are not accented forms of a-z (ß æ ø œ đ ł ð þ).
const IDN_LOOKALIKES = "асеорхуіјѕӏԁԛԝһονριυ";
const IDN_LATIN_EXTRA = "ßæøœđłðþ";
let idnTables: { scripts: [string, RegExp][]; letter: RegExp; mark: RegExp; plain: RegExp } | null = null;

/** RFC 3492 decode of one `xn--` label, or null when it is not valid punycode. */
function punyDecode(label: string): string | null {
  if (label.length > 63) return null;
  const input = label.slice(4);
  const basic = Math.max(0, input.lastIndexOf("-"));
  const out: number[] = [];
  for (let j = 0; j < basic; j++) {
    const c = input.charCodeAt(j);
    if (c >= 0x80) return null;
    out.push(c);
  }
  let n = 128, i = 0, bias = 72;
  for (let at = basic > 0 ? basic + 1 : 0; at < input.length;) {
    const before = i;
    for (let w = 1, k = 36; ; k += 36) {
      if (at >= input.length) return null;
      const c = input.charCodeAt(at++);
      const digit = c >= 48 && c <= 57 ? c - 22 : c >= 65 && c <= 90 ? c - 65 : c >= 97 && c <= 122 ? c - 97 : 36;
      if (digit >= 36) return null;
      i += digit * w;
      if (i > 0x7fffffff) return null;
      const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
      if (digit < t) break;
      w *= 36 - t;
      if (w > 0x7fffffff) return null;
    }
    const len = out.length + 1;
    let delta = before === 0 ? Math.floor((i - before) / 700) : (i - before) >> 1;
    delta += Math.floor(delta / len);
    let step = 0;
    while (delta > 455) { delta = Math.floor(delta / 35); step += 36; }
    bias = step + Math.floor((36 * delta) / (delta + 38));
    n += Math.floor(i / len);
    i %= len;
    if (n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return null;
    out.splice(i++, 0, n);
  }
  return String.fromCodePoint(...out);
}

function idnTable() {
  idnTables ??= {
    scripts: IDN_SCRIPTS.map((s): [string, RegExp] => [s, new RegExp(`\\p{scx=${s}}`, "u")]),
    letter: /\p{L}/u,
    mark: /\p{M}/u,
    plain: /^[\p{L}\p{M}\p{N}-]+$/u,
  };
  return idnTables;
}

/** One label as a person sees it: decoded when it is safe to, else exactly as given. */
function labelShown(label: string): string {
  if (!label.startsWith("xn--")) return label;
  const text = punyDecode(label);
  if (!text || !/\P{ASCII}/u.test(text) || text !== text.normalize("NFC") || text !== text.toLowerCase()) return label;
  const t = idnTable();
  if (!t.plain.test(text)) return label;
  const letters = Array.from(text).filter(c => t.letter.test(c));
  let common: string[] | null = null;
  const used = new Set<string>();
  for (const c of letters) {
    const own = t.scripts.filter(([, re]) => re.test(c)).map(([s]) => s);
    if (!own.length) return label;
    for (const s of own) used.add(s);
    common = common ? common.filter(s => own.includes(s)) : own;
  }
  if (!common) return label;
  if (!common.length) {
    const within = (group: string[]) => [...used].every(s => group.includes(s));
    if (!within(IDN_JAPANESE) && !within(IDN_KOREAN)) return label;
  }
  if ((common.includes("Cyrillic") || common.includes("Greek")) && letters.every(c => IDN_LOOKALIKES.includes(c))) return label;
  if (common.includes("Latin")) {
    if (t.mark.test(text)) return label;
    for (const c of letters) {
      if (c < "\u0080" || IDN_LATIN_EXTRA.includes(c)) continue;
      const d = c.normalize("NFD");
      if (d.length < 2 || d.charCodeAt(0) >= 0x80 || !Array.from(d.slice(1)).every(m => t.mark.test(m))) return label;
    }
  }
  return text;
}

/** A host (optionally with a port) with its safe `xn--` labels decoded; anything else comes back unchanged. */
export function unicodeHost(host: string): string {
  if (!host.includes("xn--")) return host;
  try {
    const port = /:\d+$/.exec(host)?.[0] ?? "";
    return host.slice(0, host.length - port.length).split(".").map(labelShown).join(".") + port;
  } catch { return host; }
}

/**
 * Whether one `xn--` label is written to pass for another site: Latin letters mixed with Cyrillic, Greek or Armenian ones, or a
 * Cyrillic or Greek name made only of letters that look like Latin ones. A label that is plain ASCII, is not valid punycode, or is
 * a whole name in one script is not one. Any runtime without \p{...} escapes says no, as the host is then only ever shown raw.
 */
export function isLookalikeLabel(label: string): boolean {
  if (!label.startsWith("xn--")) return false;
  try {
    const text = punyDecode(label);
    if (!text || !/\P{ASCII}/u.test(text)) return false;
    const t = idnTable();
    const own = Array.from(text.normalize("NFC")).filter((c) => t.letter.test(c)).map((c) => t.scripts.filter(([, re]) => re.test(c)).map(([s]) => s));
    const latin = own.some((s) => s.includes("Latin"));
    const other = own.some((s) => !s.includes("Latin") && s.some((x) => x === "Cyrillic" || x === "Greek" || x === "Armenian"));
    if (latin && other) return true;
    const letters = Array.from(text).filter((c) => t.letter.test(c));
    return !latin && letters.length > 0 && letters.every((c) => IDN_LOOKALIKES.includes(c));
  } catch { return false; }
}

/** `hostOf` as a person reads it. For showing only: never for matching, comparing or navigating. */
export function displayHost(url: string): string {
  return unicodeHost(hostOf(url));
}

/** "github.com/mini/pull/18" – host and path, no scheme, no trailing slash. */
export function displayUrl(url: string): string {
  if (isInternal(url)) return url;
  const u = parseUrl(url);
  if (!u) return url;
  const host = u.host.startsWith("www.") ? u.host.slice(4) : u.host;
  const rest = u.search ? u.pathname + u.search : u.pathname;
  return host + (rest.endsWith("/") ? rest.slice(0, -1) : rest);
}

/**
 * `displayUrl` as a person reads and types it: "bücher.de/straße", not "xn--bcher-kva.de/stra%C3%9Fe". Only letters, marks and digits are
 * written out, so nothing unseen gets in and it can be typed back. For the address bar's list; never for matching or navigating.
 */
export const readableUrl = (url: string): string => readableAddress(displayUrl(url));
/** The same for "host/path" text that is already without its scheme. */
export function readableAddress(shown: string): string {
  if (!/xn--|%[c-f]/i.test(shown)) return shown;
  const cut = shown.search(/[/?#]/), host = cut < 0 ? shown : shown.slice(0, cut), rest = cut < 0 ? "" : shown.slice(cut);
  const words = rest.replace(/(?:%[89a-f][0-9a-f])+/gi, (run) => {
    try { const text = decodeURIComponent(run); return idnTable().plain.test(text) ? text : run; } catch { return run; }
  });
  return unicodeHost(host) + words;
}

/** Key used to compare URLs for de-duplication: no scheme, www, fragment or trailing slash. */
export function urlKey(url: string): string {
  const u = parseUrl(url);
  if (!u) return url.toLowerCase();
  const host = u.host.startsWith("www.") ? u.host.slice(4) : u.host;
  const path = u.pathname.endsWith("/") ? u.pathname.slice(0, -1) : u.pathname;
  return (host + path + u.search).toLowerCase();
}

export function isWebUrl(url: string): boolean {
  return url.startsWith("https://") || url.startsWith("http://") || /^https?:\/\//i.test(url);
}

/** Normalise a URL given by an agent or API caller: must be http(s) (a bare host is accepted). */
export function normalizeWebUrl(raw: string): string | null {
  const p = parseInput(raw);
  return p.kind === "url" ? p.url : null;
}

/** What a tab is called in lists: the name the person gave it, else its title, else its host, else the address. Internal pages have fixed names. */
export function pageTitle(t: { title: string; url: string; name?: string }): string {
  if (t.name) return t.name;
  if (t.url.startsWith(INTERNAL_SCHEME)) {
    const p = t.url.slice(INTERNAL_SCHEME.length);
    // A comparison (Labs) says how many of what it holds, so two of them can be told apart.
    if (/^compare(?:\/|$)/.test(p)) return t.title || "Compare pages";
    return p === "history" ? "History" : p === "bookmarks" ? "Bookmarks" : p === "readlater" ? "Read later" : p === "collections" ? "Collections" : p === "answers" ? "Answers" : p === "watched" ? "Watched pages" : p === "extensions" ? "Extensions" : p === "updates" ? "Page updates" : p === "data" ? "Website data" : p === "apis" ? "Website APIs" : "New tab";
  }
  // The whole address, not just the site: several unopened pages of one site must not all read the same.
  return t.title || (isWebUrl(t.url) && displayUrl(t.url)) || hostOf(t.url) || t.url;
}

export type Security = "secure" | "insecure" | "local" | "internal" | "none";
/** What the lock in the address field says about a page. */
export function securityOf(url: string): Security {
  if (!url) return "none";
  if (url.startsWith("https://")) return "secure";
  if (isInternal(url)) return "internal";
  if (/^https:\/\//i.test(url)) return "secure";
  if (url.startsWith("http://") || /^http:\/\//i.test(url)) return onOwnNetwork(hostOf(url).replace(/:\d+$/, "")) ? "local" : "insecure";
  return "none";
}

/** The address field shows the domain only (full address while it is being edited). */
export function fieldText(url: string): string {
  if (!url || url === INTERNAL_SCHEME + "newtab") return "";
  if (isInternal(url)) return pageTitle({ title: "", url });
  return displayHost(url) || url;
}
