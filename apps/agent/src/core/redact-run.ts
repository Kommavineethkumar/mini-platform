// What leaves the Agent as a file about a run (Export trace, the file to replay) goes through here: passwords, keys, sign-in
// tokens, card and account numbers are taken out wherever they stand, in a field, in a sentence or in JSON kept as text.
// Lexical, like everything in memory/safety.ts: a needless `[REDACTED]` costs a reader one value, a miss costs the person.
import { redactSecrets } from "./memory/safety";
import { luhn } from "./stain-number";

export const HIDDEN = "[REDACTED]";

/** A field whose value is a secret whatever it looks like. */
const SECRET_FIELD = /(authorization|cookie|set-cookie|password|passwd|passphrase|passcode|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|private[_-]?key|token|cvv|cvc|card[_-]?(?:number|no)|account[_-]?(?:number|no)|iban|ssn|otp)$/i;

function hideInText(value: string): string {
  // Tool outputs often hold a second layer of JSON: its fields are read as fields, and it stays JSON.
  if (/^\s*[[{]/.test(value)) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === "object") return JSON.stringify(redactRun(parsed));
    } catch { /* plain text */ }
  }
  const text = value.replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, `$1${HIDDEN}@`)
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, HIDDEN)
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, `$1 ${HIDDEN}`)
    .replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]+)\b/g, HIDDEN)
    .replace(/((?:password|passwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|token)["']?\s*[=:]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s&,;]+)/gi, `$1${HIDDEN}`);
  const rest = redactSecrets(text);
  return rest.count ? rest.text.replaceAll("[redacted]", HIDDEN) : text;
}

/** A card number kept as a number. A time in milliseconds has 13 digits, so those are left alone. */
const isCard = (n: number): boolean => Number.isSafeInteger(n) && n >= 1e13 && n < 1e19 && luhn(String(n));

/** The value with every secret in it replaced by `[REDACTED]`. Never changes what it is given. */
export function redactRun(value: unknown): unknown {
  if (typeof value === "string") return hideInText(value);
  if (typeof value === "number") return isCard(value) ? HIDDEN : value;
  if (Array.isArray(value)) return value.map(redactRun);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, val]) => [key, SECRET_FIELD.test(key) && val !== null && val !== undefined && typeof val !== "boolean" ? HIDDEN : redactRun(val)]));
  }
  return value;
}

/** How many secrets were taken out of a redacted value. */
export const hiddenIn = (value: unknown): number => (JSON.stringify(value) ?? "").split(HIDDEN).length - 1;
