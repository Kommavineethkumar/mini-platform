/** Local snippets and symbols available to the command palette (flow SRC-11). */
import type { ClipboardEntry } from "../../state/desktopBridge";
import { keepDamaged } from "../../state/keepDamaged";

export interface Snippet { id: string; title: string; text: string }
export { SYMBOLS, symbolMatches, type SymbolEntry, type SymbolGroup } from "./symbols";

export const BUILTIN_SNIPPETS: readonly Snippet[] = [
  { id: "date", title: "Today's date", text: "{date}" },
  { id: "datetime", title: "Current date and time", text: "{datetime}" },
  { id: "clipboard", title: "Clipboard contents", text: "{clipboard}" },
];

export const SNIPPETS_KEY = "mini.palette.snippets.v1";

const isSnippet = (entry: unknown): entry is Snippet => {
  const s = entry as Partial<Snippet> | null;
  return s !== null && typeof s === "object" && typeof s.id === "string" && typeof s.title === "string" && typeof s.text === "string";
};
/** Snippets that do not read are copied aside before anything is saved over them. Throws when there is no room for the copy. */
const keepUnread = () => keepDamaged(SNIPPETS_KEY, (v) => Array.isArray(v) && v.every(isSnippet), "your saved snippets");

/** The snippets that can be read in a stored list. */
export const snippetsIn = (stored: unknown): Snippet[] => (Array.isArray(stored) ? stored.filter(isSnippet) : []);

export function readSnippets(): Snippet[] {
  try { keepUnread(); } catch { /* no room for the copy: `saveSnippets` does not write over it */ }
  try { return snippetsIn(JSON.parse(localStorage.getItem(SNIPPETS_KEY) ?? "[]")); } catch { return []; }
}

export function saveSnippets(snippets: Snippet[]): void {
  keepUnread();
  localStorage.setItem(SNIPPETS_KEY, JSON.stringify(snippets));
}

/** Placeholders Mini fills from the device: the date and time now, and the newest entry of the clipboard history. */
export const DEVICE_PLACEHOLDERS = ["date", "time", "datetime", "clipboard"] as const;
const DEVICE: ReadonlySet<string> = new Set(DEVICE_PLACEHOLDERS);

/** The most fields one snippet asks for; a later `{…}` stays as written. */
export const MAX_FIELDS = 8;

/** `{name}`: a letter, then up to 31 letters, digits, spaces, `_` or `-`. `{ x }`, `{}` and JSON-ish braces stay as written. */
const TOKEN = /\{([A-Za-z][A-Za-z0-9 _-]{0,31})\}/g;

const fieldKey = (name: string) => name.trim().toLowerCase();

/**
 * The fields a snippet asks for before it is used, in the order they first appear, each once (case aside): every `{name}`
 * that is not a device placeholder. `{clipboard}` is asked for too when the clipboard history has nothing to give.
 */
export function snippetFields(text: string, clipboardKnown = true): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(TOKEN)) {
    const name = m[1].trim();
    const key = fieldKey(name);
    if (!name || seen.has(key)) continue;
    if (DEVICE.has(key) && !(key === "clipboard" && !clipboardKnown)) continue;
    if (out.length >= MAX_FIELDS) break;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/** Every placeholder the text uses, device ones included, each once in first-use order (for the row's line). */
export function snippetPlaceholders(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of text.matchAll(TOKEN)) {
    const key = fieldKey(m[1]);
    if (!seen.has(key)) { seen.add(key); out.push(`{${m[1].trim()}}`); }
  }
  return out;
}

/**
 * The snippet's text with its placeholders filled: `{date}`, `{time}` and `{datetime}` from `now` in this device's locale,
 * `{clipboard}` from `clipboard` (unless a field value for it was typed), and each field from `values` (keyed by name, case
 * aside). A field with no value given stays as written.
 */
export function expandSnippet(text: string, now: Date, clipboard: string, values: Readonly<Record<string, string>> = {}): string {
  const typed = new Map(Object.entries(values).map(([k, v]) => [fieldKey(k), v]));
  const device = new Map<string, () => string>([
    ["date", () => now.toLocaleDateString()], ["time", () => now.toLocaleTimeString()],
    ["datetime", () => now.toLocaleString()], ["clipboard", () => clipboard],
  ]);
  return text.replace(TOKEN, (whole, name: string) => {
    const key = fieldKey(name);
    const v = typed.get(key);
    if (v !== undefined) return v;
    const fill = device.get(key);
    return fill ? fill() : whole;
  });
}

/** What `{clipboard}` fills from: the newest entry the shell's clipboard history already holds, or null when it holds none. */
export function latestClipboard(entries: readonly ClipboardEntry[]): string | null {
  let best: ClipboardEntry | null = null;
  for (const e of entries) if (!best || e.copiedAt > best.copiedAt) best = e;
  return best ? best.text : null;
}
