// Which filled-in values look like a password, a key, a code or a card number: these never go into a file, and are never taken from one.
// By the field's own name, by what the app says of the field, and by the shape of the value. Blunt on purpose: one left out by mistake
// is typed again, one let through is given away.
import { isObj } from "../../model";

/** "apiKey", "API_KEY" and "api-key" all read "api key". */
const words = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();

const NAME = new RegExp([
  "\\b(?:passwords?|passwd|passphrase|passcode|pwd|secrets?|credentials?|authorization|bearer|cookies?|otp|totp|cvv|cvc|pin|ssn|iban)\\b",
  "\\btokens?\\b(?! (?:budget|limit|count|usage))",
  "\\b(?:api|access|private|secret|auth|encryption|signing|licen[cs]e|recovery|ssh|product|webhook|session)(?: \\w+)? key\\b",
  "\\bapikey\\b",
  "\\b(?:card|account|routing|passport|social security|tax) (?:number|no|id)\\b", "\\b(?:credit|debit) card\\b", "\\bsort code\\b",
  "\\b(?:door|gate|alarm|access|entry|unlock|security|recovery|backup|verification|one time|login|sign in|2fa|mfa) (?:codes?|key)\\b",
].join("|"));
/** A limit counted in tokens is a number, not a key. */
const COUNTED = /\b(?:max|min|input|output|total|used|cached) tokens?\b/;

export const secretName = (name: string): boolean => { const w = words(name); return w === "pass" || (NAME.test(w) && !COUNTED.test(w)); };

/** What the app itself says of a field: `format: "password"`, `writeOnly`, or a mark of its own. */
export const secretSchema = (raw: unknown): boolean =>
  isObj(raw) && ((typeof raw.format === "string" && /password|secret|credential|token|api-?key/i.test(raw.format)) || raw.writeOnly === true || raw.secret === true || raw["x-secret"] === true);

const SHAPES: readonly RegExp[] = [
  /\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/, /\b(?:gh[opusr]|github_pat|glpat|npm|hf|shpat|dop_v1)[-_][A-Za-z0-9_-]{16,}/, /\bA(?:KIA|SIA)[0-9A-Z]{16}\b/, /\bAIza[A-Za-z0-9_-]{30,}/,
  /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/, /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/, /-----BEGIN [A-Z ]*PRIVATE KEY/,
  /\b(?:password|passwd|passphrase|passcode|pwd|secret|api[ _-]?key|access[ _-]?key|token|pin(?: code)?)["']?\s*(?:is\b|[=:])\s*["']?\S{4,}/i,
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9+/=._-]{12,}/,
  // An address with a password in it, or a key among what it is asked for.
  /\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s:@/]+:[^\s@/]+@/i, /[?&#](?:[\w-]*(?:token|secret|password|passwd|signature|api_?key)|key|sig|auth|pwd)=[^&\s]{6,}/i,
  /\b(?:otp|2fa|verification code|security code|recovery (?:code|key)|backup code|one[- ]time code)s?\b[^.\n]{0,16}?(?:\bis\b|=|:)\s*(?=[A-Za-z-]*\d)[A-Za-z0-9-]{4,}/i,
  /\b\d{3}-\d{2}-\d{4}\b/, /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/,
];

function luhn(d: string): boolean {
  let sum = 0;
  for (let i = 0; i < d.length; i++) { let n = Number(d[d.length - 1 - i]); if (i % 2) { n *= 2; if (n > 9) n -= 9; } sum += n; }
  return sum % 10 === 0;
}
/** A card's number starts with 2 to 6. One that starts with 1 is a moment in time. */
const hasCard = (t: string): boolean => [...t.matchAll(/(?<![\d.-])[2-6]\d{3}(?:[ .-]?\d){9,15}(?![\d-])/g)].some((m) => { const d = m[0].replace(/\D/g, ""); return d.length >= 13 && d.length <= 19 && luhn(d); });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How mixed the characters are, in bits for each. English words come to about 3, a random key to 4 and more. */
function mixed(s: string): number {
  const n = new Map<string, number>();
  for (const c of s) n.set(c, (n.get(c) ?? 0) + 1);
  return -[...n.values()].reduce((sum, k) => sum + (k / s.length) * Math.log2(k / s.length), 0);
}
function randomPart(t: string): boolean {
  if (t.length < 20 || UUID.test(t)) return false;
  const digits = t.replace(/\D/g, "").length;
  if (/^[0-9a-f]{32,}$/i.test(t)) return digits > 0 && mixed(t) > 3;
  // Words joined by lines or dots ("weekly-report-2026") are a name; a key has long parts that are no words.
  const longest = Math.max(...t.split(/[-_.]/).map((p) => p.length));
  return digits >= 2 && /[a-z]/i.test(t) && longest >= 12 && mixed(t) > 3.6;
}
/** One word with a small letter, a capital, a digit and a sign: a password, and not a file, an address or a link. */
const passwordLike = (t: string): boolean => t.length >= 8 && t.length <= 64 && !/[\s/\\:]/.test(t) && !/@[\w-]+\.\w/.test(t) && !/\.[a-z0-9]{1,5}$/i.test(t) && /[a-z]/.test(t) && /[A-Z]/.test(t) && /\d/.test(t) && /[!@#$%^&*?~|+=]/.test(t);

export function looksSecret(text: string): boolean {
  const t = text.trim();
  return !!t && (SHAPES.some((r) => r.test(t)) || hasCard(t) || passwordLike(t) || t.split(/[\s"'`,;()<>{}[\]&?=:/#@|\\]+/).some(randomPart));
}

/** The same for anything: a list, or an object with a "password" somewhere in it, or `{ name: "Authorization", value: … }`. */
export function holdsSecret(v: unknown, depth = 0): boolean {
  if (typeof v === "string") return looksSecret(v);
  if (typeof v === "number") return hasCard(String(v));
  if (depth > 8) return true; // too deep to be looked through
  if (Array.isArray(v)) return v.some((x) => holdsSecret(x, depth + 1));
  if (!isObj(v)) return false;
  const called = [v.name, v.key, v.field, v.header].find((x): x is string => typeof x === "string");
  if (called && secretName(called) && filled(v.value)) return true;
  return Object.entries(v).some(([k, x]) => (secretName(k) && filled(x)) || holdsSecret(x, depth + 1));
}
const filled = (v: unknown): boolean => (typeof v === "string" ? !!v.trim() : typeof v === "number" || (Array.isArray(v) ? v.length > 0 : isObj(v) && Object.keys(v).length > 0));

/** Whether a field's value stays out of a file. `names`: what the field is called, for the program and for the person. */
export const isSecret = (value: unknown, names: readonly string[], raw?: unknown): boolean =>
  filled(value) && (secretSchema(raw) || names.some(secretName) || holdsSecret(value));
