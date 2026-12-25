// What the file list on the left starts from (Labs: `labs.projectdesk`; docs/design/projects.md, "In the Editor"): the folder of the
// project shown, or the whole workspace. Each has a list of its own, kept as the person left it. Pure; ./useTreeHome is the hook.
import { type DeskProject, deskFolderIn, deskName } from "@mini/kit";
import { folderFiles } from "../folderFiles";
import { movedPath } from "../kinMoves";
import { dirname, join } from "../paths";
import { moveSet } from "../rename";
import type { DirState } from "../Tree";
import { inScope, isUnder } from "./finding";

export interface TreeHome {
  /** Which list this is. The workspace's own is "": outside projects, in a project with no folder here, and with the switch off. */
  key: string;
  /** The folder whose files are the top level, or "" for the workspace's. */
  root: string;
  /** The project's folder while its project shows, whichever of the two lists does. "": it has none in this workspace. */
  folder: string;
  /** The project that has a list of its own here, or null. */
  project: DeskProject | null;
}

const EVERYTHING: TreeHome = { key: "", root: "", folder: "", project: null };

/** `everywhere`: the person chose to see every file while in this project. That list is the project's too, not the one outside it. */
export function treeHome(here: DeskProject | null, everywhere: boolean): TreeHome {
  const folder = here && deskFolderIn(here);
  if (!here || !folder) return EVERYTHING;
  return { key: JSON.stringify([here.id, folder, everywhere]), root: everywhere ? "" : folder, folder, project: here };
}

/** The words of the list: what it is of, and the way to the other one. The control says it short, `title` in full. */
export function homeWords({ project, root }: TreeHome): { head: string; list: string; go: string; title: string } {
  if (!project || !root) return { head: "Files", list: "Files", go: `Only ${project?.name || "this project"}`, title: `Show only the files ${project ? inScope(project) : "in this project"}` };
  return { head: deskName(project), list: `Files ${inScope(project)}`, go: "Show all", title: "Show all files" };
}

/** Where a new file goes, for the dialog. `gone`: the folder is not on disk, so making the file makes it. */
export const newFileIn = (dir: string, gone: boolean): string => (dir ? `in ${dir}/${gone ? ", a folder that will be made" : ""}` : "in the workspace folder");

/** The files the welcome screen can start someone with: the project's own, else those at the top of the workspace folder. */
export const homeFiles = ({ folder }: TreeHome, dirs: Record<string, DirState>): string[] => folderFiles(dirs[folder]?.entries).map((name) => join(folder, name));

/** The folders to open for `path` to be drawn in a list that starts at `root`, the outermost first. None when it is not in it. */
export function foldersTo(path: string, root: string): string[] {
  if (root && !isUnder(root, path)) return [];
  const out: string[] = [];
  for (let at = dirname(path); at && at !== root; at = dirname(at)) out.unshift(at);
  return out;
}

/** Where a list was on screen: the row the keyboard was on, how far it was scrolled, and a row to bring into sight instead. */
export interface ListPlace { at: string | null; top: number; seek: string | null }
export interface FileList {
  expanded: Set<string>;
  /** The folder picked last: a new file goes there. */
  dir: string;
  place: ListPlace;
  /** The file in front when the person went to the other list of the project; undefined while they have not. */
  front?: string | null;
}

/** The lists the person has been to since the Editor opened, by `TreeHome.key`. */
export class FileLists {
  private lists = new Map<string, FileList>();

  has(key: string): boolean { return this.lists.has(key); }
  of(key: string): FileList {
    let list = this.lists.get(key);
    if (!list) { list = { expanded: new Set(), dir: "", place: { at: null, top: 0, seek: null } }; this.lists.set(key, list); }
    return list;
  }

  /** Open the folders `path` is in, in the list that shows. Answers them, or none: a list never changes to another one by itself. */
  reveal({ key, root }: TreeHome, path: string): string[] {
    const list = this.of(key), to = foldersTo(path, root);
    if (to.some((f) => !list.expanded.has(f))) list.expanded = new Set([...list.expanded, ...to]);
    return to;
  }

  /**
   * The person goes from one list of a project to the other. The first time, all files open around what was on screen. The file in
   * front is brought into sight if it is not the one that was in front there before: a press on "Show all" is what finds a file
   * that lies outside the project.
   */
  cross(from: TreeHome, to: TreeHome, front: string | null): void {
    const was = this.of(from.key), fresh = !this.has(to.key), next = this.of(to.key);
    was.front = front;
    if (fresh && !to.root) next.expanded = new Set([...foldersTo(join(to.folder, "x"), ""), ...was.expanded]);
    if (!fresh && next.front === front) return;
    const file = front && (!to.root || isUnder(to.root, front)) ? front : null;
    if (file) this.reveal(to, file);
    next.place.seek = file ?? (fresh && !to.root ? to.folder : null);
  }

  /** A file or a folder has another path now. */
  moved(from: string, to: string): void {
    const at = (path: string) => movedPath(path, from, to) ?? path;
    for (const l of this.lists.values()) {
      l.expanded = moveSet(l.expanded, from, to);
      l.dir = at(l.dir);
      l.place = { ...l.place, at: l.place.at && at(l.place.at), seek: l.place.seek && at(l.place.seek) };
      if (l.front) l.front = at(l.front);
    }
  }

  /** A file or a folder was deleted. The folder picked in it gives way to the one it was in. */
  gone(at: string): void {
    const inside = (path: string) => path === at || isUnder(at, path);
    for (const l of this.lists.values()) {
      if ([...l.expanded].some(inside)) l.expanded = new Set([...l.expanded].filter((f) => !inside(f)));
      if (inside(l.dir)) l.dir = dirname(at);
      if (l.front && inside(l.front)) l.front = null;
    }
  }

  /** Another workspace: nothing is open in its list. The folder picked outside projects stays, as it did before there were lists. */
  clear(): void {
    const { dir } = this.of("");
    this.lists.clear();
    this.of("").dir = dir;
  }
}
