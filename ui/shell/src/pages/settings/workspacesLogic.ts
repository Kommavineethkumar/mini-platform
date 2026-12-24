// Local workspace form validation (pure, unit tested).
import type { PlatformKind } from "@mini/kit";
import { fullPathHint, isFullPath, pathPlatform } from "../../state/typedPath";

export interface WsForm { name: string; folder: string }

export function validateWorkspace(f: WsForm, existing: string[] = [], editingName?: string, platform: PlatformKind = pathPlatform()): Partial<Record<keyof WsForm, string>> {
  const e: Partial<Record<keyof WsForm, string>> = {};
  const n = f.name.trim();
  if (!n) e.name = "Give the workspace a name.";
  else if (n.length > 60) e.name = "Keep the name under 60 characters.";
  else if (existing.some((x) => x.toLowerCase() === n.toLowerCase() && x !== editingName)) e.name = "You already have a workspace with that name.";
  const p = f.folder.trim();
  if (p && (p.includes("\0") || /[\r\n]/.test(p) || !isFullPath(p))) e.folder = `Use a full folder path, ${fullPathHint(platform)}`;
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
