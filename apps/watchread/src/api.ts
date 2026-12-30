// What the parts of the view share: the calls to the worker, and the two ways something leaves the app, both by the person's press.
import { mini } from "@mini/sdk";
import type { Given } from "./listFile";
import type { Actions, Undo } from "./worker";

export const watchread = mini.typed<Actions>();
export const explain = (e: unknown): string => (e as { message?: string } | null)?.message || "That did not work. Try again.";

const PART = 400;
/** Adds many titles as one import, so that one press takes all of them back. `onPart` hears how many are in so far. */
export async function bringIn(name: string, titles: readonly Given[], onPart?: (added: number) => void): Promise<{ added: number; undo: Undo | null }> {
  let id: string | undefined, undo: Undo | null = null, added = 0;
  // A place in “Up next” from a file is 1, 2, 3; here it is a moment, so that they stand in that order behind what is up next already.
  const now = Date.now(), given = titles.map((t) => (t.next ? { ...t, next: now + t.next } : t));
  // The last part first: what is added later stands higher in the list, and the file's own order should be kept.
  for (let end = titles.length; end > 0; end -= PART) {
    const r = await watchread.call("watchread.import.v1", { ...(id ? { import: id } : {}), name, titles: given.slice(Math.max(0, end - PART), end) });
    id = r.import; undo ??= r.undo; added += r.added.length;
    onPart?.(added);
  }
  return { added, undo };
}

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
