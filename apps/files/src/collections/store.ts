// Collections (Labs): reading and changing them from the page. Every change is made to what is stored now, so one that another window, the
// agent or a move made in the meantime is never written over.
import type { Kv } from "@mini/sdk";
import { keyOf, over, PREFIX, readCollection, type Collection } from "./model";

export async function load(kv: Kv, workspace: string | undefined): Promise<Map<string, Collection>> {
  const rows: [string, unknown][] = kv.getPrefix ? (await kv.getPrefix(PREFIX, 500, workspace)).map(({ key, value }) => [key, value])
    : await Promise.all((await kv.list(PREFIX, workspace)).map(async (key): Promise<[string, unknown]> => [key, await kv.get(key, workspace)]));
  return new Map(rows.flatMap(([key, value]) => { const c = readCollection(key, value); return c ? [[c.id, c] as const] : []; }));
}

/** "gone": it was deleted meanwhile. "unread": something is kept there that this Files cannot read, and it was left as it is. */
export type Said = "done" | "gone" | "unread" | "failed";
export interface Outcome { said: Said; now?: Collection; was?: Collection }
/** `change` is asked again when it was changed meanwhile. It gets nothing when there is none, and answers nothing to delete it. */
export async function change(kv: Kv, workspace: string | undefined, id: string, to: (now: Collection | undefined) => Collection | undefined | "leave"): Promise<Outcome> {
  const key = keyOf(id);
  try {
    for (let turn = 0; turn < 5; turn++) {
      const raw = (await kv.get(key, workspace)) ?? undefined, was = raw === undefined ? undefined : readCollection(key, raw);
      if (raw !== undefined && !was) return { said: "unread" };
      const next = to(was);
      if (next === "leave") return { said: was ? "done" : "gone", ...(was ? { now: was, was } : {}) };
      const value = next && over(raw, next);
      if (kv.compareExchange) {
        const swapped = await kv.compareExchange(key, raw, value, workspace);
        if (swapped === false) continue;
        if (swapped) return { said: "done", now: next, was };
      }
      if (value) await kv.set(key, value, workspace); else await kv.delete(key, workspace);
      return { said: "done", now: next, was };
    }
  } catch { /* Said below. */ }
  return { said: "failed" };
}
