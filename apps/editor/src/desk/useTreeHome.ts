// The file list of the project shown (./treeHome), the Editor's half: which list is on screen, what is open in it, and its folders read
// when it comes. With the switch off there is one list, the workspace's.
import { type DeskProject, projectDeskNow } from "@mini/kit";
import { useEffect, useMemo, useReducer, useRef } from "preact/hooks";
import type { DirState } from "../Tree";
import type { Desks } from "./useDesks";
import { FileLists, homeFiles, homeWords, type TreeHome, treeHome } from "./treeHome";

interface HomeParts {
  desks: Pick<Desks<never>, "word" | "here" | "idNow">;
  workspace: { current: string };
  front: { current: string | null };
  dirs: Record<string, DirState>;
  /** Read a folder again; what is known of it stays on screen meanwhile. */
  read(folder: string): void;
}

export function useTreeHome(parts: HomeParts) {
  const now = useRef(parts); now.current = parts;
  const [, again] = useReducer((n: number) => n + 1, 0);
  /** Counts the workspaces. */
  const visit = useRef(0);
  const api = useMemo(() => {
    const lists = new FileLists(), wide = new Set<string>();
    const homeOf = (here: DeskProject | null) => treeHome(here, !!here && wide.has(here.id));
    /** The list as of this instant: a file can open between the shell's word and the drawing of it. */
    const homeNow = (): TreeHome => {
      const { desks, workspace } = now.current, say = projectDeskNow(), here = say?.workspace === workspace.current ? say.here : null;
      return homeOf(here && here.id === desks.idNow() ? here : null);
    };
    const listNow = () => lists.of(homeNow().key);
    return {
      homeOf, listOf: (home: TreeHome) => lists.of(home.key),
      toggle: (path: string) => { const l = listNow(), next = new Set(l.expanded); if (!next.delete(path)) next.add(path); l.expanded = next; again(undefined); },
      /** Close every open folder. The next new file goes to the top again: the folder that was picked is out of sight. */
      fold: () => { const l = listNow(); l.expanded = new Set(); l.dir = ""; again(undefined); },
      pick: (dir: string) => { listNow().dir = dir; again(undefined); },
      /** Open the folders a file is in, if the list on screen has it. Answers them. */
      reveal: (path: string): string[] => { const to = lists.reveal(homeNow(), path); if (to.length) again(undefined); return to; },
      /** The folders whose files are on screen, besides the workspace's own. */
      open: (): string[] => { const home = homeNow(); return [...new Set([...(home.folder ? [home.folder] : []), ...lists.of(home.key).expanded])]; },
      /** Show the project's files, or all of them. Kept for this project while the Editor is open. */
      other: () => {
        const from = homeNow();
        if (!from.project) return;
        if (from.root) wide.add(from.project.id); else wide.delete(from.project.id);
        lists.cross(from, homeNow(), now.current.front.current);
        again(undefined);
      },
      moved: (from: string, to: string) => { lists.moved(from, to); again(undefined); },
      deleted: (at: string) => { lists.gone(at); again(undefined); },
      clear: () => { lists.clear(); visit.current++; again(undefined); },
    };
  }, []);

  const { desks, dirs, read } = parts, home = api.homeOf(desks.here), list = api.listOf(home), { key, root, folder } = home;
  // A list that comes back shows what is known of it at once, and looks whether that is still so. The first one is read by the Editor.
  const seen = useRef(""), turn = visit.current, last = useRef(turn);
  useEffect(() => {
    const back = seen.current !== key;
    if (!back && last.current === turn) return;
    seen.current = key; last.current = turn;
    if (folder) read(folder);
    if (back) { read(""); for (const f of list.expanded) read(f); }
  }, [key, turn]);

  const top = dirs[root], there = !!root && !!top?.entries;
  const followed = useMemo(() => (there ? new Set([root, ...list.expanded]) : list.expanded), [there, root, list.expanded]);
  return {
    ...api, home, words: homeWords(home), expanded: list.expanded, dir: list.dir,
    /** Kept for the list on screen (../Tree); undefined with the switch off, when it is as it was before there were several. */
    place: desks.word ? list.place : undefined,
    /** Why the project's folder can't be shown, or null: it was moved or deleted, or can't be read. */
    gone: root && top?.error && !top.entries ? top.error : null,
    /** The folders to follow on disk. One that can't be read is not among them; it is looked for with the workspace's own. */
    followed,
    /** Where a new file goes when nothing is picked in the list. */
    into: list.dir || root,
    files: () => homeFiles(home, dirs),
  };
}
export type TreeLists = ReturnType<typeof useTreeHome>;
