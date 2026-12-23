// The rules for a personal workspace's name and folder, shared by every place that makes or edits one (pure, unit tested).
import { WORKSPACE_NAME_MAX, workspaceName } from "@mini/types/workspace";

export interface WsForm { name: string; folder: string }

export function validateWorkspace(f: WsForm, existing: string[] = [], editingName?: string): Partial<Record<keyof WsForm, string>> {
  const e: Partial<Record<keyof WsForm, string>> = {};
  const n = f.name.trim();
  if (!n) e.name = "Give the workspace a name.";
  else if (!workspaceName(n)) e.name = `Keep the name to ${WORKSPACE_NAME_MAX} characters or fewer.`;
  else if (existing.some((x) => x.toLowerCase() === n.toLowerCase() && x !== editingName)) e.name = "You already have a workspace with that name.";
  const p = f.folder.trim();
  if (p && (p.includes("\0") || /[\r\n]/.test(p) || !/^(\/|~\/|[A-Za-z]:[\\/])/.test(p))) e.folder = "Use a full folder path, starting with / or ~/ .";
  return e;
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
