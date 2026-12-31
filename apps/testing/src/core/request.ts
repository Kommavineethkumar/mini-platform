// A request as it is written, turned into the one that is sent. Nothing is sent while a value or a secret is missing.
import { encode, splitUrl, takeSignIn, tidyUrl, withScheme } from "./address";
import { type Lookup, fill, inString } from "./values";
import type { Body, Collection, Method, Options, Req, SignIn, Wire } from "./types";
import { newId } from "./types";

export const OPTIONS: Options = { follow: true, ownCertificate: false, timeoutMs: 30_000 };
export const NO_BODY: Body = { kind: "none", text: "", fields: [] };
export const NO_SIGN_IN: SignIn = { as: "none", name: "", user: "", secret: "" };
export const newReq = (over: Partial<Req> = {}): Req => ({ id: newId("r"), name: "", method: "GET", url: "", headers: [], body: { ...NO_BODY }, signIn: { ...NO_SIGN_IN }, checks: [], keeps: [], options: { ...OPTIONS }, ...over });
export const newCollection = (name: string, requests: Req[] = []): Collection => ({ id: newId("c"), name, requests });

/** A copy with ids of its own. */
export const copyReq = (r: Req): Req => ({
  ...r, id: newId("r"), headers: r.headers.map((h) => ({ ...h, id: newId("p") })), body: { ...r.body, fields: r.body.fields.map((f) => ({ ...f, id: newId("p") })) },
  ...(r.page ? { page: { ...r.page, blanks: r.page.blanks.map((b) => ({ ...b })) } } : {}),
  signIn: { ...r.signIn }, checks: r.checks.map((c) => ({ ...c, id: newId("k") })), keeps: r.keeps.map((k) => ({ ...k, id: newId("v") })), options: { ...r.options },
});

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** Base64 of the UTF-8 of a text. Written out because a worker has no `btoa`. */
export function base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const [a = 0, b, c] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    out += B64.charAt(a >> 2) + B64.charAt(((a & 3) << 4) | ((b ?? 0) >> 4)) + (b === undefined ? "=" : B64.charAt(((b & 15) << 2) | ((c ?? 0) >> 6))) + (c === undefined ? "=" : B64.charAt(c & 63));
  }
  return out;
}

const TYPE: Record<Body["kind"], string> = { none: "", json: "application/json", form: "application/x-www-form-urlencoded", text: "text/plain; charset=utf-8" };

export type Built = { ok: true; wire: Wire } | { ok: false; missing: string[]; lost: string[]; problem?: string };

export function build(r: Req, look: Lookup): Built {
  const missing: string[] = [], lost: string[] = [];
  const no = (problem?: string): Built => ({ ok: false, missing, lost, ...(problem ? { problem } : {}) });
  let sign = r.signIn, raw = r.url.trim();
  if (!raw) return no("Type an address first.");
  // A value goes in as it is up to the query, where it is one pair's value and is encoded. A # in one ("C#") would end the address
  // there and take the rest with it; only a value that begins the address may be a whole one, with a place on the page after it.
  raw = fill(raw, look, missing, (v, at) => (/[?]/.test(raw.slice(0, at)) ? encodeURIComponent(v) : at === 0 ? v : v.replace(/#/g, "%23")));
  const taken = takeSignIn(raw);
  if (taken) { raw = taken.url; if (sign.as === "none") sign = { as: "basic", name: "", user: taken.user, secret: taken.secret }; }
  const url = tidyUrl(withScheme(raw));

  const headers: Record<string, string> = {};
  const put = (name: string, value: string) => { const same = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase()); headers[same ?? name] = same ? `${headers[same]}, ${value}` : value; };
  for (const h of r.headers) {
    if (h.off || !h.name.trim()) continue;
    if (h.lost && !h.value) { lost.push(h.name.trim()); continue; }
    put(fill(h.name.trim(), look, missing), fill(h.value, look, missing));
  }
  const has = (name: string) => Object.keys(headers).some((k) => k.toLowerCase() === name);

  let attach: Wire["attach"], address = url;
  if (sign.as !== "none") {
    if (sign.item) attach = { itemId: sign.item.id, as: sign.as, ...((sign.as === "header" || sign.as === "query") && sign.name.trim() ? { name: sign.name.trim() } : {}) };
    else if (!sign.secret && (sign.lost || sign.as !== "basic")) lost.push(SIGN_IN_NAME[sign.as]);
    else {
      const secret = fill(sign.secret, look, missing), user = fill(sign.user, look, missing);
      if (sign.as === "bearer") headers[Object.keys(headers).find((k) => k.toLowerCase() === "authorization") ?? "Authorization"] = `Bearer ${secret}`;
      else if (sign.as === "basic") headers[Object.keys(headers).find((k) => k.toLowerCase() === "authorization") ?? "Authorization"] = `Basic ${base64(`${user}:${secret}`)}`;
      else if (sign.as === "header") headers[sign.name.trim() || "X-API-Key"] = secret;
      else address += `${address.includes("?") ? "&" : "?"}${encode(sign.name.trim() || "key")}=${encodeURIComponent(secret)}`;
    }
  }

  let body: string | undefined;
  if (r.body.kind === "form") {
    const fields = r.body.fields.filter((f) => !f.off && f.name.trim());
    for (const f of fields) if (f.lost && !f.value) lost.push(f.name.trim());
    body = fields.map((f) => `${encodeURIComponent(fill(f.name.trim(), look, missing))}=${encodeURIComponent(fill(f.value, look, missing))}`).join("&");
  } else if (r.body.kind !== "none" && r.body.text) {
    const text = r.body.text;
    if (r.body.lost) lost.push("a password or key in the body");
    body = fill(text, look, missing, r.body.kind === "json" ? (v, at) => (inString(text, at) ? JSON.stringify(v).slice(1, -1) : v) : undefined);
  }
  if (body && !has("content-type")) headers["Content-Type"] = TYPE[r.body.kind];
  if (missing.length || lost.length) return no();

  const { scheme, authority } = splitUrl(address);
  if (scheme !== "http" && scheme !== "https") return no("Only http and https addresses can be tested here.");
  if (!authority || /[\s{}]/.test(authority)) return no("That address has no site in it. Type one like api.example.com/orders.");
  for (const [k, v] of Object.entries(headers)) {
    if (!/^[!#$%&'*+\-.^_`|~\w]+$/.test(k)) return no(`“${k}” cannot be a header name. Use letters, numbers and dashes.`);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: a header value may not hold them
    if (/[\u0000-\u0008\u000a-\u001f\u007f]/.test(v)) return no(`The header ${k} has a line break in it. Take it out and send again.`);
  }
  return { ok: true, wire: {
    method: r.method, url: address, headers, ...(body ? { body } : {}),
    ...(r.options.follow ? {} : { followRedirects: false }), ...(r.options.ownCertificate ? { ownCertificate: true } : {}),
    ...(r.options.timeoutMs !== OPTIONS.timeoutMs ? { timeoutMs: r.options.timeoutMs } : {}), ...(attach ? { attach } : {}),
  } };
}

export const SIGN_IN_NAME: Record<SignIn["as"], string> = { none: "", bearer: "the token", basic: "the password", header: "the key", query: "the key" };
export const hasBody = (r: Req): boolean => (r.body.kind === "form" ? r.body.fields.some((f) => f.name) : r.body.kind !== "none" && r.body.text.trim() !== "");
export const plainOptions = (o: Options): boolean => o.follow && !o.ownCertificate && o.timeoutMs === OPTIONS.timeoutMs;
export const isMethod = (m: string, all: readonly string[]): m is Method => all.includes(m);
