// "What it can touch", round fifty-five: one put-back, wherever you revoked it (portal.html#touch, Installed: "Undo for 10
// minutes (tick it again)"). Round fifty-three kept a revoked tile pressable for 10 minutes, but only while that app's
// Library page stayed open, and Settings' across-apps map still gave 10 seconds. Here a revoke Mini can put back (every
// grant it took is a Trust line the host keeps whole) is kept for 10 minutes in this window's memory, keyed by the app,
// the capability and the context it was made in. The app's Library page and Settings › What your apps can touch both read
// it, so a revoke made on one can be put back from the other, or after leaving and coming back.
//
// It only ever takes back the person's own revoke: a put-back restores exactly the Trust lines that press struck (the host
// re-inserts the stored grant, same id and limits), once, whichever place presses it. It never grants anything new: a
// capability held again by a newer yes drops its put-back, and so does one put back some other way (the Trust ledger).
// Nothing is stored on disk or sent anywhere; closing the window forgets it.
import { signal } from "@preact/signals";
import type { Grant } from "@mini/types";
import { contexts } from "../../state/store";
import { TILE_UNDO_MS, heldAnew, tileName, undoMapRevoke, undoRefusal, type MapRevoke, type RevokeApi } from "./touchMap";
import { dropTaken } from "./touchTaken";

/** One revoke that can still be put back: whose, which capability, the press itself, until when, and where it was made. */
export interface PutBack { appId: string; appName: string; cap: string; r: MapRevoke; until: number; where: string; undoing?: boolean }

type HeldGrant = Pick<Grant, "id" | "capability" | "decision">;

/** Every put-back in this window, newest last. Read `.value` in a component so it redraws when one comes or goes. */
export const putBacks = signal<readonly PutBack[]>([]);

// A press is put back once, from whichever place presses first (a tile, a row, a toast's Undo).
let spent = new WeakSet<MapRevoke>();
// Put-backs seen with every grant they struck gone: if one of those grants shows up again, it was put back some other way.
let seenGone = new WeakSet<MapRevoke>();
const timers = new Map<MapRevoke, ReturnType<typeof setTimeout>>();

/** The context a revoke was made in (the shell's active account, org, workspace and project). */
export const whereNow = (): string => JSON.stringify(contexts.peek()?.active ?? null);

/** Forget one put-back (put back, refused, timed out or replaced). */
export function dropPutBack(r: MapRevoke): void {
  const t = timers.get(r);
  if (t !== undefined) { clearTimeout(t); timers.delete(r); }
  if (putBacks.peek().some((p) => p.r === r)) putBacks.value = putBacks.peek().filter((p) => p.r !== r);
}

/**
 * Keep a revoke for 10 minutes, if Mini can put it back. A newer revoke of the same app's capability in the same place
 * replaces an older one. Returns what was kept, or nothing for a revoke with no undo (an install or dev-folder grant).
 */
export function keepPutBack(o: { appId: string; appName: string; r: MapRevoke }, now = Date.now()): PutBack | undefined {
  if (!o.r.undoable) return undefined;
  const p: PutBack = { appId: o.appId, appName: o.appName, cap: o.r.capability, r: o.r, until: now + TILE_UNDO_MS, where: whereNow() };
  for (const old of putBacks.peek()) if (old.appId === p.appId && old.cap === p.cap && old.where === p.where) dropPutBack(old.r);
  putBacks.value = [...putBacks.peek(), p];
  timers.set(o.r, setTimeout(() => { timers.delete(o.r); dropPutBack(o.r); }, TILE_UNDO_MS));
  return p;
}

/**
 * Whether a put-back still stands for the grants a place reads now (the app's own grants): in its 10 minutes, made in this
 * context, not pressed yet, not held again by a newer yes, and not put back some other way since.
 */
export function standing(p: PutBack, own: readonly HeldGrant[], now = Date.now()): boolean {
  if (now >= p.until || spent.has(p.r) || p.where !== whereNow()) return false;
  if (heldAnew(p.r, own)) return false;
  const back = own.some((g) => g.decision !== "deny" && p.r.struck.includes(`grant:${g.id}`));
  // Right after the press a place may still show the grants it read before it (they hold the struck ids): that is not a
  // put-back. Once a read showed them gone, seeing one again means it came back another way.
  if (!back) { seenGone.add(p.r); return true; }
  return !seenGone.has(p.r);
}

/** The put-backs standing for one app (its own grants) or, with no app, for every app (all grants, each read as its app's). */
export function putBacksFor(appId: string | undefined, grants: readonly (HeldGrant & { appId?: string })[], now = Date.now()): PutBack[] {
  return putBacks.value.filter((p) => (appId === undefined || p.appId === appId)
    && standing(p, appId === undefined ? grants.filter((g) => g.appId === undefined || g.appId === p.appId) : grants, now));
}

/**
 * What a put-back said: a line for the toast, or the refusal in words for the page's error line. `back`: the capability the
 * app can reach again, when this press itself put it back (not when a newer yes already held it).
 */
export type PutBackResult = { said: string; back?: string } | { error: string };

/**
 * Put back exactly what one revoke took, on the person's press. Once only: a second press anywhere does nothing (undefined).
 * `own` is the app's grants as the page reads them now: held again by a newer yes, nothing is restored, so it never adds a
 * second grant. The put-back goes either way; a refused one says why.
 */
export async function putBack(api: Pick<RevokeApi, "restoreTrust">, x: { appName: string; r: MapRevoke }, own: readonly HeldGrant[]): Promise<PutBackResult | undefined> {
  const { r } = x;
  if (!r.undoable || spent.has(r)) return undefined;
  spent.add(r);
  const name = tileName(r.capability);
  if (heldAnew(r, own)) { dropPutBack(r); return { said: `${x.appName} can already reach ${name} again, from a newer yes` }; }
  if (putBacks.peek().some((p) => p.r === r)) putBacks.value = putBacks.peek().map((p) => (p.r === r ? { ...p, undoing: true } : p));
  try {
    await undoMapRevoke(api, r);
    // Round one hundred: the area is held again, so its record of being taken back goes (touchTaken.ts).
    dropTaken(r);
    return { said: `${x.appName} can reach ${name} again`, back: r.capability };
  } catch (e) {
    return { error: undoRefusal(e) };
  } finally {
    dropPutBack(r);
  }
}

/** Whether a press was already put back (or tried), so a late toast or a second place offers nothing. */
export const putBackSpent = (r: MapRevoke): boolean => spent.has(r);

/**
 * Take one put-back for a press made elsewhere ("Don't allow any of it"'s own Undo), so no tile, row or toast can put the
 * same lines back a second time. True when it was still free: the caller then restores those lines itself. Either way the
 * put-back goes from every place.
 */
export function claimPutBack(r: MapRevoke): boolean {
  const free = r.undoable && !spent.has(r);
  spent.add(r);
  dropPutBack(r);
  return free;
}

/** Tests: forget every put-back and every press. */
export function resetPutBacksForTest(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  spent = new WeakSet();
  seenGone = new WeakSet();
  putBacks.value = [];
}
