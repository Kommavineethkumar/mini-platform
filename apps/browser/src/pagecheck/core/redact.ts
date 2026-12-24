// What a page check may keep. The page side never reads a password, card, code or secret-looking field; this is the second look,
// on this side, at everything that is about to be stored or shown: addresses lose their sign-in part and token-like values, and a
// text that holds a card number or a key is not kept at all. The rules follow the shell's recipes made by doing (state/recdo.ts).

const TOKEN_PARAM = /token|key|code|secret|sig|signature|session|sid|auth|pass|otp|nonce|state|ticket|credential/i;
export const URL_MAX = 2000;

/** The address a check keeps: web pages only, without a user name, a password or token-like values. A `#/route` stays. */
export function keepUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw || raw.length > 4096) return undefined;
  let u: URL;
  try { u = new URL(raw); } catch { return undefined; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
  u.username = "";
  u.password = "";
  for (const k of [...u.searchParams.keys()]) if (TOKEN_PARAM.test(k)) u.searchParams.delete(k);
  if (u.hash && !keepsHash(u.hash)) u.hash = "";
  const out = u.toString();
  return out.length <= URL_MAX ? out : undefined;
}
/** A route or a place on the page stays; anything that carries values (`#access_token=…`) goes. */
const keepsHash = (h: string): boolean => h.length <= 200 && !/[=&]/.test(h) && !looksSecret(h.slice(1));

/** Does a run of digits pass the check every card number passes? */
function luhn(d: string): boolean {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = d.charCodeAt(d.length - 1 - i) - 48;
    if (i % 2) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return sum % 10 === 0;
}
export const hasCard = (s: string): boolean =>
  (s.match(/\d(?:[\s./_-]?\d){12,18}/g) ?? []).some((m) => { const d = m.replace(/\D/g, ""); return d.length >= 13 && d.length <= 19 && !/^(\d)\1+$/.test(d) && luhn(d); });

/** A key, a signed token or a long random word: letters and digits together, too long and too mixed to be a word or an id. */
export function looksSecret(s: string): boolean {
  if (/\b(?:sk|pk|rk|ghp|gho|ghs|glpat|xox[abpsr]|AKIA|ASIA|AIza|ya29)[-_.A-Za-z0-9]{12,}/.test(s) || /\beyJ[\w-]{8,}\.[\w-]{8,}/.test(s) || /-----BEGIN /.test(s)) return true;
  return (s.match(/[A-Za-z0-9+/_-]{28,}/g) ?? []).some((w) => /\d/.test(w) && /[a-z]/.test(w) && (/[A-Z]/.test(w) || /^[0-9a-f]{32,}$/.test(w)) && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(w));
}
/** True when a text may not be kept: it holds a card number or something that reads as a key. */
export const mustNotKeep = (s: string): boolean => hasCard(s) || looksSecret(s);

/** A line for a report (a console error): addresses without their queries, and no card number or key left in it. */
export function safeLine(s: unknown, max = 300): string {
  const flat = String(s ?? "").replace(/\s+/g, " ").trim()
    .replace(/https?:\/\/[^\s"'<>)]+/g, (u) => (keepUrl(u) ?? u).replace(/[?#].*$/, ""));
  if (mustNotKeep(flat)) return "(left out: it held something that looks like a key or a card number)";
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Plain text from a page or a file: one line, no control characters, cut to `max`. */
export function clean(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  let out = "";
  for (const c of v.slice(0, max * 2)) { const n = c.codePointAt(0) ?? 0; out += n < 32 || n === 127 || (n >= 0x202a && n <= 0x202e) || (n >= 0x2066 && n <= 0x2069) ? " " : c; }
  return out.replace(/\s+/g, " ").trim().slice(0, max);
}
/** The same for what the person typed: line breaks and spaces are theirs, so they stay. */
export const cleanValue = (v: unknown, max = 2000): string => (typeof v === "string" ? Array.from(v.slice(0, max)).filter((c) => { const n = c.codePointAt(0) ?? 0; return n >= 32 || n === 10 || n === 9; }).join("") : "");
