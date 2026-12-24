// Live board: pictures the person gave the run on its board. One picture is as much as one storage value holds, so each waits in its own
// record beside the run's `ctl:` record, which says only that there is one. The run takes it when it takes the message it came with.
import { K, updateKv } from "../store";
import type { ContentBlock, KvStore, ModelMessage } from "../types";
import { normalizedImageType } from "../vision";

/** A storage value holds 1 MiB; this leaves room for the rest of the record. In base64 characters. */
export const MAX_PICTURE_B64 = 900_000;
/** As many as steering messages can wait (MAX_REMOTE_STEERS): older ones give way with theirs. */
const WAITING = 10;
export interface GivenPicture { name: string; type: string; data: string }
/** What stands in a picture's place once it is known that this model cannot look at one. */
export const UNSEEN_PICTURE = "[The person gave a picture here. You cannot look at pictures. If it matters, ask them what it shows.]";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** `picture` as `agent.run.steer.v1` was given it, or null. */
export function parsePicture(v: unknown): GivenPicture | null {
  if (!isRecord(v) || typeof v.name !== "string" || !v.name.trim() || v.name.length > 200 || typeof v.type !== "string" || typeof v.data !== "string") return null;
  const type = normalizedImageType(v.type), { data } = v;
  return type && data.length > 0 && data.length <= MAX_PICTURE_B64 && data.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(data) ? { name: v.name.trim(), type, data } : null;
}

const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
export async function leavePicture(kv: KvStore, runId: string, id: string, picture: GivenPicture): Promise<void> {
  // The list goes first: a picture that no list names would never be found again to be deleted.
  let gone: string[] = [];
  await updateKv<string[]>(kv, K.pictures(runId), (cur) => { const all = [...listOf(cur).filter((x) => x !== id), id]; gone = all.slice(0, -WAITING); return all.slice(-WAITING); });
  await kv.set(K.picture(runId, id), picture);
  for (const old of gone) await kv.delete?.(K.picture(runId, old));
}
/** The picture that came with message `id`, taken out of storage: the chat has it from now on. */
export async function takePicture(kv: KvStore, runId: string, id: string): Promise<GivenPicture | undefined> {
  try { return parsePicture(await kv.get(K.picture(runId, id))) ?? undefined; } catch { return undefined; }
}
/** Deletes the pictures of a run that still wait, or only those named. */
export async function dropPictures(kv: KvStore, runId: string, only?: readonly string[]): Promise<void> {
  const had = await kv.get(K.pictures(runId)), all = listOf(had);
  if (had === undefined) return;
  for (const id of all) if (!only || only.includes(id)) await kv.delete?.(K.picture(runId, id));
  if (!only) { await kv.delete?.(K.pictures(runId)); return; }
  await updateKv<string[]>(kv, K.pictures(runId), (cur) => listOf(cur).filter((x) => !only.includes(x)));
}

/** Puts words in the place of these pictures, wherever they stand in the history. */
export function hidePictures(history: ModelMessage[], data: ReadonlySet<string>): boolean {
  let any = false;
  for (const m of history) {
    if (typeof m.content === "string" || !m.content.some((b) => b.type === "image" && data.has(b.data))) continue;
    m.content = m.content.map((b): ContentBlock => (b.type === "image" && data.has(b.data) ? { type: "text", text: UNSEEN_PICTURE } : b));
    any = true;
  }
  return any;
}
