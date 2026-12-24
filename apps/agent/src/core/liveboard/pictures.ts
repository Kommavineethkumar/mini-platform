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
/** What stands in a picture's place when this model cannot look at one, and when it could not open this one. */
export const UNSEEN_PICTURE = "[The person gave a picture here. You cannot look at pictures. If it matters, ask them what it shows.]";
export const UNOPENED_PICTURE = "[The person gave a picture here, and it could not be opened. Say so if it matters.]";

const STARTS = [["iVBORw0KGgo", "image/png"], ["/9j/", "image/jpeg"], ["UklGR", "image/webp"], ["R0lGOD", "image/gif"]] as const;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** `picture` as `agent.run.steer.v1` was given it, or null. */
export function parsePicture(v: unknown): GivenPicture | null {
  if (!isRecord(v) || typeof v.name !== "string" || !v.name.trim() || v.name.length > 200 || typeof v.type !== "string" || typeof v.data !== "string") return null;
  // What the file is counts, not what it is called: a provider refuses a JPEG that was saved as .png.
  const { data } = v, type = normalizedImageType(v.type) && (STARTS.find(([start]) => data.startsWith(start))?.[1] ?? normalizedImageType(v.type));
  return type && data.length > 0 && data.length <= MAX_PICTURE_B64 && data.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(data) ? { name: v.name.trim(), type, data } : null;
}

const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
export async function leavePicture(kv: KvStore, runId: string, id: string, picture: GivenPicture): Promise<void> {
  // The list goes first: a picture that no list names would never be found again to be deleted.
  let gone: string[] = [];
  await updateKv<string[]>(kv, K.pictures(runId), (cur) => { const all = [...listOf(cur).filter((x) => x !== id), id]; gone = all.slice(0, -WAITING); return all.slice(-WAITING); });
  await kv.set(K.picture(runId, id), picture);
  // The run may have ended between the two: then no list names this one any more.
  if (!listOf(await kv.get(K.pictures(runId))).includes(id)) gone.push(id);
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

/** The provider's own status: the host gives every refusal on as a 502 and keeps the real one in `detail`. */
const statusOf = (e: unknown): number | undefined => {
  const o = isRecord(e) || e instanceof Error ? (e as { status?: unknown; detail?: unknown }) : {}, inner = isRecord(o.detail) ? o.detail.status : undefined;
  return typeof inner === "number" ? inner : typeof o.status === "number" ? o.status : undefined;
};
const wordsOf = (e: unknown): string => (typeof e === "string" ? e : isRecord(e) || e instanceof Error ? String((e as { message?: unknown }).message ?? "") : "");
const PICTURE = /\bimages?\b|image_url|\bvision\b|multi-?modal|media[ _-]?type|base64/i;
const BLIND = /(?:not|n't|only)\b[^.\n]{0,40}\b(?:support|accept|allow|available)|unsupported|no endpoints|unknown variant|(?:support|accept)s? only|missing data required/i;
/** Whether the pictures in a call may be why it was refused. It is only known once the call goes through without them. */
export function mayBePicture(e: unknown): boolean {
  const status = statusOf(e);
  if (status === 401 || status === 402 || status === 403 || status === 429 || (status !== undefined && status >= 500)) return false;
  return PICTURE.test(wordsOf(e)) || status === 400 || status === 404 || status === 413 || status === 415 || status === 422;
}
/** The refusal says that the model looks at no pictures, and not that something is wrong with this one. */
export const saysBlind = (e: unknown): boolean => PICTURE.test(wordsOf(e)) && BLIND.test(wordsOf(e)) && !/appears to be|corrupt|too (?:large|big)|exceed|could not process|dimensions/i.test(wordsOf(e));

/** Puts words in the place of these pictures, wherever they stand in the history. Answers how to put them back, or null when none is there. */
export function hidePictures(history: ModelMessage[], data: ReadonlySet<string>, words: string): (() => void) | null {
  const was: [ModelMessage, ModelMessage["content"]][] = [];
  for (const m of history) {
    if (typeof m.content === "string" || !m.content.some((b) => b.type === "image" && data.has(b.data))) continue;
    was.push([m, m.content]);
    m.content = m.content.map((b): ContentBlock => (b.type === "image" && data.has(b.data) ? { type: "text", text: words } : b));
  }
  return was.length ? () => { for (const [m, content] of was) m.content = content; } : null;
}
