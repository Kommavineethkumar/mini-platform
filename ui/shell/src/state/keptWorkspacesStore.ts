// Flow ACC-08: remove a local workspace keeping or deleting its data, and add a kept one back. Model in state/keptWorkspaces.ts.
// Only host calls that already exist: read the layout, DELETE /local/workspaces/{id}, POST /local/workspaces, PUT the layout.
// The kept copies live in this device's localStorage; nothing here sends anything off the device.
import { signal } from "@preact/signals";
import type { Layout } from "@mini/types";
import { api, HostError } from "../api/client";
import { PREVIEW } from "./packPreview";
import { contexts, readWorkspaceLayout, refreshContexts, switchContext, writeWorkspaceStoredLayout } from "./store";
import { recentWorkspaces } from "./workspaceRecent";
import { addBackName, keptEntry, parseKept, withKept, withoutKept, type KeptWorkspace, type RemoveChoice } from "./keptWorkspaces";

export const KEPT_KEY = "mini.workspaces.kept";

function load(): KeptWorkspace[] {
  try { const v = localStorage.getItem(KEPT_KEY); return v ? parseKept(JSON.parse(v)) : []; } catch { return []; }
}

/** Removed workspaces whose data is kept on this device, newest first. */
export const keptWorkspaces = signal<KeptWorkspace[]>(load());

/** Store the list; false when this device's storage refused it. */
function save(list: KeptWorkspace[]): boolean {
  if (PREVIEW) { keptWorkspaces.value = list; return true; } // a pack preview never writes what the person did
  try {
    if (list.length) localStorage.setItem(KEPT_KEY, JSON.stringify(list));
    else localStorage.removeItem(KEPT_KEY);
  } catch { return false; }
  keptWorkspaces.value = list;
  return true;
}

export interface RemoveResult { choice: RemoveChoice; kept?: KeptWorkspace; wasOpen: boolean }

/**
 * Remove a local workspace. With "keep", its name, folder and layout are written to this device first, and only then does
 * the host remove it (a removal that fails takes the copy back out). With "delete", the host removes it and nothing is kept.
 * If it was the open one, the personal workspace used before it opens. Throws what the host said, with nothing changed.
 */
export async function removeLocalWorkspace(ws: { id: string; name: string; folder?: string }, choice: RemoveChoice, now = Date.now()): Promise<RemoveResult> {
  const tree = contexts.peek();
  const wasOpen = tree?.active?.workspace === ws.id;
  // Read now: the host opens one of the others by itself while this goes on.
  const before = recentWorkspaces.peek().find((id) => id !== ws.id && tree?.local.some((w) => w.id === id));
  let kept: KeptWorkspace | undefined;
  if (choice === "keep") {
    const layout = await readWorkspaceLayout(ws.id);
    kept = keptEntry(ws, layout, now);
    if (!save(withKept(keptWorkspaces.peek(), kept))) throw new Error("Mini could not keep a copy on this computer, so nothing was removed. Free some space and try again, or choose to delete its data.");
  }
  try {
    await api.deleteLocalWorkspace(ws.id);
  } catch (e) {
    if (kept) save(withoutKept(keptWorkspaces.peek(), kept.key));
    throw e;
  }
  await refreshContexts().catch(() => {});
  if (wasOpen) {
    const left = (contexts.peek() ?? tree)?.local.filter((w) => w.id !== ws.id) ?? [];
    const next = left.find((w) => w.id === before) ?? left[0];
    if (next && contexts.peek()?.active?.workspace !== next.id) await switchContext({ workspace: next.id }).catch(() => {});
  }
  return { choice, ...(kept ? { kept } : {}), wasOpen };
}

export interface AddBackResult { id: string; name: string; folderGone?: string }

/** The host said the folder is not usable (it was moved or deleted since). */
const folderRefused = (e: unknown) => e instanceof HostError && e.code === "invalid_input" && /folder/i.test(e.message);

/**
 * Add a kept workspace back: a new local workspace with its name (or "Name 2" when that is taken), its folder (none when the
 * folder is gone) and its layout. The kept copy is dropped once it is back. `open` switches to it.
 */
export async function addBackWorkspace(key: string, o: { open?: boolean } = {}): Promise<AddBackResult> {
  const e = keptWorkspaces.peek().find((x) => x.key === key);
  if (!e) throw new Error("That workspace is not kept on this computer any more.");
  // The names as the host has them now (the page's copy may be a step behind a removal).
  const local = await api.contexts().then((t) => t.local, () => contexts.peek()?.local ?? []);
  const name = addBackName(e.name, local.map((w) => w.name));
  let folderGone: string | undefined;
  let w: { id: string; name: string };
  try {
    w = await api.createLocalWorkspace(name, e.folder);
  } catch (err) {
    if (!e.folder || !folderRefused(err)) throw err;
    folderGone = e.folder;
    w = await api.createLocalWorkspace(name);
  }
  if (e.layout) await writeWorkspaceStoredLayout(w.id, e.layout as Layout).catch(() => {});
  save(withoutKept(keptWorkspaces.peek(), key));
  await refreshContexts().catch(() => {});
  if (o.open) await switchContext({ workspace: w.id }).catch(() => {});
  return { id: w.id, name: w.name ?? name, ...(folderGone ? { folderGone } : {}) };
}

/** Drop a kept copy (it can no longer be added back). Returns it, so an Undo can put it back with `restoreKept`. */
export function forgetKept(key: string): KeptWorkspace | undefined {
  const e = keptWorkspaces.peek().find((x) => x.key === key);
  if (e) save(withoutKept(keptWorkspaces.peek(), key));
  return e;
}

/** Put back a kept copy that `forgetKept` dropped, in its place by date. */
export function restoreKept(e: KeptWorkspace): void {
  const list = withKept(keptWorkspaces.peek(), e).sort((a, b) => b.removedAt - a.removedAt);
  save(list);
}

/** Forget every kept copy (the data receipt's Forget). */
export function forgetAllKept(): void { save([]); }

/** Tests: read the list again from storage. */
export function reloadKeptForTests(): void { keptWorkspaces.value = load(); }
