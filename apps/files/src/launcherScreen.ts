// "Search files" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5 "Launcher screens"): workspace files by
// name, or the recent ones, each with what can be done with it. Names only, never what a file holds. Data only: Mini draws it. Pure.
import type { LauncherAnswer, LauncherItem, LauncherSection } from "@mini/types";
import { formatBytes, isImage, isPdf } from "./core";
import { parentPath } from "./policy";

/** Files on the screen. With the path limit below, a screen of them stays under Mini's limit whatever they are called. */
export const LAUNCHER_FILES = 40;
const PATH_MAX = 500;

export interface FoundFile { path: string; size: number }

/** One line without control characters, at most `max` long: what a row may hold. */
const oneLine = (s: string, max: number): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max);

function fileItem({ path, size }: FoundFile, n: number): LauncherItem {
  const name = path.split("/").at(-1) ?? path, folder = parentPath(path);
  return {
    id: `f${n}`, title: oneLine(name, 200) || "Unnamed file", subtitle: oneLine(folder, 300) || "Workspace folder", icon: isPdf(path) ? "reader" : isImage(path) ? "image" : "file",
    detail: { facts: [{ label: "Folder", value: oneLine(folder, 300) || "Workspace folder" }, { label: "Size", value: formatBytes(size) }] },
    actions: [
      { do: "open", title: "Open file", icon: "file", view: "main", params: { path } },
      { do: "copy", title: "Copy path", icon: "copy", key: "Mod+Shift+C", text: path },
      { do: "insert", title: "Type the path where I was", icon: "edit", text: path },
      { do: "form", title: "Rename file", icon: "edit", key: "Mod+Shift+R", action: "files.rename.v1", input: { path, name }, after: "refresh" },
      { do: "run", title: "Save a checkpoint", icon: "history", action: "files.checkpoint.create.v1", input: { path }, after: "stay" },
      { do: "run", title: "Move to Trash", icon: "trash", tone: "danger", action: "files.trash.v1", input: { path }, after: "refresh" },
    ],
  };
}

/** `shared`: the team's shared files that match, under the person's own (shelf/teamHere.ts). */
export function filesScreen(files: readonly FoundFile[], query: string, shared?: LauncherSection): LauncherAnswer {
  const items = files.filter((f) => f.path.length <= PATH_MAX).slice(0, LAUNCHER_FILES).map(fileItem);
  return {
    screen: "list", placeholder: "Search files by name", search: "app", sections: [...(items.length || !shared ? [{ title: query ? "Files" : "Recent files", items }] : []), ...(shared ? [shared] : [])],
    empty: query ? { title: "No files match", text: "Files looks at names in this workspace's folder." } : { title: "No recent files", text: "Type a name to find one." },
  };
}
