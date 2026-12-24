// Web addresses without the URL class: the worker's QuickJS has none. Only http and https come out of here, never with a user name
// or password in them, and always in plain ASCII, which is what the host's net.fetch takes. Pure, no imports.

const MAX = 4000;

interface Parts { scheme: string; host: string; path: string; query: string; hash: string }

// ------------------------------------------------------------------ names in other scripts (RFC 3492)

function punycode(label: string): string {
  const points = [...label].map((c) => c.codePointAt(0) ?? 0);
  let out = points.filter((p) => p < 128).map((p) => String.fromCharCode(p)).join("");
  const basic = out.length;
  let handled = basic, n = 128, delta = 0, bias = 72;
  if (basic) out += "-";
  const digit = (d: number) => String.fromCharCode(d < 26 ? d + 97 : d + 22);
  while (handled < points.length) {
    const m = Math.min(...points.filter((p) => p >= n));
    delta += (m - n) * (handled + 1);
    n = m;
    for (const p of points) {
      if (p < n) delta++;
      if (p !== n) continue;
      let q = delta;
      for (let k = 36; ; k += 36) {
        const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
        if (q < t) break;
        out += digit(t + ((q - t) % (36 - t)));
        q = Math.floor((q - t) / (36 - t));
      }
      out += digit(q);
      let d = handled === basic ? Math.floor(delta / 700) : delta >> 1;
      d += Math.floor(d / (handled + 1));
      let k = 0;
      for (; d > 455; k += 36) d = Math.floor(d / 35);
      bias = k + Math.floor((36 * d) / (d + 38));
      delta = 0;
      handled++;
    }
    delta++;
    n++;
  }
  return out;
}

/** The host as a request takes it, or nothing when it is not one. Keeps a port that is not the usual one. */
function cleanHost(raw: string, scheme: string): string | undefined {
  // A name before "@" is how a wrong address is made to look like a right one, so such an address is not used at all.
  if (!raw || raw.length > 260 || raw.includes("@")) return undefined;
  const m = /^(\[[0-9a-f:.]+\]|[^:[\]]+)(?::(\d{0,5}))?$/i.exec(raw);
  if (!m) return undefined;
  let host = (m[1] ?? "").toLowerCase().replace(/\.$/, "");
  if (!host.startsWith("[")) {
    host = host.normalize("NFC").split(/[.\u3002]/).map((l) => (/[^ -~]/.test(l) ? `xn--${punycode(l)}` : l)).join(".");
    if (host.length > 253 || host.split(".").some((l) => !/^[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?$/.test(l))) return undefined;
  }
  const port = m[2] && m[2] !== (scheme === "https" ? "443" : "80") ? `:${m[2]}` : "";
  return host + port;
}

/** Escapes what may not stand in an address, and leaves the escapes that are there. */
function escapeLoose(s: string): string {
  return s
    .replace(/%(?![0-9a-f]{2})/gi, "%25")
    .replace(/[^\x21-\x7e]+|["<>\\^`{|}]+/g, (run) => {
      try { return encodeURIComponent(run); } catch { return ""; } // half of an emoji: nothing to escape it to
    });
}

function withoutDots(path: string): string {
  if (!path.includes("/.")) return path;
  const out: string[] = [], parts = path.split("/").slice(1);
  parts.forEach((p, i) => {
    const last = i === parts.length - 1;
    if (p === "..") { out.pop(); if (last) out.push(""); }
    else if (p === ".") { if (last) out.push(""); }
    else out.push(p);
  });
  return `/${out.join("/")}`;
}

function split(url: string): Parts | undefined {
  const m = /^(https?):\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#[\s\S]*)?$/i.exec(url);
  return m ? { scheme: (m[1] ?? "").toLowerCase(), host: m[2] ?? "", path: m[3] ?? "", query: m[4] ?? "", hash: m[5] ?? "" } : undefined;
}

/**
 * `ref` as a whole address, read from the page or feed at `base`. Undefined for anything that is not http or https (mailto:, data:,
 * javascript:), names a user, or cannot be read.
 */
export function absolute(ref: string | undefined, base?: string): string | undefined {
  if (typeof ref !== "string" || ref.length > MAX * 2) return undefined;
  const r = ref.replace(/[\t\r\n]/g, "").replace(/^[\s\p{Cc}]+|[\s\p{Cc}]+$/gu, "");
  if (r.length > MAX) return undefined;
  let p: Parts | undefined;
  if (/^https?:/i.test(r)) p = split(r);
  else if (/^[a-z][a-z0-9+.-]*:/i.test(r)) return undefined;
  else {
    const b = base ? split(base) : undefined;
    if (!b) return undefined;
    if (r.startsWith("//")) p = split(`${b.scheme}:${r}`);
    else {
      const m = /^([^?#]*)(\?[^#]*)?(#[\s\S]*)?$/.exec(r);
      const path = m?.[1] ?? "";
      p = { ...b, query: m?.[2] ?? (path ? "" : b.query), hash: m?.[3] ?? "", path: !path ? b.path : path.startsWith("/") ? path : `${b.path.slice(0, b.path.lastIndexOf("/") + 1) || "/"}${path}` };
    }
  }
  if (!p) return undefined;
  const host = cleanHost(p.host, p.scheme);
  if (!host) return undefined;
  const out = `${p.scheme}://${host}${withoutDots(escapeLoose(p.path || "/"))}${escapeLoose(p.query)}${escapeLoose(p.hash)}`;
  return out.length <= MAX ? out : undefined;
}

/** The address without the part after "#", which no server is sent. */
export const withoutHash = (url: string): string => url.replace(/#[\s\S]*$/, "");

/** Without the parameters that only count where readers come from. */
export function withoutTracking(url: string): string {
  const p = split(url);
  if (!p || p.query.length < 2) return url;
  const kept = p.query.slice(1).split("&").filter((q) => !/^(?:utm_[a-z_]+|fbclid|gclid|mc_cid|mc_eid)(?:=|$)/i.test(q));
  return `${p.scheme}://${p.host}${p.path}${kept.length ? `?${kept.join("&")}` : ""}${p.hash}`;
}

/** Two addresses with the same key are the same page: http or https, with or without "www." and a last "/", are one. */
export function addressKey(url: string): string {
  const p = split(withoutTracking(url));
  return p ? `${p.host.toLowerCase().replace(/^www\./, "")}${p.path.replace(/\/+$/, "")}${p.query}` : url;
}

/** "example.com" for "https://www.example.com/blog". */
/** Query fields that can carry a session, a password or a key: the ones `sourceUrl` in the SDK leaves out, which needs a browser's URL. */
const SECRET = /^(?:access[_-]?token|id[_-]?token|refresh[_-]?token|token|api[_-]?key|apikey|key|secret|client[_-]?secret|password|passwd|pwd|auth|authorization|session|sessionid|sid|sig|signature|code|x-amz-.*|x-goog-.*)$/i;
/** An address fit to hand on: without what only says where a reader came from, what no server is sent, and what can carry a session. */
export function withoutSecrets(url: string): string | undefined {
  const p = split(withoutTracking(withoutHash(url)));
  if (!p) return undefined;
  const name = (q: string) => { try { return decodeURIComponent(q.split("=")[0] ?? ""); } catch { return "key"; } };
  const kept = p.query.slice(1).split("&").filter((q) => q && !SECRET.test(name(q)));
  return `${p.scheme}://${p.host}${p.path}${kept.length ? `?${kept.join("&")}` : ""}`;
}

export const siteOf = (url: string): string => (split(url)?.host ?? "").replace(/^www\./i, "");

/** "https://example.com" for any address on it. */
export function originOf(url: string): string {
  const p = split(url);
  return p ? `${p.scheme}://${p.host}` : "";
}

/** "/blog" for "https://example.com/blog/", and "" for the front page. */
export const pathOf = (url: string): string => (split(url)?.path ?? "").replace(/\/+$/, "");

/**
 * What a person typed or pasted, as an address. "example.com" means https; `assumed` says so, and a site that only speaks http can
 * then be tried again. Undefined when it is not a web address.
 */
export function typedAddress(typed: string): { url: string; assumed: boolean } | undefined {
  let s = typed.trim().replace(/^[<"'“‘(]+|[>"'”’)]+$/g, "").trim();
  if (!s || /\s/.test(s)) return undefined;
  s = s.replace(/^feed:(?:\/\/)?(?=https?:)/i, "").replace(/^feed:\/\//i, "");
  if (/^https?:\/\//i.test(s)) {
    const url = absolute(s);
    return url ? { url, assumed: false } : undefined;
  }
  // "example.com:8080/x" has a port; "mailto:me@example.com" has another scheme.
  if (/^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i.test(s)) return undefined;
  const bare = s.replace(/^\/\//, "");
  if (!/^[^/?#]*[^/?#.]\.[^/?#.][^/?#]*/.test(bare)) return undefined;
  const url = absolute(`https://${bare}`);
  return url ? { url, assumed: true } : undefined;
}
