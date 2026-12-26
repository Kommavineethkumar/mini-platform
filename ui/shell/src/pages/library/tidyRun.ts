// The work behind tidying installed apps: one app at a time, so one that fails does not stop the others, and nothing goes on in a
// workspace the person has since left (as Update all, updateAll.ts).
import { api, type ShellApp } from "../../api/client";
import { activeContext } from "../../state/store";
import { humanError } from "../common/errors";
import { scopeParam } from "../common/scopes";
import { receiptHolds, sameCopy, type TidyRun } from "./installedTidy";
import { contextKey } from "./savedCatalog";

export const placeNow = (): string => contextKey(activeContext.peek());

export async function oneByOne(apps: readonly ShellApp[], act: (a: ShellApp) => Promise<unknown>, opts: { onStep?: (at: number, a: ShellApp) => void; /** False once it should go no further. */ goOn?: () => boolean } = {}): Promise<TidyRun> {
  const place = placeNow();
  const run: TidyRun = { done: [], failed: [], left: false };
  // A return to the same workspace is a new visit, not a yes to going on.
  const unwatch = activeContext.subscribe((c) => { if (contextKey(c) !== place) run.left = true; });
  try {
    for (const [i, a] of apps.entries()) {
      if (opts.goOn?.() === false) run.left = true;
      if (run.left) break;
      opts.onStep?.(i, a);
      try { await act(a); run.done.push(a); } catch (e) { run.failed.push({ app: a, why: humanError(e) }); }
    }
    // Left during the last one: nothing was cut short.
    if (run.done.length + run.failed.length === apps.length) run.left = false;
    return run;
  } finally { unwatch(); }
}

export const turn = (on: boolean) => (a: ShellApp): Promise<unknown> => api.enable(a.id, on);

/**
 * Uninstalls one copy as the app's own settings do: with the proof the host gives for it, and only once the host's answer names it.
 * The proof is read right before, because any change to what is installed, the app removed just before included, ends an older one.
 */
export const uninstallOne = (purge: boolean) => async (a: ShellApp): Promise<void> => {
  const now = await api.app(a.id);
  if (!sameCopy(a, now)) throw new Error("It changed since you selected it. Look at it again first.");
  const proof = purge ? now.uninstallReview?.purge : now.uninstallReview?.keep;
  if (now.required || !proof) throw new Error("Mini could not check it before removing it. Open its settings to uninstall it.");
  if (!receiptHolds(await api.uninstallReviewed(a.id, scopeParam(a.scope), proof, purge), a, purge)) {
    throw new Error("Mini could not confirm this removal. Check the list before trying again.");
  }
};
