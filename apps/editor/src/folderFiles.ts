// The files a folder can start someone with, for the welcome screen while nothing was opened here yet. Pure.
import type { FsEntry } from "@mini/sdk";
import { extname } from "./paths";
import { fileIcon } from "./fileIcon";

export const FOLDER_FILES = 5;
/** Files the editor would show only a note for. */
const NOT_TEXT = new Set(["pdf", "zip", "gz", "tar", "dmg", "exe", "mp3", "mp4", "mov", "wav", "docx", "xlsx", "pptx"]);
/** What says what the folder is about leads: a welcome or a readme, then writing, then the rest, by name. */
const rank = (name: string): number => (/^(welcome|readme|start)/i.test(name) ? 0 : fileIcon(name) === "doc" ? 1 : 2);

export function folderFiles(entries: readonly Pick<FsEntry, "name" | "kind">[] | undefined): string[] {
  return (entries ?? [])
    .filter((e) => e.kind === "file" && !e.name.startsWith(".") && !NOT_TEXT.has(extname(e.name)) && fileIcon(e.name) !== "image")
    .map((e) => e.name)
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }))
    .slice(0, FOLDER_FILES);
}
