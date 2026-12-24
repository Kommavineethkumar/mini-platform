// The rules for a personal workspace's name and folder, shared by every place that makes or edits one, and the team
// workspaces' folder list (pure, unit tested).
import type { Context, ContextsTree } from "@mini/types";
import type { PlatformKind } from "@mini/kit";
import { fullPathHint, isFullPath, pathPlatform } from "../../state/typedPath";
import { WORKSPACE_NAME_MAX, workspaceName } from "@mini/types/workspace";

export interface WsForm { name: string; folder: string }

export function validateWorkspace(f: WsForm, existing: string[] = [], editingName?: string, platform: PlatformKind = pathPlatform()): Partial<Record<keyof WsForm, string>> {
  const e: Partial<Record<keyof WsForm, string>> = {};
  const n = f.name.trim();
  if (!n) e.name = "Give the workspace a name.";
  else if (!workspaceName(n)) e.name = `Keep the name to ${WORKSPACE_NAME_MAX} characters or fewer.`;
  else if (existing.some((x) => x.toLowerCase() === n.toLowerCase() && x !== editingName)) e.name = "You already have a workspace with that name.";
  const folder = folderError(f.folder, platform);
  if (folder) e.folder = folder;
  return e;
}

/** What is wrong with a typed folder path, or undefined. Empty is fine: it means no folder. */
export function folderError(folder: string, platform: PlatformKind = pathPlatform()): string | undefined {
  const p = folder.trim();
  return p && (p.includes("\0") || /[\r\n]/.test(p) || !isFullPath(p)) ? `Use a full folder path, ${fullPathHint(platform)}` : undefined;
}

/** A team workspace as Settings lists it: whose it is, and the folder it has on this computer (D104). */
export interface TeamFolderRow { id: string; name: string; org: string; folder?: string; context: Context }

/** Every team workspace the person is in, in the switcher's order. */
export function teamFolderRows(tree: ContextsTree | null | undefined): TeamFolderRow[] {
  return (tree?.accounts ?? []).flatMap((account) => account.orgs.flatMap((org) => org.workspaces.map((w) => ({
    id: w.id, name: w.name, org: org.name, ...(w.folder ? { folder: w.folder } : {}),
    context: { account: account.id, org: org.id, workspace: w.id },
  }))));
}

/**
 * An app's "Choose folder" (Files with no folder, APP-FILES-07) opens Settings › Workspaces with `edit: <workspace id>`
 * and `focus: "folder"`: the page opens that workspace's dialog with the folder field focused. `key` tells one opening
 * from the next, so closing the dialog does not reopen it. Anything else gives null.
 */
export function folderPickFrom(params: Record<string, unknown> | undefined): { workspace: string; folder: boolean; key: string } | null {
  const workspace = params?.edit;
  if (typeof workspace !== "string" || !workspace || workspace.length > 200) return null;
  const folder = params?.focus === "folder";
  return { workspace, folder, key: `${workspace}|${folder ? "folder" : ""}|${typeof params?.n === "number" ? params.n : ""}` };
}
