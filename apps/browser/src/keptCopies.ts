// `kept.items`: the words of the pages saved on Read later, looked through when Notes searches what the person kept. The copies are
// large (core/laterCopy.ts) and one call is answered in about two seconds, so they are read a few at a time, the newest first, until
// the time is up. A copy itself never leaves: only the one line where the words stand (core/kept.ts).
import { keptAround, keptHasAll, keptQueryWords } from "@mini/sdk/kept";
import { laterCopyKey } from "./core/laterCopy";

const AT_ONCE = 6;
/** Notes gives an app 2.5 seconds; the rest is for reading the list and getting the answer there. */
export const COPIES_MS = 1200;

/** A stored copy's paragraphs, read leniently: only words are taken from it (its own reader needs `URL`). */
function paragraphs(raw: unknown): string[] {
  const blocks = raw && typeof raw === "object" ? (raw as { blocks?: unknown }).blocks : undefined;
  return (Array.isArray(blocks) ? blocks : []).flatMap((b: unknown) => { const t = b && typeof b === "object" ? (b as { text?: unknown }).text : undefined; return typeof t === "string" && t ? [t] : []; });
}

/** The line of a copy where the words of a search stand; "" when it does not hold them all. */
export function lineIn(raw: unknown, words: readonly string[]): string {
  const all = paragraphs(raw);
  if (!words.length || !keptHasAll(all.join("\n"), words)) return "";
  let best = "", most = 0;
  for (const p of all) {
    const low = p.toLowerCase(), n = words.filter((w) => low.includes(w)).length;
    if (n > most) { most = n; best = p; }
    if (n === words.length) break;
  }
  return keptAround(best, words);
}

/** By page, the line where the words stand. `read` hands back stored values by key; a copy that cannot be read is passed over. */
export async function searchCopies(ids: readonly string[], query: string, read: (keys: string[]) => Promise<Record<string, unknown>>, until: number, now: () => number = Date.now): Promise<Map<string, string>> {
  const words = keptQueryWords(query), out = new Map<string, string>();
  for (let i = 0; words.length && i < ids.length && now() < until; i += AT_ONCE) {
    const some = ids.slice(i, i + AT_ONCE), got = await read(some.map(laterCopyKey)).catch((): Record<string, unknown> => ({}));
    for (const id of some) { const line = lineIn(got[laterCopyKey(id)], words); if (line) out.set(id, line); }
  }
  return out;
}
