// Words typed in Builder and not sent yet, kept on this device until they are: Start's description, the next change of each app, and the
// lines of "Your own list". Close Mini halfway, and they are there again. Pure; ui/useTypedWords.ts reads and writes them.
import { type FieldRow, KINDS, MAX_LABEL, MAX_WORD, newRow } from "./fieldRows";

export const TYPED_KEY = "builder:typed";
/** The places that are no app's chat. An app's words are kept by its id. */
export const START_WORDS = "start", LIST_WORDS = "own-list";
/** Words nobody came back to for this long are let go. */
export const TYPED_MS = 14 * 24 * 60 * 60_000;
const MAX_KEPT = 30, MAX_CHARS = 20_000;

export type TypedBook = Record<string, { text: string; at: number }>;

/** What storage holds, checked: the newest places first, and none that is empty or too old. */
export function readTyped(raw: unknown, now: number): TypedBook {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const good = Object.entries(raw as Record<string, unknown>).flatMap(([key, v]) => {
    const { text, at } = (v ?? {}) as { text?: unknown; at?: unknown };
    return typeof text === "string" && text.trim() && typeof at === "number" && now - at < TYPED_MS ? [[key, { text: text.slice(0, MAX_CHARS), at }] as const] : [];
  });
  return Object.fromEntries(good.sort(([, a], [, b]) => b.at - a.at).slice(0, MAX_KEPT));
}

/** The book with these places as they are now; empty words take a place out. */
export function withTyped(book: TypedBook, changes: ReadonlyMap<string, string>, now: number): TypedBook {
  const next: Record<string, unknown> = { ...book };
  for (const [key, text] of changes) next[key] = { text, at: now };
  return readTyped(next, now);
}

/** The form of "Your own list" as words to keep, and "" when nothing is filled in. `first`: the lines it starts with. */
export function listWords(said: string, rows: readonly FieldRow[], first: readonly FieldRow[]): string {
  const lines = (of: readonly FieldRow[]) => of.map((r) => ({ label: r.label, type: r.type, ...(r.options ? { options: r.options.map((o) => o.word) } : {}), ...(r.kind ? { kind: r.kind } : {}), ...(r.required ? { required: true } : {}), ...(r.unique ? { unique: true } : {}) }));
  const now = lines(rows);
  return said.trim() || JSON.stringify(now) !== JSON.stringify(lines(first)) ? JSON.stringify({ said, rows: now }) : "";
}

/** The form from its kept words; null when they are none or make no sense. */
export function readListWords(text: string | undefined): { said: string; rows: FieldRow[] } | null {
  let raw: { said?: unknown; rows?: unknown };
  try { raw = JSON.parse(text ?? ""); } catch { return null; }
  if (!raw || typeof raw.said !== "string" || !Array.isArray(raw.rows) || raw.rows.length === 0 || raw.rows.length > 100) return null;
  const rows: FieldRow[] = [];
  for (const r of raw.rows as { label?: unknown; type?: unknown; options?: unknown; kind?: unknown; required?: unknown; unique?: unknown }[]) {
    const kind = r?.type === "record" ? "record" : KINDS.find((k) => k.type === r?.type)?.type;
    if (!r || typeof r.label !== "string" || !kind) return null;
    const words = Array.isArray(r.options) ? r.options.filter((w): w is string => typeof w === "string").map((w) => w.slice(0, MAX_WORD)) : undefined;
    // The ids are new ones: those it had may be in use by now.
    rows.push({ ...newRow(r.label.slice(0, MAX_LABEL), kind === "worked" ? "text" : kind, words), ...(typeof r.kind === "string" ? { kind: r.kind.slice(0, MAX_WORD) } : {}), ...(r.required === true ? { required: true } : {}), ...(r.unique === true ? { unique: true } : {}) });
  }
  return { said: raw.said, rows };
}
