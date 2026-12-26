// Move a file or folder by dragging its row onto a folder: a folder's row, or a folder's name in the path above the list. The
// path stays in this view: the drag itself carries only a mark, so no other app or window it passes over can read what is dragged.
// With Projects on (labs) it has a second mark, and Mini's window alone is told what is dragged, so a project in the sidebar can take it.
// Near the top and the bottom of the list the list goes on, and a folder that is held over for a moment opens, so any folder can be
// reached in one go. Let go of anywhere else, or with Escape, the list is back at the folder the drag began in.
import { useEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { carryToProject, endCarry, markActed, type PickItem } from "@mini/kit";
import { dragPresence, edgeScroll, nearList, type EdgeScroll } from "@mini/sdk/dragging";
import { leaf } from "../add/addFiles";
import { canMoveInto } from "./target";
import "./drag.css";

const MARK = "application/x-mini-files-move";
/** Held over a folder this long, it opens. */
export const OPEN_MS = 700;

export interface DragHost {
  /** The folder on screen, and its rows. */
  folder: string;
  list: { current: HTMLElement | null };
  isFolder: (path: string) => boolean;
  move: (item: string, folder: string) => void;
  /** Shows another folder for the length of the drag. Left out while nothing may leave the page: edits that are not saved, a search. */
  open?: (folder: string) => void;
  /** What the row is to a project. */
  item: (path: string) => PickItem;
}

export interface DragMove {
  /** What a row that may be dragged needs. */
  row: (path: string) => JSX.HTMLAttributes<HTMLButtonElement>;
  /** What a folder's name in the path needs. */
  crumb: (folder: string) => { "data-drop-folder": string; class?: string; "data-opening"?: string };
  over: string | undefined;
  /** The folder that is about to open. */
  opening: string | undefined;
  onDragEnter: (e: DragEvent) => void;
  /** True when the drag is a row of this list, and so handled here. */
  onDragOver: (e: DragEvent) => boolean;
  onDrop: (e: DragEvent) => boolean;
  onDragLeave: (e: DragEvent) => void;
  /** The line that says where it would go. */
  layer: JSX.Element | null;
}

export function useDragMove(host: DragHost): DragMove {
  const now = useRef(host); now.current = host;
  /** What is dragged, the folder it was in, and whether another one was opened since. */
  const held = useRef<{ item: string; from: string; away: boolean }>();
  const [over, setOver] = useState<string>();
  const [opening, setOpening] = useState<string>();
  const at = useRef({ x: 0, y: 0 }), wait = useRef<{ folder: string; timer: ReturnType<typeof setTimeout> }>();
  const edge = useRef<EdgeScroll>(), page = useRef(dragPresence()), unheard = useRef<() => void>();

  const rest = () => { clearTimeout(wait.current?.timer); wait.current = undefined; setOpening(undefined); };
  /** `done`: it was let go on a folder. Otherwise the list goes back to where the drag began. */
  const end = (done = false) => {
    const was = held.current;
    unheard.current?.(); unheard.current = undefined;
    edge.current?.stop(); rest();
    held.current = undefined; setOver(undefined); endCarry();
    if (was?.away && !done && now.current.folder !== was.from) now.current.open?.(was.from);
  };
  useEffect(() => () => { unheard.current?.(); edge.current?.stop(); clearTimeout(wait.current?.timer); }, []);

  const mine = (e: DragEvent) => held.current !== undefined && !!e.dataTransfer && [...e.dataTransfer.types].includes(MARK);
  /** The folder at a place of the window. Not what the event names: the list moves under a pointer that rests, and WebKit does not look again. */
  const folderAt = (x: number, y: number, told?: EventTarget | null): string | undefined => {
    const el = document.elementFromPoint?.(x, y) ?? (told instanceof Element ? told : null);
    if (!el || !held.current) return undefined;
    const crumb = el.closest<HTMLElement>("[data-drop-folder]")?.dataset.dropFolder, row = el.closest<HTMLElement>("[data-flip-key]")?.dataset.flipKey;
    // In a folder that was opened on the way, everything beside its own folders is that folder.
    const folder = crumb ?? (row && now.current.isFolder(row) ? row : held.current.away && now.current.list.current?.contains(el) ? now.current.folder : undefined);
    return folder !== undefined && canMoveInto(held.current.item, folder) ? folder : undefined;
  };
  const look = (told?: EventTarget | null): string | undefined => {
    const { x, y } = at.current, folder = folderAt(x, y, told);
    setOver(folder);
    const may = folder !== undefined && folder !== now.current.folder && now.current.open ? folder : undefined;
    if (wait.current?.folder !== may) {
      rest();
      if (may !== undefined) {
        setOpening(may);
        wait.current = { folder: may, timer: setTimeout(() => { rest(); if (held.current && now.current.open) { held.current.away = true; edge.current?.stop(); markActed(); now.current.open(may); } }, OPEN_MS) };
      }
    }
    return folder;
  };
  // Another folder came on screen under what is held.
  useEffect(() => { if (held.current?.away) look(); }, [host.folder]);

  return {
    over, opening,
    row: (path) => ({
      draggable: true,
      onDragStart: (e) => {
        if (!e.dataTransfer) return;
        end(true);
        held.current = { item: path, from: now.current.folder, away: false };
        e.dataTransfer.setData(MARK, "1");
        e.dataTransfer.effectAllowed = "move";
        carryToProject(e.dataTransfer, [host.item(path)]);
        // The row leaves the page when another folder opens and says nothing at the end then: the first move with no button held does.
        const ended = () => end(), moved = (m: PointerEvent) => { if (!m.buttons) end(); };
        document.addEventListener("dragend", ended); document.addEventListener("pointermove", moved, true);
        unheard.current = () => { document.removeEventListener("dragend", ended); document.removeEventListener("pointermove", moved, true); };
      },
      onDragEnd: () => end(),
    }),
    crumb: (folder) => ({ "data-drop-folder": folder, class: over === folder ? "drop-over" : undefined, "data-opening": opening === folder ? "" : undefined }),
    onDragEnter: (e) => page.current.enter(e),
    onDragOver: (e) => {
      if (!mine(e)) return false;
      at.current = { x: e.clientX, y: e.clientY };
      if (look(e.target) !== undefined) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      }
      const list = host.list.current;
      edge.current ??= edgeScroll(() => { look(); });
      edge.current.over(e.clientX, e.clientY, nearList(list, e.clientX, e.clientY) ? [{ el: list, axis: "y" }] : []);
      return true;
    },
    onDragLeave: (e) => { if (page.current.left(e)) { edge.current?.stop(); rest(); setOver(undefined); } },
    onDrop: (e) => {
      if (!mine(e)) return false;
      e.preventDefault();
      const item = held.current?.item, folder = folderAt(e.clientX, e.clientY, e.target);
      end(folder !== undefined);
      if (item !== undefined && folder !== undefined) host.move(item, folder);
      return true;
    },
    layer: over === undefined ? null : <div class="drag-move" aria-hidden="true"><span>Move to {over ? leaf(over) : "the workspace folder"}</span></div>,
  };
}
