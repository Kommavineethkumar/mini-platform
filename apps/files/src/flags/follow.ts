// Files to come back to (Labs): the worker's side. Marks go along with every rename, move, tidy, Trash and restore that Files makes, whoever
// asked for it, because they all pass here. A copy takes no mark. With the switch off nothing is read; a file that moved meanwhile is found
// again from the page of marked files (seek.ts).
import type { WorkerCtx } from "@mini/sdk/worker";
import { TRASH_DIR } from "../core";
import { FLAGS_KEY, followSteps, insidePrefix, LONG_PREFIX, MARK_PREFIX, markKey, movedPath, readMark, type Mark } from "./model";

interface Row { key: string; raw: unknown; mark: Mark }
const PAGE = 2000, BATCH = 150;
const flagsOn = (ctx: WorkerCtx): boolean => ctx.settings?.[FLAGS_KEY] === true;

async function rowsUnder(ctx: WorkerCtx, prefix: string): Promise<[string, unknown][]> {
  let known: [string, unknown][] | undefined;
  try {
    const page = await ctx.cap<{ entries?: { key: string; value?: unknown }[] }>("storage.kv", "getPrefix", { prefix, limit: PAGE });
    if (Array.isArray(page?.entries)) known = page.entries.map((e) => [e.key, e.value]);
  } catch { /* A host without it: one by one below. */ }
  if (known && known.length < PAGE) return known;
  const had = new Set(known?.map(([key]) => key));
  const rest = ((await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? []).filter((key) => !had.has(key));
  return [...(known ?? []), ...await Promise.all(rest.map(async (key): Promise<[string, unknown]> => [key, (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value]))];
}
const usable = (rows: [string, unknown][]): Row[] => rows.flatMap(([key, raw]) => { const mark = readMark(key, raw); return mark ? [{ key, raw, mark }] : []; });
/** The marks a change can touch: all of them, or those of one path and of what is inside it. */
async function rowsFor(ctx: WorkerCtx, from: string | undefined): Promise<Row[]> {
  if (from === undefined) return usable(await rowsUnder(ctx, MARK_PREFIX));
  const key = markKey(from), [own, inside, long] = await Promise.all([ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }), rowsUnder(ctx, insidePrefix(from)), rowsUnder(ctx, LONG_PREFIX)]);
  return [...new Map(usable([[key, own?.value], ...inside, ...long]).map((row) => [row.key, row])).values()];
}
const present = (value: unknown) => ({ present: true, value });

/** `moved` answers where a path is now. False when some marks could not go along; the files are where they are either way. */
export async function followMarks(ctx: WorkerCtx, moved: (path: string) => string, from?: string): Promise<boolean> {
  if (!flagsOn(ctx)) return true;
  try {
    for (let turn = 0; turn < 3; turn++) {
      const rows = await rowsFor(ctx, from), raws = new Map(rows.map((row) => [row.mark.path, row.raw])), steps = followSteps(rows.map((row) => row.mark), moved);
      if (!steps.length) return true;
      let all = true;
      for (let i = 0; i < steps.length; i += BATCH) {
        const some = steps.slice(i, i + BATCH), entries = Object.fromEntries(some.map((s) => [markKey(s.next.path), { ...(raws.get(s.was.path) as object), path: s.next.path }]));
        // The old records go and the new ones come in one step, and only while the old ones are still what was read.
        let done: boolean | undefined;
        try {
          done = (await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", {
            checks: Object.fromEntries(some.map((s) => [markKey(s.was.path), present(raws.get(s.was.path))])), entries, deleteKeys: some.map((s) => markKey(s.was.path)).filter((key) => !(key in entries)),
          }))?.swapped === true;
        } catch { done = undefined; }
        if (done === undefined) {
          // One by one: the new place is written before the old one is let go, so a mark is never nowhere.
          for (const s of some) {
            await ctx.cap("storage.kv", "set", { key: markKey(s.next.path), value: entries[markKey(s.next.path)] });
            await ctx.cap("storage.kv", "compareExchange", { key: markKey(s.was.path), expected: present(raws.get(s.was.path)), replacement: { present: false } });
          }
        } else if (!done) all = false;
      }
      // Someone changed a mark in the same moment: what is left is read and moved again.
      if (all) return true;
    }
    return false;
  } catch { return false; }
}
/** The same for one file or folder and what is inside it. */
export const followMark = (ctx: WorkerCtx, from: string, to: string): Promise<boolean> => followMarks(ctx, (path) => movedPath(path, from, to), from);

/** Trash was emptied: the marks of what was deleted for good go too. `left` are the places in Trash that stayed. */
export async function dropTrashed(ctx: WorkerCtx, left: ReadonlySet<string>): Promise<void> {
  if (!flagsOn(ctx)) return;
  try {
    for (const row of await rowsFor(ctx, TRASH_DIR)) {
      if (row.mark.path.startsWith(`${TRASH_DIR}/`) && !left.has(row.mark.path.split("/")[1] ?? "")) await ctx.cap("storage.kv", "compareExchange", { key: row.key, expected: present(row.raw), replacement: { present: false } });
    }
  } catch { /* They stay out of sight with the rest of Trash. */ }
}
