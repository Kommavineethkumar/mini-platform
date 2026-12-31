// The menu of a tab, or of a file or folder in the list, on a right-click or the keyboard's menu key (Shift+F10): where else to
// go with it. Keep beside is in it while its switch is on (Labs, `labsTwoFiles`).
import { useCallback, useState } from "preact/hooks";
import { formatShortcut, isApplePlatform, MenuItem, MenuSep, Popover } from "@mini/kit";
import type { Neighbours } from "../handOff";
import { CopyPathRow, GoRows } from "../PathRows";
import { nearWords } from "../neartests/useNearTests";
import type { TwoFiles } from "./useTwoFiles";

export interface MenuAt { path: string; x: number; y: number; tab: boolean; folder: boolean }

const rowOf = (e: Event) => (e.target as Element | null)?.closest<HTMLElement>(".tab[data-flip-key], .trow[data-path]");

/** `onOpen`: the menu is about to show (which apps are there to go to is asked then). */
export function useFileMenu(onOpen?: () => void) {
  const [at, setAt] = useState<MenuAt | null>(null);
  const show = useCallback((row: HTMLElement, point?: { x: number; y: number }) => {
    const path = row.dataset.flipKey ?? row.dataset.path;
    if (!path) return false;
    const box = row.getBoundingClientRect();
    setAt({ path, tab: row.classList.contains("tab"), folder: row.hasAttribute("aria-expanded"), x: point?.x ?? box.left + 8, y: point?.y ?? box.bottom + 2 });
    onOpen?.();
    return true;
  }, [onOpen]);
  /** For `onContextMenu` of what holds the tabs or the file rows. */
  const onMenu = useCallback((e: MouseEvent) => {
    const row = rowOf(e);
    if (row && show(row, e.clientX > 0 && e.button === 2 ? { x: e.clientX, y: e.clientY } : undefined)) e.preventDefault();
  }, [show]);
  /** The menu key and Shift+F10, for a computer that makes no `contextmenu` of them (a Mac). */
  const onMenuKey = useCallback((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !(e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) return;
    const row = rowOf(e);
    if (row && show(row)) e.preventDefault();
  }, [show]);
  return { at, onMenu, onMenuKey, close: () => setAt(null) };
}

export function FileMenu({ at, two, to, draft, onDraw, onOpen, onRename, onMove, onNew, onFind, onTrash, onCloseTab, onCloseOthers, onNear, onClose }: { /** To its tests, or from tests to the code. */ onNear?: (path: string) => void; at: MenuAt; two: TwoFiles; to: Neighbours; /** Not a file yet: nowhere to go with it. */ draft?: boolean; /** Draw it on a canvas (Labs, ../codemap). */ onDraw?: (what: { kind: "file" | "folder"; path: string }) => void; onOpen: (path: string) => void; onRename: (path: string, folder: boolean) => void; /** Absent where Files, which does the moving, is not there. */ onMove?: (path: string, folder: boolean) => void; /** Start a new file in this folder. */ onNew?: (folder: string) => void; /** Find text in the files of this folder. */ onFind?: (folder: string) => void; /** Absent where Files, which keeps Trash, is not there. */ onTrash?: (path: string) => void; onCloseTab: (path: string) => void; /** Absent while it is the only one open. */ onCloseOthers?: (path: string) => void; onClose: () => void }) {
  const run = (fn: () => void) => () => { onClose(); fn(); };
  const { path, tab, folder } = at, near = !draft && !folder && onNear ? nearWords(path) : null;
  return (
    <Popover x={at.x} y={at.y} width={220} label={tab ? "Tab" : folder ? "Folder" : "File"} onClose={onClose}>
      {!tab && !folder && <MenuItem icon="file" onClick={run(() => onOpen(path))}>Open</MenuItem>}
      {folder && onNew && <MenuItem icon="plus" onClick={run(() => onNew(path))}>New file here</MenuItem>}
      {folder && onFind && <MenuItem icon="filter" onClick={run(() => onFind(path))}>Find in this folder</MenuItem>}
      {two.on && !folder && (two.path === path ? <MenuItem icon="beside" check onClick={run(two.close)}>Keep beside</MenuItem>
        : <MenuItem icon="beside" shortcut={tab ? undefined : formatShortcut("Mod+Click")} onClick={run(() => two.keep(path))}>Keep beside</MenuItem>)}
      {near && <MenuItem icon="code" onClick={run(() => onNear?.(path))}>{near}</MenuItem>}
      {!draft && <MenuItem icon="edit" shortcut="F2" onClick={run(() => onRename(path, folder))}>Rename</MenuItem>}
      {!draft && onMove && <MenuItem icon="folder" onClick={run(() => onMove(path, folder))}>Move to folder</MenuItem>}
      {!draft && onDraw && <MenuItem icon="lay1" onClick={run(() => onDraw({ kind: folder ? "folder" : "file", path }))}>Draw this on a canvas</MenuItem>}
      {!draft && <><GoRows path={path} folder={folder} to={to} run={run} /><CopyPathRow path={path} folder={folder} run={run} /></>}
      {tab && <>{(!draft || two.on) && <MenuSep />}<MenuItem icon="x" onClick={run(() => onCloseTab(path))}>Close</MenuItem>
        {onCloseOthers && <MenuItem icon="layers" onClick={run(() => onCloseOthers(path))}>Close others</MenuItem>}</>}
      {!tab && onTrash && <><MenuSep /><MenuItem icon="trash" shortcut={isApplePlatform() ? formatShortcut("Mod+Backspace") : "Delete"} onClick={run(() => onTrash(path))}>Move to Trash</MenuItem></>}
    </Popover>
  );
}
