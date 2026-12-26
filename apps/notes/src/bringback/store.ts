// Where the days are kept: Notes' own storage on this device and in this workspace, one key a note (model.ts). The note itself is
// never written, so its words and the time it was last edited stay as they are. Every call names its workspace, so the host refuses
// one that arrives after a switch, and a change is made only on the day the person was looking at.
import { mini } from "@mini/sdk";
import { KEY_PREFIX, type NoteView } from "../core";
import { kinStoredNote } from "../kinOpen";
import { backOf, type Back } from "./model";

type Ws = string | undefined;
/** The most rows one read answers. */
const MOST = 2000;
const PART = 100;

async function many(keys: readonly string[], ws: Ws): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  for (let i = 0; i < keys.length; i += PART) {
    const part = keys.slice(i, i + PART);
    if (mini.kv.getMany) for (const [k, v] of Object.entries(await mini.kv.getMany(part, ws))) out.set(k, v);
    else await Promise.all(part.map(async (k) => { out.set(k, await mini.kv.get(k, ws)); }));
  }
  return out;
}

/** Every day kept under `prefix`. What is not one, or stands under another note's key, is left out. */
export async function readBacks(prefix: string, ws: Ws): Promise<Back[]> {
  let rows = mini.kv.getPrefix ? (await mini.kv.getPrefix(prefix, MOST, ws)).map((r) => [r.key, r.value] as const) : null;
  if (!rows || rows.length >= MOST) rows = [...await many(await mini.kv.list(prefix, ws), ws)];
  return rows.flatMap(([key, value]) => { const b = backOf(value); return b && key === prefix + b.id ? [b] : []; });
}

export const sameBack = (a: Back | null, b: Back | null): boolean => a === b || (!!a && !!b && a.id === b.id && a.day === b.day && a.why === b.why && a.setAt === b.setAt);

/** Put `next` (null: nothing) where `was` stands. False when something else stands there now, and then nothing is changed. */
export async function writeBack(prefix: string, id: string, was: Back | null, next: Back | null, ws: Ws): Promise<boolean> {
  const key = prefix + id, stored = await mini.kv.get(key, ws) ?? undefined;
  if (!sameBack(backOf(stored), was)) return false;
  if (stored === undefined && !next) return true;
  const swapped = mini.kv.compareExchange ? await mini.kv.compareExchange(key, stored, next ?? undefined, ws) : undefined;
  if (swapped === undefined) await (next ? mini.kv.set(key, next, ws) : mini.kv.delete(key, ws));
  return swapped !== false;
}

/** The notes with these ids as they are stored now, for those older than the list holds: "trash" for one in Trash (or that cannot be read as a note), null only for one that is gone. */
export async function readOlder(ids: readonly string[], ws: Ws): Promise<Map<string, NoteView | "trash" | null>> {
  const rows = await many(ids.map((id) => KEY_PREFIX + id), ws);
  return new Map(ids.map((id) => { const v = rows.get(KEY_PREFIX + id); return [id, v === undefined || v === null ? null : kinStoredNote(v, id) ?? "trash"]; }));
}
