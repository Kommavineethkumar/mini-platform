// A folder for a workspace that has none (after "Skip for now", say). Apps with nothing to show ask for one by opening
// Settings › Workspaces on it (`settings {section: "workspaces", edit, focus: "folder"}`): the shell puts a small sheet over the
// app instead (frame/FolderSetup.tsx), so the person ends where they were. "Bring something in", the "New file" row and a goal
// that needs a folder make one as part of what was pressed, and say so before the press.
//
// The host makes it (crates/mini-host/src/starter.rs): one for each personal workspace, named after it, inside Mini's own folder,
// with two short notes in it. An app can only ask. The folder is made by a press on something the shell itself draws.
import { signal } from "@preact/signals";
import { isPersonalWorkspaceId } from "@mini/types/workspace";
import { tidyPath } from "@mini/kit";
import { api } from "../api/client";
import { tildePath } from "../pages/settings/pathWords";
import { activeWorkspaceId, contexts, refreshContexts } from "./store";
import { workspaceEdit } from "./workspaceEdit";

const local = (id: string | undefined) => contexts.value?.local.find((w) => w.id === id);

/** Mini can make this workspace's folder: it is the person's own, and has none. */
export function canMakeFolder(id: string | undefined = activeWorkspaceId.value): boolean {
  const ws = id && isPersonalWorkspaceId(id) ? local(id) : undefined;
  return !!ws && !ws.folder;
}

/** A folder's path as a person reads it: "~/.mini/workspaces/garden". */
export const folderWords = (folder: string): string => tildePath(tidyPath(folder));

/** Where this workspace's folder would go. Null when the host does not say (an older one, or none that answers). */
export async function folderPlace(id: string): Promise<string | null> {
  try {
    const { folder } = await api.seedPlace(id);
    return folder ? folderWords(folder) : null;
  } catch { return null; }
}

/** Make it. The workspace has its folder when this returns; it throws with the host's words when it could not be made. */
export async function makeFolder(id: string): Promise<string | undefined> {
  const ws = await api.seedWorkspace(id);
  await refreshContexts().catch(() => { /* the folder is there; `contexts.changed` tells the rest */ });
  return ws.folder;
}

/** The sheet that is up: whose folder, and what to go on with once it is there. */
export const folderSetup = signal<{ id: string; name: string; then?: () => void } | null>(null);

/** Ask the person for this workspace's folder, over whatever they are doing. False when it cannot be asked here (a team's is chosen in Settings). */
export function askForFolder(id: string | undefined, then?: () => void): boolean {
  const ws = id && isPersonalWorkspaceId(id) ? contexts.peek()?.local.find((w) => w.id === id) : undefined;
  if (!ws) return false;
  if (canMakeFolder(ws.id)) folderSetup.value = { id: ws.id, name: ws.name, ...(then ? { then } : {}) };
  // It has one that went missing (moved, or on a drive that is not here). The person says which one it is.
  else workspaceEdit.value = { id: ws.id, kind: "folder", ...(then ? { then } : {}) };
  return true;
}

/** An app opened Settings on a workspace's folder: ask over the app. False: open Settings as usual. */
export function openFolderSetup(params: unknown): boolean {
  const p = params && typeof params === "object" ? (params as Record<string, unknown>) : {};
  return p.section === "workspaces" && p.focus === "folder" && typeof p.edit === "string" && askForFolder(p.edit);
}
