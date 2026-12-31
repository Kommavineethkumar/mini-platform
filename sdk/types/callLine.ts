// "Copy as call" (Labs: `labs.copycall`, design hub frontier.html#copy-as-call): the pure parts of a `mini call` line that
// more than one place writes. The shell's palette, top bar and sidebar widgets (ui/shell/src/frame/palette/call.ts) and the
// Dashboard's own tiles (apps/dashboard/src/core/callLine.ts) write lines the same way, so a value that reads as a secret
// becomes a placeholder wherever the line is made.
//
// The line uses the developer CLI's real syntax (crates/mini `call`): `mini call <action> ['<json input>']`. Pure: no DOM.

/** Quote a word for a POSIX shell only when it needs it (action ids are dotted words and never do). */
export function shellWord(s: string): string {
  return /^[\w.:@/+-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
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

/** Does this value read as a secret by its shape: a card number, a signed token, a well-known key prefix, a sign-in header, an address with a password in it, a long random string? */
export function looksSecret(v: unknown): boolean {
  if (typeof v === "number") return Number.isInteger(v) && looksSecret(String(v));
  if (typeof v !== "string") return false;
  const s = v.trim();
  const digits = s.replace(/[\s-]/g, "");
  if (/^\d{13,19}$/.test(digits) && /^[\d\s-]+$/.test(s) && luhn(digits)) return true;
  if (/^eyJ[\w-]+\.[\w-]+\./.test(s)) return true;
  if (/^gl(?:pat|dt|rt)-[\w-]{16,}$|^(?:bearer|basic)\s+(?=\S*\d)\S{12,}$|-----BEGIN [A-Z ]*PRIVATE KEY|^[a-z][a-z0-9+.-]*:\/\/[^\s/:@]*:[^\s/@]+@/i.test(s)) return true;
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

/**
 * Two JSON values are the same call input: objects by their keys in any order, a missing key and `undefined` alike. Used to tell
 * a control that sends exactly a pasted line's call from one that runs the same action with its own values (the shell's top bar,
 * the Dashboard's pinned tiles).
 */
export function sameInput(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => sameInput(x, b[i]));
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ra = a as Record<string, unknown>;
    const rb = b as Record<string, unknown>;
    const keys = new Set([...Object.keys(ra), ...Object.keys(rb)].filter((k) => ra[k] !== undefined || rb[k] !== undefined));
    for (const k of keys) if (!sameInput(ra[k], rb[k])) return false;
    return true;
  }
  return false;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The placeholder for one JSON-schema property: strings and choices in quotes, everything else bare, so the type shows. */
export function schemaPlaceholder(key: string, prop: unknown): string {
  const p = isObj(prop) ? prop : {};
  if (Array.isArray(p.enum) && p.enum.length && p.enum.every((e) => ["string", "number", "boolean"].includes(typeof e))) {
    return JSON.stringify(`<${p.enum.map(String).join("|")}>`);
  }
  const t = Array.isArray(p.type) ? p.type.find((x) => x !== "null") : p.type;
  const structured = t === undefined && !!(p.properties || p.items || p.oneOf || p.anyOf || p.allOf);
  if (t === "string" || (t === undefined && !structured)) return JSON.stringify(`<${key}>`);
  return `<${key}>`;
}

/**
 * The `mini call` line for a control that sends `fixed` to `actionId`, whose input is described by the JSON schema `schema`:
 * exactly the keys the control sends (a value that reads as a secret, by its key or its shape, as a placeholder, at any depth),
 * plus a placeholder for each required key it leaves out. A control that sends nothing gets the bare line.
 */
export function schemaControlLine(actionId: string, schema: unknown, fixed?: unknown): string {
  const s = isObj(schema) ? schema : {};
  const props = isObj(s.properties) ? s.properties : {};
  const required = Array.isArray(s.required) ? s.required.filter((r): r is string => typeof r === "string") : [];
  const given = isObj(fixed) ? fixed : {};
  const parts: string[] = [];
  for (const [k, v] of Object.entries(given)) {
    if (v === undefined) continue;
    const json = isSecretKey(k) || looksSecret(v) ? schemaPlaceholder(k, props[k]) : JSON.stringify(scrubSecrets(v));
    if (json !== undefined) parts.push(`${JSON.stringify(k)}:${json}`);
  }
  for (const k of required) if (!(k in given) || given[k] === undefined) parts.push(`${JSON.stringify(k)}:${schemaPlaceholder(k, props[k])}`);
  return `mini call ${shellWord(actionId)}${parts.length ? ` ${shellWord(`{${parts.join(",")}}`)}` : ""}`;
}

/**
 * The `mini call` line for an action with placeholders from its schema, never a value: the required keys, or every key when none
 * is required (as the palette writes it). For a control whose own values are not its app's to show (a widget's button).
 */
export function schemaCallLine(actionId: string, schema: unknown): string {
  const s = isObj(schema) ? schema : {};
  const props = isObj(s.properties) ? s.properties : {};
  const required = Array.isArray(s.required) ? s.required.filter((r): r is string => typeof r === "string" && r in props) : [];
  const keys = required.length ? required : Object.keys(props);
  const input = keys.length ? `{${keys.map((k) => `${JSON.stringify(k)}:${schemaPlaceholder(k, props[k])}`).join(",")}}` : "";
  return `mini call ${shellWord(actionId)}${input ? ` ${shellWord(input)}` : ""}`;
}
