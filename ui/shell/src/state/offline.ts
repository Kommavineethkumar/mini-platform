// Pre-mended, STA-04: follows whether this computer has a network (the window's online and offline events, and
// navigator.onLine when it starts) and, while it has none, the organisation the window is in with the host's last sync of
// its policy. Words: offlineModel.ts. Drawn by the top band's chip (frame/OfflineChip.tsx), only with labs.premended on.
//
// Read only: the host is on this computer, so asking it for the policy's `fetchedAt` works offline and sends nothing out.
// Nothing is changed, retried or switched here; the one thing done on return is a quiet notice.
import { signal } from "@preact/signals";
import type { ContextsTree, OrgPolicyInfo } from "@mini/types";
import { api } from "../api/client";
import { labPremended } from "./labSignals";
import { contexts, toast } from "./store";
import { backOnlineText, type OfflineOrg } from "./offlineModel";

/** Set while this computer has no network: when the window saw it go. */
export const offlineSince = signal<number | null>(null);
/** The organisation the window is in, with its last sync, read when the network went (null outside an organisation). */
export const offlineOrg = signal<OfflineOrg | null>(null);

/** The name of the organisation the window is in, from the contexts tree; undefined in a local workspace. */
export function activeOrgName(tree: ContextsTree | null | undefined): string | undefined {
  const org = tree?.active?.org;
  if (!org || !tree) return undefined;
  for (const a of tree.accounts ?? []) {
    if (tree.active.account && a.id !== tree.active.account) continue;
    const o = a.orgs?.find((x) => x.id === org);
    if (o?.name?.trim()) return o.name.trim();
  }
  return undefined;
}

export interface OfflineDeps {
  now?: () => number;
  policy?: () => Promise<Pick<OrgPolicyInfo, "org" | "fetchedAt">>;
  notify?: (text: string) => void;
}

let seq = 0;

/** The network went. Records when, and (with the lab on) reads the active organisation's last sync from the host. */
export function wentOffline(deps: OfflineDeps = {}): void {
  if (offlineSince.peek() != null) return;
  const now = deps.now ?? Date.now;
  offlineSince.value = now();
  offlineOrg.value = null;
  if (!labPremended.peek()) return;
  const name = activeOrgName(contexts.peek());
  if (!name) return;
  const mine = ++seq;
  const read = deps.policy ?? (() => api.policy());
  void read().then((p) => {
    if (mine !== seq || offlineSince.peek() == null) return;
    offlineOrg.value = p.org ? { name, syncedAt: typeof p.fetchedAt === "number" ? p.fetchedAt : null } : null;
  }).catch(() => { /* no sync line: the card says only what is known */ });
}

/** The network is back. Clears the state and, with the lab on and after more than a blink, says so once. */
export function cameOnline(deps: OfflineDeps = {}): void {
  const since = offlineSince.peek();
  if (since == null) return;
  seq++;
  offlineSince.value = null;
  offlineOrg.value = null;
  if (!labPremended.peek()) return;
  const text = backOnlineText(since, (deps.now ?? Date.now)());
  if (text) (deps.notify ?? ((t: string) => { toast(t, { icon: "check" }); }))(text);
}

let unwire: (() => void) | null = null;

/** Start following the network, once per window. Returns a function that stops (for tests). */
export function wireOffline(win: Window = window, deps: OfflineDeps = {}): () => void {
  if (unwire) return unwire;
  const off = () => wentOffline(deps);
  const on = () => cameOnline(deps);
  win.addEventListener("offline", off);
  win.addEventListener("online", on);
  if (typeof win.navigator !== "undefined" && win.navigator.onLine === false) off();
  unwire = () => {
    win.removeEventListener("offline", off);
    win.removeEventListener("online", on);
    unwire = null;
    // Not listening any more, so whatever was recorded would go stale (and show a false chip when the lab comes back on).
    seq++;
    offlineSince.value = null;
    offlineOrg.value = null;
  };
  return unwire;
}

/** Tests: forget everything. */
export function resetOffline(): void {
  unwire?.();
  seq++;
  offlineSince.value = null;
  offlineOrg.value = null;
}
