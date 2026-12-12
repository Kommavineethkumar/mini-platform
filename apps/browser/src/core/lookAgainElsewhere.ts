// Look again (Labs, browse.html#look-again): every Browser view agrees on what was forgotten. "To forget: this page's Forget
// button", and "one button forgets it all". The kept page text is one store for every Browser view (another pane, a popped-out
// window, another Mini window), but what each view shows from it (change chips, the diff panel with the old text, marks, Look
// again offers, linked-page rows) lived in that view's memory alone. So Forget what Mini saw, Never keep this site or a sign-in
// in one view left another view showing "Changed since" and, in its diff panel, what the forgotten page said; and a History
// check that ran in one view left the others' chips up, since when they ran it themselves the rows were already gone.
//
// The host says when this app's storage changes (`storage.changed`, with the key and workspace; never a value). This file says
// which of those events matter to Look again and which pages went. The runtime (src/lookAgain.ts) reads the index once and drops
// what it shows for pages no longer kept. It only ever drops what is shown: nothing is read from a page, fetched or written.
import { LOOK_KV, NEVER_KV_KEY, snapshotKey } from "./lookAgain";
import { SIGNED_IN_KV_KEY } from "./lookAgainSignedIn";

/** What a storage change means here: the kept pages changed (`kept`), or the sites never kept did (`sites`). */
export type LookStorageChange = "kept" | "sites";

/**
 * Whether a `storage.changed` event is about Look again's own records in this app and workspace. Events name the app and the
 * workspace where they can; one that names neither is taken as this app's, since the host sends them to the app that wrote.
 */
export function lookStorageChange(event: unknown, appId: string | undefined, workspace: string | undefined): LookStorageChange | null {
  if (typeof event !== "object" || event === null) return null;
  const e = event as { appId?: unknown; workspace?: unknown; key?: unknown };
  if (typeof e.appId === "string" && appId !== undefined && e.appId !== appId) return null;
  if (typeof e.workspace === "string" && workspace !== undefined && e.workspace !== workspace) return null;
  if (e.key === LOOK_KV.index) return "kept";
  if (e.key === NEVER_KV_KEY || e.key === SIGNED_IN_KV_KEY) return "sites";
  return null;
}

/**
 * The pages that went: of the keys this view knew as kept (`known`: what the index held when it last looked, and every page it
 * shows something for), those the index no longer holds. Answers a match by address and profile, or null when none went. A page
 * this view never knew as kept (one read but not kept) is never matched, so what it shows about other pages stays.
 */
export function forgottenBetween(known: ReadonlySet<string>, kept: ReadonlySet<string>): ((url: string, profile?: string) => boolean) | null {
  const gone = new Set<string>();
  for (const k of known) if (!kept.has(k)) gone.add(k);
  if (!gone.size) return null;
  return (url, profile) => gone.has(snapshotKey(url, profile));
}
