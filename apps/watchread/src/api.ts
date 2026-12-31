// What the parts of the view share: the calls to the worker, and the two ways something leaves the app, both by the person's press.
import { mini } from "@mini/sdk";
import type { Given } from "./listFile";
import type { Actions, ThoughtOf, Undo } from "./worker";

export const watchread = mini.typed<Actions>();
export const explain = (e: unknown): string => (e as { message?: string } | null)?.message || "That did not work. Try again.";

const PART = 400;
/** Bytes in one call, under what Mini takes at once. One title with all its thoughts fits. */
const PART_BYTES = 1_000_000;
/** Where the part that ends at `end` begins: thoughts can make a title long. */
function partFrom(given: readonly Given[], end: number): number {
  let from = end - 1, bytes = 0;
  for (let i = end - 1; i >= Math.max(0, end - PART); i--) { bytes += new TextEncoder().encode(JSON.stringify(given[i])).length; if (i < end - 1 && bytes > PART_BYTES) break; from = i; }
  return from;
}
/** Adds many titles as one import, so that one press takes all of them back. `onPart` hears how many are in so far. */
export async function bringIn(name: string, titles: readonly Given[], onPart?: (added: number) => void): Promise<{ added: number; undo: Undo | null }> {
  let id: string | undefined, undo: Undo | null = null, added = 0;
  // A place in “Up next” from a file is 1, 2, 3; here it is a moment, so that they stand in that order behind what is up next already.
  const now = Date.now(), given = titles.map((t) => (t.next ? { ...t, next: now + t.next } : t));
  // The last part first: what is added later stands higher in the list, and the file's own order should be kept.
  for (let end = titles.length, from = 0; end > 0; end = from) {
    from = partFrom(given, end);
    const r = await watchread.call("watchread.import.v1", { ...(id ? { import: id } : {}), name, titles: given.slice(from, end) });
    id = r.import; undo ??= r.undo; added += r.added.length;
    onPart?.(added);
  }
  return { added, undo };
}

/** Everything that was kept from every title, by its id, the first written first. */
export async function allThoughts(): Promise<Map<string, ThoughtOf[]>> {
  const all = new Map<string, ThoughtOf>(), by = new Map<string, ThoughtOf[]>();
  for (let skip = 0, count = 1; skip < count; ) {
    const r = await watchread.call("watchread.thoughts.list.v1", { limit: THOUGHTS_AT_ONCE, skip });
    for (const t of r.thoughts) all.set(`${t.title} ${t.id}`, t);
    if (!r.thoughts.length) break;
    skip += r.thoughts.length; count = r.count;
  }
  for (const t of all.values()) by.set(t.title, [t, ...(by.get(t.title) ?? [])]);
  return by;
}
const THOUGHTS_AT_ONCE = 300;

/** Hands the person a file to save, and answers with what to tell them: nothing else shows that it went. */
export function saveFile(name: string, data: string, type: string): string {
  const url = URL.createObjectURL(new Blob([data], { type: `${type};charset=utf-8` })), a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return `Saving “${name}” to your downloads.`;
}
