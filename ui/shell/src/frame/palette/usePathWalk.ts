// Walking folders in the launcher (pathWalk.ts), with its state: which listings Files has given while the launcher is open, and
// the keys that go into a folder and out of it. Only `files.list.v1` is asked, and only while the catalog says it reads.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ActionInfo, Context } from "@mini/types";
import { api } from "../../api/client";
import { FILES_APP } from "../../state/crossSearch";
import type { CrossHit } from "../../state/crossSearch";
import type { PaletteItem } from "../../state/rank";
import { workspaceFolder } from "../projectFrames";
import type { PaletteGroup } from "./bar";
import { insideFolder } from "./fullPath";
import { PEEK_REST_MS } from "./peekRead";
import { LIST_ACTION, folderNamed, pathWords, placeWalk, readEntries, readPath, upWords, walked, type Entry, type Folder } from "./pathWalk";

/** How long Files has to answer. Words that may be no path get less: their search is on screen, and rows must not change late under Return. */
export const SURE_MS = 6000, MAYBE_MS = 700;

/** What Files said of each folder; null where it gave no list. */
type Lists = Map<string, Entry[] | null>;
/** The folder the typed names lead to: `undefined` while a listing on the way is not here yet (`ask` names it), null when there is none. */
function reach(folders: readonly string[], lists: Lists): { folder: Folder | null } | { ask: string } {
  let path = "";
  for (const name of folders) {
    const at = lists.get(path);
    if (at === undefined) return { ask: path };
    if (at === null) return { folder: null };
    const next = folderNamed(at, name);
    if (!next) return { folder: null };
    path = next.path;
  }
  const entries = lists.get(path);
  return entries === undefined ? { ask: path } : { folder: entries && { path, entries } };
}

export interface PathWalkOptions {
  on: boolean; q: string; actions: readonly ActionInfo[]; workspace: string; context?: Context;
  /** Changes when the launcher is shown again: folders are read afresh. */
  opening: number;
  setQ: (q: string) => void;
}

export function usePathWalk(o: PathWalkOptions) {
  const can = (id: string) => o.actions.some((a) => a.id === id);
  const reads = o.actions.some((a) => a.id === LIST_ACTION && a.appId === FILES_APP && a.sideEffect === "none");
  // A full path pasted from elsewhere is walked to as the path it is in here (fullPath.ts).
  const pasted = o.on && reads ? insideFolder(o.q, workspaceFolder()) : null;
  const typed = useMemo(() => (o.on && reads ? readPath(pasted ?? o.q) : null), [o.on, reads, o.q, pasted]);
  const here = `${o.workspace} ${o.opening} ${o.on}`;
  const lists = useRef<{ of: string; got: Lists; asked: Map<string, Promise<void>> }>({ of: here, got: new Map(), asked: new Map() });
  // Another workspace, another opening, or Mini locked: what was read is forgotten.
  if (lists.current.of !== here) lists.current = { of: here, got: new Map(), asked: new Map() };
  const [, came] = useState(0);
  // The words Files did not answer for in time: they are searched for, until the next key.
  const [late, setLate] = useState<string | null>(null);
  const words = `${here}\n${o.q}`;
  const slow = late === words;
  const at = typed ? reach(typed.folders, lists.current.got) : null;
  const ask = at && "ask" in at ? at.ask : null;
  const wasShown = useRef(false);
  /** The folder just left by going up. */
  const left = useRef<string | null>(null);
  const sure = !!typed?.lead || wasShown.current;

  /** Asks for a folder once, however often it is wanted. */
  const fetchList = (path: string): Promise<void> => {
    const mine = lists.current, on = mine.asked.get(path)
      ?? api.invoke({ action: LIST_ACTION, input: path ? { path } : {}, ...(o.context ? { context: o.context } : {}) })
        .then((r) => { mine.got.set(path, r.status === "ok" ? readEntries(r.output) : null); }, () => { mine.got.set(path, null); });
    mine.asked.set(path, on);
    return on;
  };
  useEffect(() => {
    if (ask === null) return;
    let live = true;
    const mine = lists.current;
    // Words that begin as a path take the answer whenever it comes; others are a search by then, and stay one.
    const t = setTimeout(() => { live = sure; setLate(words); }, sure ? SURE_MS : MAYBE_MS);
    void fetchList(ask).then(() => { clearTimeout(t); if (!live || lists.current !== mine) return; setLate(null); came((n) => n + 1); });
    return () => { live = false; clearTimeout(t); };
  }, [ask, words]);

  const folder = !slow && at && "folder" in at ? at.folder : null;
  const list = useMemo(() => (typed && folder ? walked(typed, folder, o.workspace, Date.now(), can, pasted !== null) : null), [typed, folder?.path, folder?.entries, o.workspace, o.actions]);
  const shown = list?.how === "folder";
  /** A folder is on its way, and the search says nothing about it: the list waits for it, so Return cannot run a stray match. */
  const waiting = !shown && ask !== null && sure && !slow;
  useEffect(() => { if (shown || !typed || ask === null) wasShown.current = shown; }, [shown, typed, ask]);

  const own = (it: PaletteItem | undefined): CrossHit | null => (shown && it && (it.kind === "folder" || it.kind === "file") && list.items.some((x) => x.id === it.id) ? (it.data as CrossHit) : null);
  return {
    shown, waiting,
    /** The list says itself what the folder has or has not got. */
    says: waiting || !!list,
    place: useMemo(() => (groups: PaletteGroup[]): PaletteGroup[] => (waiting ? [] : placeWalk(groups, list, typed)), [waiting, list, typed]),
    /** The row new words begin on: the folder that was just left, else the first. */
    start: (rows: readonly PaletteItem[]): number => { const i = rows.findIndex((x) => x.id === left.current); left.current = null; return Math.max(0, i); },
    /** The selection rests on a folder: it is read ahead, so going in shows it at once. */
    near: (it: PaletteItem | undefined): (() => void) | undefined => {
      const h = own(it);
      if (h?.kind !== "folder" || !h.ref) return undefined;
      const path = h.ref, t = setTimeout(() => void fetchList(path), PEEK_REST_MS);
      return () => clearTimeout(t);
    },
    /** Tab goes into the selected folder. */
    into: (it: PaletteItem | undefined): boolean => own(it)?.kind === "folder",
    /** Tab or Right goes into a folder, Tab finishes a file's name, Backspace after a slash goes a folder up. True when it was one of them. */
    key: (e: KeyboardEvent, field: HTMLInputElement | null, cur: PaletteItem | undefined): boolean => {
      if (!shown || !typed || !folder || !field || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing) return false;
      const end = field.selectionStart === field.selectionEnd && field.selectionEnd === field.value.length;
      const hit = own(cur);
      let next: string | null = null;
      if (e.key === "Tab" && hit) next = pathWords(typed, hit.ref ?? "") + (hit.kind === "folder" ? "/" : "");
      else if (e.key === "ArrowRight" && end && hit?.kind === "folder") next = `${pathWords(typed, hit.ref ?? "")}/`;
      else if (e.key === "Backspace" && end && !typed.part && folder.path) {
        next = upWords(typed, folder.path);
        left.current = `folder:${FILES_APP}:${folder.path}`;
      }
      if (next === null || next === o.q) return false;
      e.preventDefault();
      o.setQ(next);
      return true;
    },
  };
}
