// The menu of a row in the file list: a right-click, or the menu key and Shift+F10 on the row the keys are on.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Popover } from "@mini/kit";
import { MenuGroups, type MoreRow } from "../MoreMenu";

export interface RowMenuHost<T extends { path: string }> {
  workspace: string | undefined;
  shown: readonly T[];
  /** The rows for an entry, asked as the menu is drawn. */
  rows: (entry: T) => MoreRow[][];
  /** The menu is about to open on `path`: the list marks that row. */
  point: (path: string) => void;
}

export function useRowMenu<T extends { path: string }>(host: RowMenuHost<T>): { onMenu: (e: MouseEvent) => void; onKey: (e: KeyboardEvent, current: string | null | undefined) => boolean; layer: ComponentChildren } {
  const [at, setAt] = useState<{ path: string; x: number; y: number; workspace: string | undefined }>();
  const back = useRef<HTMLElement | null>(null);
  // A row that has gone, or another workspace, takes its menu along.
  const entry = at && at.workspace === host.workspace ? host.shown.find((row) => row.path === at.path) : undefined;
  const lost = !!at && !entry;
  useEffect(() => { if (lost) setAt(undefined); }, [lost]);
  const open = (row: HTMLElement, path: string, point?: { x: number; y: number }) => {
    const box = row.getBoundingClientRect(), focused = row.ownerDocument.activeElement;
    back.current = focused instanceof HTMLElement && focused !== row.ownerDocument.body ? focused : null;
    host.point(path);
    setAt({ path, x: point?.x ?? box.left + 8, y: point?.y ?? box.bottom + 2, workspace: host.workspace });
  };
  const close = () => {
    setAt(undefined);
    if (back.current?.isConnected) back.current.focus({ preventScroll: true });
  };
  const rowsOf = (list: EventTarget | null) => list instanceof Element ? [...list.querySelectorAll<HTMLElement>("[data-flip-key]")] : [];
  return {
    onMenu(e) {
      const row = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-flip-key]") : null, path = row?.dataset.flipKey;
      if (!row || !path) return;
      e.preventDefault();
      open(row, path, e.button === 2 ? { x: e.clientX, y: e.clientY } : undefined);
    },
    onKey(e, current) {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !(e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) return false;
      const row = current ? rowsOf(e.currentTarget).find((el) => el.dataset.flipKey === current) : undefined;
      if (!row || !current) return false;
      e.preventDefault();
      open(row, current);
      return true;
    },
    layer: at && entry && <Popover x={at.x} y={at.y} width={220} role="menu" label={`Actions for ${at.path.slice(at.path.lastIndexOf("/") + 1)}`} onClose={close}><MenuGroups groups={host.rows(entry)} close={close} /></Popover>,
  };
}
