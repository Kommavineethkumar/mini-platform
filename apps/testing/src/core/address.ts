// Addresses, read and written without `URL` (a worker has none, and `URL` would encode the `{{names}}`).
import type { Method, Pair, Req } from "./types";

export interface Parts { scheme: string; authority: string; path: string; query: string; hash: string }
export function splitUrl(url: string): Parts {
  const m = /^(?:([a-z][\w+.-]*):\/\/)?([^/?#]*)([^?#]*)(\?[^#]*)?(#[\s\S]*)?$/i.exec(url.trim());
  return { scheme: (m?.[1] ?? "").toLowerCase(), authority: m?.[2] ?? "", path: m?.[3] ?? "", query: (m?.[4] ?? "").slice(1), hash: (m?.[5] ?? "").slice(1) };
}

const LOCAL = /^(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|\[?::1\]?|[\w-]+\.(?:local|localhost))(?::\d+)?$/i;
/** `localhost:3000/a` is http, `api.example.com/a` is https. An address that starts with a value is left for the value to say. */
export function withScheme(url: string): string {
  const u = url.trim();
  if (!u || /^[a-z][\w+.-]*:\/\//i.test(u) || u.startsWith("{{")) return u;
  const bare = u.replace(/^\/\//, "");
  return `${LOCAL.test(splitUrl(bare).authority.replace(/^.*@/, "")) ? "http" : "https"}://${bare}`;
}
export const hostOf = (url: string): string => splitUrl(withScheme(url)).authority.replace(/^.*@/, "");
/** Is this address, by its name, on the person's own computer or network? */
export const ownNetwork = (url: string): boolean => { const h = hostOf(url); return LOCAL.test(h) || /^(?:100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])(?:\.\d{1,3}){2}|\[f[cd][0-9a-f]{2}:[^\]]*\]|[\w.-]+\.(?:local|internal|localhost))(?::\d+)?$/i.test(h); };

const decode = (s: string): string => { try { return decodeURIComponent(s.replace(/\+/g, " ")); } catch { return s; } };
/** Percent-encoded, with the `{{names}}` left alone. */
export const encode = (s: string): string => s.split(/(\{\{[^{}]*\}\})/).map((p, i) => (i % 2 ? p : encodeURIComponent(p))).join("");

/** The address with a user name and password in it taken apart, or null when it has none. */
export function takeSignIn(url: string): { url: string; user: string; secret: string } | null {
  const m = /^(\s*(?:[a-z][\w+.-]*:\/\/)?)([^/?#]*)@([\s\S]*)$/i.exec(url);
  if (!m) return null;
  const [, scheme = "", who = "", rest = ""] = m, at = who.indexOf(":");
  return { url: `${scheme}${rest}`, user: decode(at < 0 ? who : who.slice(0, at)), secret: at < 0 ? "" : decode(who.slice(at + 1)) };
}

/** `a=1&b=2` as pairs. Ids are the positions, so a row keeps its focus while it is typed in. */
export const readPairs = (text: string): Pair[] => (text ? text.split("&").map((p, i) => { const at = p.indexOf("="); return { id: `q${i}`, name: decode(at < 0 ? p : p.slice(0, at)), value: at < 0 ? "" : decode(p.slice(at + 1)) }; }) : []);
/** The pairs after `?`. The address is the one place they are kept. */
export const readQuery = (url: string): Pair[] => readPairs(splitUrl(url).query);
export function writeQuery(url: string, pairs: readonly Pick<Pair, "name" | "value">[]): string {
  const at = url.search(/[?#]/), base = at < 0 ? url : url.slice(0, at), { hash } = splitUrl(url);
  const q = pairs.map((p) => (p.value === "" && p.name !== "" ? encode(p.name) : `${encode(p.name)}=${encode(p.value)}`)).join("&");
  return `${base}${pairs.length ? `?${q}` : ""}${hash ? `#${hash}` : ""}`;
}

/** What a request is called until the person names it: the path, or the site when there is no path. */
export function nameFor(url: string): string {
  const { path, authority } = splitUrl(withScheme(url));
  const p = path.replace(/\/+$/, "");
  return (p || authority.replace(/^.*@/, "") || "New request").slice(0, 80);
}

/** What a row is called wherever it is named. */
export const labelOf = (r: Pick<Req, "name" | "url" | "page">): string => r.name || (r.page ? "Page check" : nameFor(r.url));

/** Characters an address may hold; anything else is percent-encoded before it is sent. */
export const tidyUrl = (url: string): string => url.replace(/#[\s\S]*$/, "").replace(/[^\w\-.~:/?@!$&'()*+,;=%[\]]/gu, (c) => encodeURIComponent(c));

export const sendsBody = (m: Method): boolean => m !== "GET" && m !== "HEAD";
