// Keep a second file in view (Labs, `labsTwoFiles`): the menu of a tab or of a file in the list, on a right-click or the
// keyboard's menu key (Shift+F10). With the switch off the press is left alone.
import { useCallback, useState } from "preact/hooks";
import { formatShortcut, MenuItem, MenuSep, Popover } from "@mini/kit";
import type { TwoFiles } from "./useTwoFiles";

export interface MenuAt { path: string; x: number; y: number; tab: boolean }

export function useFileMenu(two: TwoFiles) {
  const [at, setAt] = useState<MenuAt | null>(null);
  const on = two.on;
  /** For `onContextMenu` of what holds the tabs or the file rows. */
  const onMenu = useCallback((e: MouseEvent) => {
    const row = (e.target as Element | null)?.closest<HTMLElement>(".tab[data-flip-key], .trow[data-path]:not([aria-expanded])");
    const path = row?.dataset.flipKey ?? row?.dataset.path;
    if (!on || !row || !path) return;
    e.preventDefault();
    const box = row.getBoundingClientRect(), pointed = e.clientX > 0 && e.button === 2;
    setAt({ path, tab: row.classList.contains("tab"), x: pointed ? e.clientX : box.left + 8, y: pointed ? e.clientY : box.bottom + 2 });
  }, [on]);
  return { at: on ? at : null, onMenu: on ? onMenu : undefined, close: () => setAt(null) };
}

export function FileMenu({ at, two, onOpen, onRename, onCloseTab, onClose }: { at: MenuAt; two: TwoFiles; onOpen: (path: string) => void; onRename: (path: string) => void; onCloseTab: (path: string) => void; onClose: () => void }) {
  const run = (fn: () => void) => () => { onClose(); fn(); };
  return (
    <Popover x={at.x} y={at.y} width={220} label={at.tab ? "Tab" : "File"} onClose={onClose}>
      {!at.tab && <MenuItem icon="file" onClick={run(() => onOpen(at.path))}>Open</MenuItem>}
      {two.path === at.path ? <MenuItem icon="beside" check onClick={run(two.close)}>Keep beside</MenuItem>
        : <MenuItem icon="beside" shortcut={at.tab ? undefined : formatShortcut("Mod+Click")} onClick={run(() => two.keep(at.path))}>Keep beside</MenuItem>}
      {!at.path.startsWith("draft:") && <MenuItem icon="edit" shortcut="F2" onClick={run(() => onRename(at.path))}>Rename</MenuItem>}
      {at.tab && <><MenuSep /><MenuItem icon="x" onClick={run(() => onCloseTab(at.path))}>Close</MenuItem></>}
    </Popover>
  );
}
