// "Copy as call" (Labs: `labs.copycall`, design hub frontier.html#copy-as-call, BUILD.md row 20): hold ⌥ (Alt) in the
// palette and each action row shows the `mini call` line that runs the same action from a terminal, with Copy. The line
// uses the developer CLI's real syntax (crates/mini `call`, README "Developer CLI", developer/actions-and-agents.md):
//   mini call <action> ['<json input>'] [--as-agent NAME] [--no-wait]
// Values come from the action's input schema as placeholders (`"<title>"`, `<count>`), never from anything typed in the
// palette's form, so a copied line holds no names, paths or secrets.
import type { ActionInfo } from "@mini/types";
import type { Field } from "../../state/schema";

/** Quote a word for a POSIX shell only when it needs it (action ids are dotted words and never do). */
export function shellWord(s: string): string {
  return /^[\w.:@/+-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

/** The placeholder for one input field: strings and choices in quotes, everything else bare, so the type shows. */
export function placeholder(f: Field): string {
  if (f.type === "enum" && f.options?.length) return JSON.stringify(`<${f.options.map((o) => o.value).join("|")}>`);
  if (f.type === "string") return JSON.stringify(`<${f.key}>`);
  return `<${f.key}>`;
}

/** The input object as text with placeholders: required fields, or every field when none is required. */
export function placeholderInput(fields: readonly Field[]): string | null {
  const shown = fields.some((f) => f.required) ? fields.filter((f) => f.required) : fields;
  if (!shown.length) return null;
  return `{${shown.map((f) => `${JSON.stringify(f.key)}:${placeholder(f)}`).join(",")}}`;
}

/** The `mini call` line for `action`, its input written from `fields` (the action's input schema) as placeholders. */
export function callLine(action: Pick<ActionInfo, "id">, fields: readonly Field[]): string {
  const input = placeholderInput(fields);
  return `mini call ${shellWord(action.id)}${input ? ` ${shellWord(input)}` : ""}`;
}

/**
 * The `mini call` line for a control outside the palette (a top-bar button, a "More actions" item): exactly the input the
 * control sends, as its app declared it (`fixed`, never anything typed), plus a placeholder for each required field the
 * control does not give. A control that sends nothing gets the bare line. Unlike `callLine`, optional fields stay out:
 * the control does not send them, so the line would not be the same call.
 */
export function controlCallLine(actionId: string, fields: readonly Field[], fixed?: unknown): string {
  const given = fixed && typeof fixed === "object" && !Array.isArray(fixed) ? (fixed as Record<string, unknown>) : {};
  const parts: string[] = [];
  for (const [k, v] of Object.entries(given)) {
    // A value an app put in its control can still be a secret: it goes in as a placeholder, never as itself.
    const f = fields.find((x) => x.key === k);
    const json = isSecretKey(k) || looksSecret(v) ? (f ? placeholder(f) : JSON.stringify(`<${k}>`)) : JSON.stringify(scrubSecrets(v));
    if (json !== undefined) parts.push(`${JSON.stringify(k)}:${json}`);
  }
  for (const f of fields) if (f.required && !(f.key in given)) parts.push(`${JSON.stringify(f.key)}:${placeholder(f)}`);
  return `mini call ${shellWord(actionId)}${parts.length ? ` ${shellWord(`{${parts.join(",")}}`)}` : ""}`;
}

/** Words in a field's name that mark its value as a secret (a password, a token, a card number, a one-time code). */
const SECRET_WORDS = new Set(["password", "passwd", "passphrase", "passcode", "pwd", "secret", "token", "credential", "credentials", "auth", "authorization", "cookie", "otp", "cvv", "cvc", "pin", "card", "ssn", "iban"]);
const SECRET_JOINED = /apikey|privatekey|accesskey|secretkey|cardnumber|clientsecret/;

/** Is a field named `key` one whose value must never be written into a line? Read by its words, so "pinned" is not "pin". */
export function isSecretKey(key: string): boolean {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return words.some((w) => SECRET_WORDS.has(w)) || SECRET_JOINED.test(words.join(""));
}

/** Luhn's check, so a long number that is not a card number (an id, a count) stays. */
function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

/** Does this value read as a secret by its shape: a card number, a signed token, a well-known key prefix, a long random string? */
export function looksSecret(v: unknown): boolean {
  if (typeof v === "number") return Number.isInteger(v) && looksSecret(String(v));
  if (typeof v !== "string") return false;
  const s = v.trim();
  const digits = s.replace(/[\s-]/g, "");
  if (/^\d{13,19}$/.test(digits) && /^[\d\s-]+$/.test(s) && luhn(digits)) return true;
  if (/^eyJ[\w-]+\.[\w-]+\./.test(s)) return true;
  if (/^(sk|pk|rk)[-_](live|test)?[-_]?[\w]{16,}$|^gh[pousr]_\w{20,}$|^xox[abprs]-[\w-]{10,}$|^AKIA[0-9A-Z]{16}$/.test(s)) return true;
  return s.length >= 32 && !/\s/.test(s) && /^[\w+/=-]+$/.test(s) && /\d/.test(s) && /[a-z]/.test(s) && /[A-Z]/.test(s);
}

/** `v` with every secret inside it (by its key or its shape) turned into a placeholder, at any depth. */
export function scrubSecrets(v: unknown, key?: string): unknown {
  if ((key !== undefined && isSecretKey(key)) || looksSecret(v)) return `<${key ?? "secret"}>`;
  if (Array.isArray(v)) return v.map((x) => scrubSecrets(x, key));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, scrubSecrets(x, k)]));
  return v;
}
