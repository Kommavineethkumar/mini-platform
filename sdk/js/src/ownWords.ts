import { isRecord } from "./protocol";

/** Fields that hold words also when they are a single one ("Groceries"). In any other field one word may be an id or a state. */
const WORDS = /^(text|title|name|body|note|notes|label|question|answer|words|comment|message|reason)$/i;
const MAX_CHARS = 60_000, MAX_DEPTH = 6;

function strings(value: unknown, key: string, depth: number, out: Set<string>): Set<string> {
  if (typeof value === "string") {
    const line = value.trim();
    if (line && (WORDS.test(key) || /\s/.test(line))) out.add(line);
  } else if (depth < MAX_DEPTH) {
    if (Array.isArray(value)) for (const v of value) strings(v, key, depth + 1, out);
    else if (isRecord(value)) for (const [k, v] of Object.entries(value)) strings(v, k, depth + 1, out);
  }
  return out;
}

/** What was written in `value` that is not in `before`, the entry as it was: a teammate's own words in it are left out. */
export function ownWords(value: unknown, before?: unknown): string {
  const theirs = strings(before, "text", 0, new Set());
  return [...strings(value, "", 0, new Set())].filter((s) => !theirs.has(s)).join("\n").slice(0, MAX_CHARS);
}
