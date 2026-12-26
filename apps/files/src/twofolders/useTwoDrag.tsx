// Files dragged from one side to the other, onto a folder's row or onto a name in the path above a list. The drag carries only a mark,
// so nothing it passes over can read what is dragged. It moves; with ⌥ (Ctrl where there is no ⌥ for it) it copies, and says which.
import { isApplePlatform, markActed } from "@mini/kit";
import { edgeScroll, nearList, type EdgeScroll } from "@mini/sdk/dragging";
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { FileEntry } from "../core";
import { canMoveInto } from "../drag/target";
import { carryImage } from "../drag/sheet";
import { carriedFile } from "../drag/useCarry";
import { OPEN_MS } from "../drag/useDragMove";
import { itemsWord, type Side } from "./model";
import { placeName } from "./Pane";
import "../drag/drag.css";

const MARK = "application/x-mini-files-two";
export interface Held { side: Side; items: FileEntry[] }
interface Over { folder: string; side?: Side; copy: boolean }

export function useTwoDrag({ lists, drop, openIn, showSide }: { lists: { current: Record<Side, HTMLElement | null> }; drop(held: Held, folder: string, copy: boolean): void; openIn(side: Side, folder: string): void; /** In a narrow window: the other side comes on screen when it is held over. */ showSide(side: Side): void }) {
  const held = useRef<Held>(), [over, setOver] = useState<Over>();
  const edge = useRef<EdgeScroll>(), wait = useRef<{ key: string; timer: ReturnType<typeof setTimeout> }>(), unheard = useRef<() => void>();
  const rest = () => { clearTimeout(wait.current?.timer); wait.current = undefined; };
  const end = () => { unheard.current?.(); unheard.current = undefined; edge.current?.stop(); rest(); held.current = undefined; setOver(undefined); };
  useEffect(() => end, []);
  const mac = isApplePlatform(), copies = (e: DragEvent) => (mac ? e.altKey : e.ctrlKey);
  const mine = (e: DragEvent) => !!held.current && !!e.dataTransfer && [...e.dataTransfer.types].includes(MARK);

  const placeAt = (e: DragEvent): { folder?: string; side?: Side; hold?: { key: string; go(): void } } => {
    const el = document.elementFromPoint?.(e.clientX, e.clientY) ?? (e.target instanceof Element ? e.target : null), items = held.current?.items ?? [];
    const name = el?.closest<HTMLElement>("[data-two-drop]")?.dataset.twoDrop, pane = el?.closest<HTMLElement>("[data-two-list]"), tab = el?.closest<HTMLElement>("[data-two-side]")?.dataset.twoSide as Side | undefined;
    const side = (pane?.dataset.side as Side | undefined) ?? tab, may = (folder: string | undefined) => folder !== undefined && items.every((item) => canMoveInto(item.path, folder)) ? folder : undefined;
    const folder = may(name) ?? may(pane?.dataset.twoList);
    const hold = tab ? { key: `side:${tab}`, go: () => showSide(tab) } : name !== undefined && folder === name && side && name !== pane?.dataset.twoList ? { key: `open:${side}:${name}`, go: () => openIn(side, name) } : undefined;
    return { folder, side, hold };
  };
  return {
    over,
    row: (side: Side, entry: FileEntry, chosen: () => FileEntry[]): JSX.HTMLAttributes<HTMLDivElement> => ({
      draggable: true,
      onDragStart: (e) => {
        if (!e.dataTransfer) return;
        end();
        const items = chosen();
        held.current = { side, items };
        e.dataTransfer.setData(MARK, "1"); e.dataTransfer.effectAllowed = "copyMove";
        carryImage(e.dataTransfer, items.map(carriedFile), document);
        // The row leaves the page when its folder changes and says nothing at the end then: the first move with no button held does.
        const over = () => end(), moved = (m: PointerEvent) => { if (!m.buttons) end(); };
        document.addEventListener("dragend", over); document.addEventListener("pointermove", moved, true);
        unheard.current = () => { document.removeEventListener("dragend", over); document.removeEventListener("pointermove", moved, true); };
        void entry;
      },
    }),
    on: {
      onDragOver: (e: DragEvent) => {
        // The rest of Files does not hear a drag over this view. What comes from outside has no place here.
        e.stopPropagation();
        if (!mine(e)) { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); e.dataTransfer.dropEffect = "none"; } return; }
        const { folder, side, hold } = placeAt(e), copy = copies(e);
        setOver((was) => folder === undefined ? undefined : was?.folder === folder && was.copy === copy && was.side === side ? was : { folder, side, copy });
        if (folder !== undefined) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = copy ? "copy" : "move"; }
        if (wait.current?.key !== hold?.key) { rest(); if (hold) wait.current = { key: hold.key, timer: setTimeout(() => { rest(); if (held.current) { edge.current?.stop(); markActed(); hold.go(); } }, OPEN_MS) }; }
        const list = side ? lists.current[side] : null;
        edge.current ??= edgeScroll(() => {});
        edge.current.over(e.clientX, e.clientY, list && nearList(list, e.clientX, e.clientY) ? [{ el: list, axis: "y" }] : []);
      },
      onDragEnter: (e: DragEvent) => e.stopPropagation(),
      onDragLeave: (e: DragEvent) => { e.stopPropagation(); if (!(e.relatedTarget instanceof Node) || !(e.currentTarget as HTMLElement).contains(e.relatedTarget)) { edge.current?.stop(); rest(); setOver(undefined); } },
      onDrop: (e: DragEvent) => {
        e.stopPropagation(); e.preventDefault();
        const was = held.current, { folder } = mine(e) ? placeAt(e) : {}, copy = copies(e);
        end();
        if (was && folder !== undefined) drop(was, folder, copy);
      },
    },
    layer: (over ? <div class="drag-move" aria-hidden="true"><span>{over.copy ? "Copy" : "Move"} {held.current ? itemsWord(held.current.items.length) : ""} to {over.folder ? placeName(over.folder) : "the workspace folder"}{over.copy ? "" : <small>{mac ? "⌥" : "Ctrl"} copies</small>}</span></div> : null) as ComponentChildren,
  };
}
