// Move a file or folder by dragging its row onto a folder: a folder's row, or a folder's name in the path above the list. The
// path stays in this view: the drag itself carries only a mark, so no other app or window it passes over can read what is dragged.
// With Projects on (labs) it has a second mark, and Mini's window alone is told what is dragged, so a project in the sidebar can take it.
import { useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { carryToProject, endCarry, type PickItem } from "@mini/kit";
import { leaf } from "../add/addFiles";
import { canMoveInto } from "./target";
import "./drag.css";

const MARK = "application/x-mini-files-move";

export interface DragHost {
  /** The folder's rows on screen. */
  isFolder: (path: string) => boolean;
  move: (item: string, folder: string) => void;
  /** What the row is to a project. */
  item: (path: string) => PickItem;
}

export interface DragMove {
  /** What a row that may be dragged needs. */
  row: (path: string) => JSX.HTMLAttributes<HTMLButtonElement>;
  /** What a folder's name in the path needs. */
  crumb: (folder: string) => { "data-drop-folder": string; class?: string };
  over: string | undefined;
  /** True when the drag is a row of this list, and so handled here. */
  onDragOver: (e: DragEvent) => boolean;
  onDrop: (e: DragEvent) => boolean;
  onDragLeave: (e: DragEvent) => void;
  /** The line that says where it would go. */
  layer: JSX.Element | null;
}

export function useDragMove(host: DragHost): DragMove {
  const item = useRef<string>();
  const [over, setOver] = useState<string>();
  const end = () => { item.current = undefined; setOver(undefined); endCarry(); };
  const mine = (e: DragEvent) => item.current !== undefined && !!e.dataTransfer && [...e.dataTransfer.types].includes(MARK);
  const folderUnder = (e: DragEvent): string | undefined => {
    if (!(e.target instanceof Element) || item.current === undefined) return undefined;
    const crumb = e.target.closest<HTMLElement>("[data-drop-folder]")?.dataset.dropFolder;
    const row = e.target.closest<HTMLElement>("[data-flip-key]")?.dataset.flipKey;
    const folder = crumb ?? (row && host.isFolder(row) ? row : undefined);
    return folder !== undefined && canMoveInto(item.current, folder) ? folder : undefined;
  };
  return {
    over,
    row: (path) => ({
      draggable: true,
      onDragStart: (e) => {
        if (!e.dataTransfer) return;
        item.current = path;
        e.dataTransfer.setData(MARK, "1");
        e.dataTransfer.effectAllowed = "move";
        carryToProject(e.dataTransfer, [host.item(path)]);
      },
      onDragEnd: end,
    }),
    crumb: (folder) => ({ "data-drop-folder": folder, class: over === folder ? "drop-over" : undefined }),
    onDragOver: (e) => {
      if (!mine(e)) return false;
      const folder = folderUnder(e);
      if (folder !== undefined) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      }
      if (folder !== over) setOver(folder);
      return true;
    },
    onDragLeave: (e) => { if (over !== undefined && !e.relatedTarget) setOver(undefined); },
    onDrop: (e) => {
      if (!mine(e)) return false;
      e.preventDefault();
      const from = item.current, folder = folderUnder(e);
      end();
      if (from !== undefined && folder !== undefined) host.move(from, folder);
      return true;
    },
    layer: over === undefined ? null : <div class="drag-move" aria-hidden="true"><span>Move to {over ? leaf(over) : "the workspace folder"}</span></div>,
  };
}
