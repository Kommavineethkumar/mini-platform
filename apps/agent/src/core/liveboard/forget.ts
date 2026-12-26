// Live board: a deleted chat's own board goes with the chat. Canvas keeps it, so Canvas is asked. A deletion never waits long
// for it and never fails on it: a Canvas that could not do it now is asked again at the next deletion.
import type { KvStore } from "../types";
import { FORGET_ACTION, chatTarget } from "./types";

/** Deleted chats whose board Canvas has not confirmed gone. */
export const FORGET_KEY = "liveboard:forget";
/** Set when a chat's own board is first drawn: only such a chat has anything for Canvas to forget. */
export const boardKey = (id: string): string => `liveboard:has:${id}`;
const KEEP = 200;
const WAIT_MS = 4000;

/** Asks Canvas as the Agent app (not as a run). Rejects, with the host's `code`, when it was not done. */
export type AskCanvas = (action: string, input: { session: string }) => Promise<unknown>;

const codeOf = (e: unknown): unknown => (e as { code?: unknown } | null | undefined)?.code;

async function ask(call: AskCanvas, id: string): Promise<"done" | "later"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      call(FORGET_ACTION, { session: chatTarget(id).session ?? id }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Canvas did not answer in time.")), WAIT_MS); }),
    ]);
    return "done";
  } catch (e) {
    // No Canvas here, or one from before chats had boards: there is nothing to forget.
    return codeOf(e) === "not_found" ? "done" : "later";
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** `AgentStore`'s `onDeleted`: forget this chat's board, then the ones an earlier deletion could not. */
export function boardForgetter(kv: KvStore, call: AskCanvas): (id: string) => Promise<void> {
  return async (id) => {
    const stored = await kv.get<unknown>(FORGET_KEY);
    const waiting = Array.isArray(stored) ? stored.filter((x): x is string => typeof x === "string" && x !== id) : [];
    const has = (await kv.get<unknown>(boardKey(id))) !== undefined;
    if (has) await kv.delete?.(boardKey(id));
    const left = has ? [...waiting, id] : [...waiting];
    // The newest first; the first one Canvas cannot take ends the round.
    while (left.length && (await ask(call, left[left.length - 1] as string)) === "done") left.pop();
    if (left.length !== waiting.length || left.some((x, i) => x !== waiting[i])) await kv.set(FORGET_KEY, left.slice(-KEEP));
  };
}
