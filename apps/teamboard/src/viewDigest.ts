// The view's half of the digest (digest.ts): a little after a personal board was read or saved here, its digest is put right.
import { mini } from "@mini/sdk";
import { inOrganisation } from "./core";
import type { Ctx } from "./core";
import { dropDigests, keepDigest } from "./digest";
import type { PersonStore } from "./digest";
import { EVERYWHERE_LAB, boardLab } from "./labs";
import { personalKey } from "./personal";

const WAIT_MS = 400;

export const viewPerson: PersonStore = (op, args) => mini.cap("storage.person", op, args);

/** On, and in a personal workspace: an organisation's context never writes to the store that follows the person. */
const keeps = (): boolean => { try { return boardLab(mini.settings, EVERYWHERE_LAB) && !inOrganisation(mini.context as Ctx); } catch { return false; } };

const waiting = new Map<string, ReturnType<typeof setTimeout>>();

/** This workspace's board was read or saved here. Quick changes in a row make one digest, of the board as it is then. */
export function boardSeen(workspace: string): void {
  if (!keeps()) return;
  clearTimeout(waiting.get(workspace));
  waiting.set(workspace, setTimeout(() => {
    waiting.delete(workspace);
    void (async () => {
      // Read again, past what this view knew: the worker may have changed the board since. Refused once the workspace changed.
      const saved = await mini.kv.get(personalKey(workspace), workspace);
      if (keeps()) await keepDigest(viewPerson, workspace, saved);
    })().catch(() => { /* not allowed, or an older Mini: the board works as before */ });
  }, WAIT_MS));
}

/**
 * While a view is open: this personal board's digest is kept with the lab on, and every digest goes when it is seen off. In an
 * organisation's workspace nothing is written or looked for; only turning the lab off there takes the digests away.
 */
export function followDigest(ctx: Ctx): () => void {
  const personal = !inOrganisation(ctx);
  let was: boolean | undefined;
  const changed = (settings: unknown) => {
    const on = boardLab(settings, EVERYWHERE_LAB), before = was;
    was = on;
    if (on === before) return;
    if (on) { if (personal) boardSeen(ctx.workspace); }
    else if (personal || before) void dropDigests(viewPerson).catch(() => { /* nothing kept, or not allowed */ });
  };
  try { changed(mini.settings); } catch { /* not hosted yet */ }
  return mini.on("settings", changed);
}
