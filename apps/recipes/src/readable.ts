// What an action was given or gave back, turned into something a person can read: fields as rows, lists as items, long text
// marked to be folded, ids quiet, and anything that looks like a secret left out. Shared by a practice run (practice.ts) and
// a run's details (runDiff.ts); ui/Readable.tsx draws it. Pure: no DOM, nothing stored.
//
// Links stay text on purpose: what a step returns can come from a web page or another person, so nothing in it can be pressed.

/** A piece of a value: text that is known, or the 1-based number of the step it comes from once that step has run. */
export type Part = { text: string } | { from: number };
/** A text a practice can only fill in partly, because some of it comes from a step that did not run. */
export class Mixed { constructor(readonly parts: Part[]) {} }

export interface Row { key: string; label: string; node: Readable; muted?: boolean }
export interface Item { title?: string; node: Readable }
export type Readable =
  | { kind: "text"; text: string; long?: boolean }
  | { kind: "later"; parts: Part[] }
  | { kind: "time"; at: number }
  | { kind: "hidden" }
  | { kind: "nothing" }
  | { kind: "rows"; rows: Row[]; more: number }
  | { kind: "list"; items: Item[]; more: number };

export interface ReadOptions {
  /** Show values as they are sent: a number that looks like a time stays the number. */
  exact?: boolean;
}

/** Longer texts than this, or with more lines, start folded. */
export const LONG_TEXT = 240;
export const LONG_LINES = 5;
const MAX_TEXT = 20_000;
const MAX_ITEMS = 100;
const MAX_ROWS = 40;
const MAX_DEPTH = 6;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Mixed);

/** `tabId`, `created_at`, `HTMLText` → its words, lower case. */
export function keyWords(key: string): string[] {
  return key.replace(/IDs(?=[A-Z_]|$)/g, "Ids").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.toLowerCase());
}

/** A field's name as words: "tabId" → "Tab ID", "created_at" → "Created at". */
export function keyLabel(key: string): string {
  const words = keyWords(key).map((w) => (w === "id" || w === "url" ? w.toUpperCase() : w === "ids" ? "IDs" : w));
  const s = words.join(" ") || key;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const SECRET_WORDS = new Set(["password", "passwords", "passwd", "pwd", "passphrase", "passcode", "secret", "secrets", "token", "tokens", "credential", "credentials", "authorization", "cookie", "cookies", "bearer", "jwt", "otp", "totp", "cvv", "cvc", "pin", "ssn"]);
const SECRET_JOINED = /password|passwd|passphrase|secret|credential|(?:api|access|private|signing|encryption|auth|session|recovery)(?:key|token)|(?:auth|security|verification|recovery|backup|onetime)code|sessionid|recoveryphrase|seedphrase|token$/;

/** Does a field's name say its value is a secret? */
export function secretKey(key: string): boolean {
  const words = keyWords(key);
  return words.some((w) => SECRET_WORDS.has(w)) || SECRET_JOINED.test(words.join(""));
}

/** Is this value one that a secret field would hide? A count of tokens or a yes or no gives nothing away. */
export const hidesValue = (key: string, v: unknown): boolean => {
  if (v === undefined || v === null || v === "" || typeof v === "boolean") return false;
  if (typeof v === "number") return keyWords(key).some((w) => /^(pin|otp|totp|cvv|cvc|ssn|passcode|password)$/.test(w)) || /code$/.test(keyWords(key).join(""));
  return true;
};

const HIDDEN = "(hidden)";
/** Stands for a value that is a secret by the name kept beside it. */
const HIDDEN_VALUE: unique symbol = Symbol("hidden");
/**
 * Secrets inside a text: well-known key shapes, `password=…` and `"token": "…"`, and keys in a web address. Every repeat that
 * could start again at each letter is bounded: the text can be long and come from anywhere, and must not hold up the window.
 */
export function maskSecrets(text: string): string {
  return text
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, HIDDEN)
    .replace(/\b(?:sk|pk|rk)[-_](?:[A-Za-z0-9]{1,32}[-_]){0,6}[A-Za-z0-9]{16,}\b|\bgh[pousr]_[A-Za-z0-9]{20,}\b|\bgithub_pat_\w{20,}\b|\bxox[abeprs]-[A-Za-z0-9-]{10,}\b|\bAKIA[0-9A-Z]{16}\b|\bAIza[\w-]{30,}\b|\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, HIDDEN)
    .replace(/\b(Bearer|Basic)\s+[\w.~+/-]{12,}=*/gi, `$1 ${HIDDEN}`)
    .replace(/(\/\/[^\s/:@]+:)[^\s/@]+@/g, `$1${HIDDEN}@`)
    .replace(/([?&#][\w-]{0,40}(?:token|key|secret|sig|signature|code|password|auth)=)[^&\s#"']+/gi, `$1${HIDDEN}`)
    .replace(/((["'])[\w-]{0,40}(?:password|passwd|secret|token|api[-_]?key|credential|authorization|cookie)\2\s*:\s*)(["'])(?:\\.|(?!\3)[^\\])*(?:\3|$)/gi, `$1${HIDDEN}`)
    .replace(/((?:password|passwd|secret|token|api[-_]?key|access[-_]?key)=)(?![\s"'(]|$)[^\s"',;(]+/gi, `$1${HIDDEN}`)
    .replace(/((?:password|passwd|secret|token|api[-_]?key|access[-_]?key)\s*[:=]\s*)(?=[^\s"',;]*\d)[^\s"',;(]{6,}/gi, `$1${HIDDEN}`);
}

/** A name and its value kept as two fields, as headers and environment variables are: `{ name: "Authorization", value: "…" }`. */
export const secretPair = (v: Record<string, unknown>): boolean => "value" in v && ["name", "key", "header", "label"].some((k) => typeof v[k] === "string" && secretKey(v[k] as string));

const isIdKey = (key: string): boolean => keyWords(key).some((w) => ["id", "ids", "uuid", "guid", "hash", "digest", "sha", "etag", "cursor"].includes(w));
const TIME_WORDS = new Set(["at", "time", "date", "when", "ts", "timestamp", "since", "until", "created", "updated", "modified", "visited", "due"]);
/** Unix milliseconds under a name that says it is a time, between 2001 and 2100. */
const isTime = (key: string, v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v > 978_000_000_000 && v < 4_102_000_000_000 && keyWords(key).some((w) => TIME_WORDS.has(w));

function textNode(raw: string): Readable {
  if (raw.trim() === "") return { kind: "nothing" };
  if (/^data:[\w.+-]+\/[\w.+-]+[;,]/.test(raw)) return { kind: "text", text: `${/^data:image\//.test(raw) ? "A picture" : "A file"}, about ${Math.max(1, Math.round(raw.length * 0.75 / 1024)).toLocaleString("en-US")} KB` };
  const text = maskSecrets(raw.length > MAX_TEXT ? `${raw.slice(0, MAX_TEXT)}…` : raw);
  return isLong(text) ? { kind: "text", text, long: true } : { kind: "text", text };
}

export const isLong = (text: string): boolean => text.length > LONG_TEXT || text.split("\n", LONG_LINES + 1).length > LONG_LINES;

/** The start of a long text, for its folded form: whole lines and words where it can. */
export function foldText(text: string): string {
  const lines = text.split("\n").slice(0, LONG_LINES).join("\n");
  const cut = lines.length > LONG_TEXT ? lines.slice(0, LONG_TEXT).replace(/\s+\S{0,24}$/, "") : lines;
  return `${cut.trimEnd()}…`;
}

const TITLE_KEYS = ["title", "name", "label", "subject", "summary", "path", "url"];
/** What a list item is called: its title, name or first plain field like one. */
export function itemTitle(v: unknown): { key: string; title: string } | null {
  if (!isRecord(v)) return null;
  for (const key of TITLE_KEYS) {
    const t = v[key];
    if (typeof t === "string" && t.trim()) return { key, title: maskSecrets(t.replace(/\s+/g, " ").trim()).slice(0, 160) };
  }
  return null;
}

/** A value as something to read. `undefined` and functions read as nothing. */
export function readable(v: unknown, o: ReadOptions = {}, key = "", depth = 0): Readable {
  if (v === HIDDEN_VALUE) return { kind: "hidden" };
  if (v instanceof Mixed) return secretKey(key) ? { kind: "hidden" } : { kind: "later", parts: v.parts.map((p) => ("text" in p ? { text: maskSecrets(p.text) } : p)) };
  if (key && secretKey(key) && hidesValue(key, v)) return { kind: "hidden" };
  if (v === undefined || v === null || typeof v === "function" || typeof v === "symbol") return { kind: "nothing" };
  if (typeof v === "boolean") return { kind: "text", text: v ? "Yes" : "No" };
  if (!o.exact && isTime(key, v)) return { kind: "time", at: v };
  if (typeof v === "number" || typeof v === "bigint") return { kind: "text", text: String(v) };
  if (typeof v === "string") return textNode(v);
  if (depth >= MAX_DEPTH) return { kind: "text", text: "More inside" };
  if (Array.isArray(v)) {
    if (!v.length) return { kind: "nothing" };
    const items = v.slice(0, MAX_ITEMS).map((x): Item => {
      const t = itemTitle(x);
      if (!t) return { node: readable(x, o, key, depth + 1) };
      const { [t.key]: _t, ...rest } = x as Record<string, unknown>;
      if (secretPair(x as Record<string, unknown>)) rest.value = HIDDEN_VALUE;
      return { title: t.title, node: readable(rest, o, "", depth + 1) };
    });
    return { kind: "list", items, more: v.length - items.length };
  }
  const keys = Object.keys(v as object).filter((k) => (v as Record<string, unknown>)[k] !== undefined);
  if (!keys.length) return { kind: "nothing" };
  const pair = secretPair(v as Record<string, unknown>);
  const rows = keys.slice(0, MAX_ROWS).map((k): Row => ({ key: k, label: keyLabel(k), node: pair && k === "value" ? { kind: "hidden" } : readable((v as Record<string, unknown>)[k], o, k, depth + 1), ...(isIdKey(k) ? { muted: true } : {}) }));
  return { kind: "rows", rows, more: keys.length - rows.length };
}

/** One line for a value, for a change ("Status: Open is now Done"). */
export function oneLine(v: unknown, max = 80, key = ""): string {
  const n = readable(v, {}, key);
  const s = n.kind === "text" ? n.text.replace(/\s+/g, " ").trim()
    : n.kind === "hidden" ? HIDDEN
    : n.kind === "nothing" ? "nothing"
    : n.kind === "list" ? `${n.items.length + n.more} ${n.items.length + n.more === 1 ? "item" : "items"}`
    : n.kind === "time" ? new Date(n.at).toISOString().slice(0, 16).replace("T", " ")
    : itemTitle(v)?.title ?? "details";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
