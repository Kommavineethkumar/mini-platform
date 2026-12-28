// One comment that tells other people something, sent once. An answer that never came may still have posted it, so the task's
// comments are read before it is sent again, and nothing is called sent until the portal shows it.
import { explain } from "./core";
import { onlyHere } from "./offlineBoard";
import { mayHaveSaved } from "./severalTasks";
import type { BoardApi } from "./portal";

export type TellApi = Pick<BoardApi, "addComment" | "comments">;
/** `waits`: kept on this device, and sent once when the connection is back. `unsure`: it may have been posted. Send the very same words next time, with `check`. */
export type Told = { ok: true; waits?: true } | { ok: false; unsure: boolean; error: string };

/** Clocks of two machines differ a little: a comment this much older than the first try can still be this one. */
const SKEW_MS = 60_000;
const UNSURE = "The portal did not confirm this, so it may not have arrived. Try again: it is not sent twice.";

export async function tellOnce(api: TellApi, note: { taskId: string; body: string; meId: string; /** When it was first tried. */ since: number; check: boolean; /** The comment it answers. */ parentId?: string }): Promise<Told> {
  const { taskId, body, meId } = note;
  const arrived = async () => (await api.comments(taskId)).some((c) => !c.from && c.author?.id === meId && c.body === body && c.createdAt >= note.since - SKEW_MS);
  if (note.check) {
    try { if (await arrived()) return { ok: true }; }
    catch { return { ok: false, unsure: true, error: UNSURE }; }
  }
  try {
    const c = await api.addComment(taskId, body, undefined, note.parentId);
    if (typeof c?.id === "string" && c.id.trim() && c.taskId === taskId && c.body === body && c.author?.id === meId) return { ok: true, ...(onlyHere(c.id) ? { waits: true } : {}) };
  } catch (e) {
    if (!mayHaveSaved(e)) return { ok: false, unsure: false, error: explain(e) };
  }
  try { if (await arrived()) return { ok: true }; } catch { /* still not known */ }
  return { ok: false, unsure: true, error: UNSURE };
}
