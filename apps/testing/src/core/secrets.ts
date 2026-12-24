// What counts as a secret, and the one way anything leaves memory: `scrub*` empties every secret before a collection, a set of
// values or a text is saved, exported or copied. A place that names a value (`{{token}}`) holds no secret and stays.
import type { Body, Check, Collection, Pair, Req, SignIn, ValueSet } from "./types";

const ANYWHERE = /(token|secret|password|passwd|passphrase|passcode|apikey|authorization|cookie|credential|privatekey|accesskey|sharedkey|clientkey|signingkey|sessionid|sessionkey|webhookkey)/;
const WORDS = new Set(["auth", "pwd", "pass", "pin", "otp", "jwt", "bearer", "sig", "signature", "session", "sid", "sas", "assertion"]);
/** Names that only talk about tokens: how many, what kind. */
const ABOUT = /(tokens|tokentype|tokenlimit|tokencount|tokenuri|tokenurl|tokenendpoint)$/;

/** Does a header, field or value with this name carry a credential? "X-Api-Key", "accessToken", "client_secret". */
export function secretName(name: string): boolean {
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const joined = words.join("");
  if (ABOUT.test(joined)) return false;
  return ANYWHERE.test(joined) || words.some((w) => WORDS.has(w));
}

/** Texts that are a credential wherever they stand. */
const TELLTALE = [
  /\bbearer\s+(?!\{\{)[^\s"',;{}]{6,}/gi,
  /\bbasic\s+(?!\{\{)[A-Za-z0-9+/]{8,}={0,2}/gi,
  /\beyJ[\w-]{8,}\.[\w-]{4,}(?:\.[\w-]*)?/g,
  /\b(?:sk|pk|rk)[-_][\w-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{16,}/g,
  /\bgithub_pat_\w{16,}/g,
  /\bglpat-[\w-]{16,}/g,
  /\bxox[abeoprs]-[\w-]{10,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bAIza[\w-]{30,}/g,
  /\bya29\.[\w-]{16,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];
export const secretText = (text: string): boolean => TELLTALE.some((r) => { r.lastIndex = 0; return r.test(text); });
const noTelltales = (text: string, put = ""): string => TELLTALE.reduce((t, r) => t.replace(r, () => put), text);

const PLACE = /\{\{[^{}]*\}\}/g;
/** Is there anything of its own in it, beside `{{places}}` and the word before a token? */
const own = (value: string): boolean => value.replace(PLACE, "").replace(/^\s*(?:bearer|basic|token|digest|apikey)\b/i, "").trim() !== "";

/** Does this pair hold a credential that must stay in memory? */
export const carriesSecret = (name: string, value: string): boolean => own(value) && (secretName(name) || secretText(value));

// ---------------------------------------------------------------- texts

/** Empties the values of secret names in JSON, whatever is around them, keeping the rest of the text as it is written. With
 *  `put`, that stands in their place instead of nothing. */
function scrubJson(text: string, put: string): string {
  let out = "", i = 0;
  const inside: boolean[] = [];
  let secret = false;
  const n = text.length;
  while (i < n) {
    const c = text[i] as string;
    if (text.startsWith("{{", i)) {
      const end = text.indexOf("}}", i);
      if (end > 0 && !/["\n{]/.test(text.slice(i + 2, end))) { out += text.slice(i, end + 2); i = end + 2; continue; }
    }
    if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      const raw = text.slice(i, Math.min(n, j + 1)), words = raw.slice(1, text[j] === '"' ? -1 : undefined);
      let k = j + 1;
      while (k < n && /\s/.test(text[k] as string)) k++;
      if (text[k] === ":") { secret = !!inside[inside.length - 1] || secretName(words); out += noTelltales(words) === words ? raw : `"${put}"`; }
      else out += (secret || inside[inside.length - 1]) && own(words) ? `"${put}"` : secretText(words) ? `"${noTelltales(words, put)}"` : raw;
      i = j + 1;
      continue;
    }
    if (c === "{" || c === "[") { inside.push(secret || !!inside[inside.length - 1]); secret = false; }
    else if (c === "}" || c === "]") { inside.pop(); secret = false; }
    else if (c === ",") secret = false;
    else if ((secret || inside[inside.length - 1]) && /[-\d]/.test(c)) {
      const num = /^-?\d[\d.eE+-]*/.exec(text.slice(i));
      if (num) { out += put ? "0" : '""'; i += num[0].length; continue; }
    }
    out += c;
    i++;
  }
  return out;
}

const PAIRS = /([\w.\-[\]%]{1,80})=([^&\s"'<>;]*)/g;
const TAGS = /(<([\w:.-]+)[^<>]*>)([^<>]+)(<\/)/g;

/** A text with every credential in it emptied: JSON fields, `name=value` pairs, XML tags and anything that is a known key. */
export function scrubText(text: string, put = ""): string {
  const t = /^\s*[[{]/.test(text) && !/^\s*\{\{[^{}]*\}\}\s*$/.test(text) ? scrubJson(text, put)
    : text.replace(PAIRS, (all, k: string, v: string) => (carriesSecret(plain(k), plain(v)) ? `${k}=${put}` : all))
      .replace(TAGS, (all, open: string, name: string, v: string, close: string) => (carriesSecret(name, v) ? `${open}${put}${close}` : all));
  return noTelltales(t, put).replace(/(\b[a-z][\w+.-]*:\/\/)([^/?#\s"'@]*)@/gi, "$1");
}

const plain = (s: string): string => { try { return decodeURIComponent(s.replace(/\+/g, " ")); } catch { return s; } };

/** An address without the credentials in it. A password still being typed (`https://ada:hunt`) looks like a port that is not one: it goes too. */
export function scrubUrl(url: string, put = ""): string {
  const m = /^(\s*(?:[a-z][\w+.-]*:\/\/)?)([^/?#]*)([^?#]*)(\?[^#]*)?(#[\s\S]*)?$/i.exec(url);
  if (!m) return noTelltales(url);
  const [, scheme = "", authority = "", path = "", query = "", hash = ""] = m;
  const place = authority.slice(authority.lastIndexOf("@") + 1);
  const port = /^((?:\[[^\]]*\]|[^:])*):([\s\S]*)$/.exec(place);
  const host = port && !/^(?:\d{0,5}|\{\{[^{}]*\}?\}?)$/.test(port[2] ?? "") ? port[1] ?? "" : place;
  const pairs = (s: string): string => (s ? s[0] + s.slice(1).split("&").map((p) => {
    const at = p.indexOf("=");
    return at >= 0 && carriesSecret(plain(p.slice(0, at)), plain(p.slice(at + 1))) ? p.slice(0, at + 1) + put : p;
  }).join("&") : "");
  return noTelltales(`${scheme}${host}${path}${pairs(query)}${pairs(hash)}`, put);
}

// ---------------------------------------------------------------- the kept shapes

export const scrubPair = (p: Pair): Pair => {
  const name = noTelltales(p.name);
  return carriesSecret(p.name, p.value) ? { ...p, name, value: "", lost: true } : name === p.name ? p : { ...p, name };
};
const scrubBody = (b: Body): Body => {
  const text = scrubText(b.text);
  return { ...b, text, fields: b.fields.map(scrubPair), ...(b.lost || text !== b.text ? { lost: true } : {}) };
};
const scrubSignIn = (s: SignIn): SignIn => (own(s.secret) && !s.item ? { ...s, secret: "", lost: true } : { ...s, secret: s.item ? "" : s.secret });
const lastName = (c: Check): string => (c.on === "header" ? c.name ?? "" : String([...(c.path ?? [])].reverse().find((k) => typeof k === "string") ?? ""));
const scrubCheck = (c: Check): Check => {
  if (c.op !== "is" && c.op !== "contains") return c;
  return carriesSecret(lastName(c), c.value) || scrubText(c.value) !== c.value ? { ...c, value: "", lost: true } : c;
};
export const scrubReq = (r: Req): Req => ({
  ...r, name: noTelltales(r.name), url: scrubUrl(r.url), headers: r.headers.map(scrubPair), body: scrubBody(r.body), signIn: scrubSignIn(r.signIn), checks: r.checks.map(scrubCheck),
  ...(r.page ? { page: { ...r.page, blanks: r.page.blanks.map((b) => (secretValue(b.name, b.value) ? { ...b, value: "" } : b)) } } : {}),
});
/** The collection as it may be written down: no secret in it, and a mark where one was. */
export const scrubCollection = (c: Collection): Collection => ({ ...c, name: noTelltales(c.name), requests: c.requests.map(scrubReq) });
/** An e-mail address: a name before an `@`, and no password with it. */
const MAIL = /^[^\s@:/?#]+@[^\s@:/?#]+$/;
/** A value holds a secret by its name, by its look, or as an address with a password in it. */
export const secretValue = (name: string, value: string): boolean => carriesSecret(name, value) || (own(value) && ((!MAIL.test(value.trim()) && scrubUrl(value) !== value) || scrubText(value) !== value));
export const scrubSet = (s: ValueSet): ValueSet => ({ ...s, name: noTelltales(s.name), values: s.values.map((v) => (secretValue(v.name, v.value) ? { ...v, value: "", lost: true } : v)) });
/** Is this place in an answer one whose value should not be repeated in words? */
export const secretPlace = (c: Pick<Check, "on" | "path" | "name">): boolean => secretName(lastName(c as Check));
