// Files to come back to (Labs): reading and changing marks from the page. Every change says what it expects to find, so a mark that another
// window or a move changed in the meantime is never written over.
import type { Kv } from "@mini/sdk";
import { MARK_PREFIX, markKey, readMark, sameMark, type Mark } from "./model";

const PAGE = 2000, MANY = 400, AT_ONCE = 8;

export async function loadMarks(kv: Kv, workspace: string | undefined): Promise<Map<string, Mark>> {
  const rows = new Map<string, unknown>();
  if (kv.getPrefix) for (const { key, value } of await kv.getPrefix(MARK_PREFIX, PAGE, workspace)) rows.set(key, value);
  if (!kv.getPrefix || rows.size >= PAGE) {
    const rest = (await kv.list(MARK_PREFIX, workspace)).filter((key) => !rows.has(key));
    for (let i = 0; i < rest.length; i += MANY) {
      const some = rest.slice(i, i + MANY);
      if (kv.getMany) for (const [key, value] of Object.entries(await kv.getMany(some, workspace))) rows.set(key, value);
      else for (const key of some) rows.set(key, await kv.get(key, workspace));
    }
  }
  const out = new Map<string, Mark>();
  for (const [key, value] of rows) { const mark = readMark(key, value); if (mark) out.set(mark.path, mark); }
  return out;
}

export interface Change { path: string; was: Mark | undefined; next: Mark | undefined }
/** "unread" is a mark that is kept but cannot be read: it is left as it is, not written over. */
export type Said = "done" | "changed" | "failed" | "unread";
/** One mark from what it was to what it is to be; "changed" when it is no longer what it was, and then nothing is written. */
export async function changeMark(kv: Kv, workspace: string | undefined, { path, was, next }: Change): Promise<Said> {
  try {
    const key = markKey(path), raw = await kv.get(key, workspace), now = raw === undefined || raw === null ? undefined : readMark(key, raw);
    if (!now && raw !== undefined && raw !== null) return "unread";
    if (!sameMark(now, was)) return "changed";
    if (kv.compareExchange) {
      const swapped = await kv.compareExchange(key, raw === null ? undefined : raw, next, workspace);
      if (swapped !== undefined) return swapped ? "done" : "changed";
    }
    if (next) await kv.set(key, next, workspace); else await kv.delete(key, workspace);
    return "done";
  } catch { return "failed"; }
}
/** Many changes in one step, where the host can: all of them, or none when one record is not what it was. Undefined where it cannot. */
export type Batch = (checks: Record<string, unknown>, entries: Record<string, unknown>, deleteKeys: string[], workspace: string | undefined) => Promise<boolean | undefined>;
const BATCH = 240, FEW = 4;
/** Many of them. Answers how each went, in the same order. A batch in which something changed meanwhile goes one by one, so only that one is left. */
export async function changeMarks(kv: Kv, workspace: string | undefined, changes: readonly Change[], batch?: Batch): Promise<Said[]> {
  const out: Said[] = new Array(changes.length), single: number[] = [];
  for (let from = 0; from < changes.length; from += BATCH) {
    const some = changes.slice(from, from + BATCH), each = () => { for (let i = 0; i < some.length; i++) single.push(from + i); };
    if (!batch || !kv.getMany || some.length <= FEW) { each(); continue; }
    try {
      const keys = some.map((c) => markKey(c.path)), raws = await kv.getMany<unknown>(keys, workspace), had = (key: string) => Object.hasOwn(raws, key) && raws[key] !== null && raws[key] !== undefined;
      if (new Set(keys).size < keys.length || some.some((c, i) => (had(keys[i] ?? "") && !readMark(keys[i] ?? "", raws[keys[i] ?? ""])) || !sameMark(had(keys[i] ?? "") ? readMark(keys[i] ?? "", raws[keys[i] ?? ""]) : undefined, c.was))) { each(); continue; }
      const entries: Record<string, unknown> = {}, gone: string[] = [];
      some.forEach((c, i) => { const key = keys[i] ?? ""; if (c.next) entries[key] = c.next; else gone.push(key); });
      if (await batch(Object.fromEntries(keys.map((key) => [key, had(key) ? { present: true, value: raws[key] } : { present: false }])), entries, gone, workspace)) for (let i = 0; i < some.length; i++) out[from + i] = "done";
      else each();
    } catch { each(); }
  }
  let at = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, single.length) }, async () => { while (at < single.length) { const i = single[at++] ?? 0, change = changes[i]; if (change) out[i] = await changeMark(kv, workspace, change); } }));
  return out;
}
/** A small list or record, changed as it is stored now. */
export async function changeValue(kv: Kv, workspace: string | undefined, key: string, next: (was: unknown) => unknown): Promise<boolean> {
  for (let turn = 0; turn < 4; turn++) {
    const was = await kv.get(key, workspace), value = next(was ?? undefined);
    const swapped = await kv.compareExchange?.(key, was ?? undefined, value, workspace);
    if (swapped) return true;
    if (swapped === undefined) { await kv.set(key, value, workspace); return true; }
  }
  return false;
}
