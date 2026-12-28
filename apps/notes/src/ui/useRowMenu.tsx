// What can be done with a note from its row in the list, without opening it first: a right-click, the menu key or Shift+F10 opens a
// small menu, and Delete (⌘⌫ on a Mac) moves the note to Trash. In Trash the same menu restores a note or deletes it for good. App.tsx
// has the actions; this finds the row and draws the menu.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { MenuItem, MenuSep, MOVE_WORK_LABEL, Popover, formatShortcut, isApplePlatform } from "@mini/kit";
import type { NoteView } from "../core";
import { linkTo } from "../noteLink";

export interface RowActions {
  /** The note of a row, or undefined for a row that has gone. */
  noteOf: (id: string) => NoteView | undefined;
  inTrash: boolean;
  readOnly: boolean;
  /** Several notes are picked: Delete is not about one row then. */
  picking: boolean;
  open: (note: NoteView) => void;
  pin: (note: NoteView) => void;
  copy: (note: NoteView) => void;
  copyLink: (link: string) => void;
  /** Choose its icon and cover (labs). Absent: not offered. */
  look?: ((note: NoteView, from: HTMLElement) => void) | undefined;
  /** To another of the person's workspaces, in Mini's own window. Absent: there is none, or they may not take it from here. */
  moveAway?: ((note: NoteView) => void) | undefined;
  /** To Trash; in a shared space it asks first, as nothing keeps the note there. */
  remove: (note: NoteView) => void;
  restore: (note: NoteView) => void;
  purge: (note: NoteView) => void;
}

const ROW = "button.item[data-row]:not([data-exit])";
export const DELETE_KEY = isApplePlatform() ? "Mod+Backspace" : "Delete";
const isDelete = (e: KeyboardEvent) => !e.altKey && !e.shiftKey && !e.ctrlKey && (e.metaKey ? e.key === "Backspace" : e.key === "Delete");

export function useRowMenu(host: RowActions): { onContextMenu: (e: MouseEvent) => void; onKeyDown: (e: KeyboardEvent) => void; layer: ComponentChildren } {
  const [at, setAt] = useState<{ id: string; x: number; y: number; inTrash: boolean; from: HTMLElement } | null>(null);
  const note = at && at.inTrash === host.inTrash ? host.noteOf(at.id) : undefined;
  const lost = !!at && !note;
  useEffect(() => { if (lost) setAt(null); }, [lost]);
  const rowOf = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLElement>(ROW) : null);
  const show = (row: HTMLElement, x: number, y: number) => {
    const id = row.dataset.row;
    if (!id || !host.noteOf(id)) return false;
    setAt({ id, x, y, inTrash: host.inTrash, from: row });
    return true;
  };
  const under = (row: HTMLElement) => { const box = row.getBoundingClientRect(); return show(row, box.left + 8, box.bottom + 2); };
  const close = () => setAt(null);
  /** Closes first: the menu gives the keyboard back to the row, and what the row does next may take it from there. */
  const run = (act: (note: NoteView) => void) => () => { close(); if (note) setTimeout(act, 0, note); };
  const link = note ? linkTo(note.title) : null;
  // One press at a time: a key held down would go on through the list.
  const busy = useRef(false);
  return {
    onContextMenu(e) {
      const row = rowOf(e);
      if (!row) return;
      // From the keyboard it has no place of its own.
      if (e.clientX || e.clientY ? show(row, e.clientX, e.clientY) : under(row)) e.preventDefault();
    },
    onKeyDown(e) {
      const row = rowOf(e), id = row?.dataset.row;
      if (!row || !id || e.defaultPrevented || e.isComposing) return;
      if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) { if (under(row)) e.preventDefault(); return; }
      if (!isDelete(e) || host.picking || host.readOnly) return;
      const gone = host.noteOf(id);
      if (!gone) return;
      e.preventDefault();
      if (e.repeat || busy.current) return;
      busy.current = true;
      setTimeout(() => { busy.current = false; }, 0);
      if (host.inTrash) host.purge(gone); else host.remove(gone);
    },
    layer: at && note && (
      <Popover x={at.x} y={at.y} width={240} label={`Actions for ${note.title}`} from={at.from} onClose={close}>
        {host.inTrash ? <>
          <MenuItem icon="history" onClick={run(host.restore)}>Restore</MenuItem>
          <MenuSep />
          <MenuItem icon="trash" danger shortcut={formatShortcut(DELETE_KEY)} onClick={run(host.purge)}>Delete permanently…</MenuItem>
        </> : <>
          <MenuItem icon="note" onClick={run(host.open)}>Open</MenuItem>
          {!host.readOnly && <MenuItem icon="pin" onClick={run(host.pin)}>{note.pinned ? "Unpin note" : "Pin note"}</MenuItem>}
          {!host.readOnly && <MenuItem icon="doc" onClick={run(host.copy)}>Make a copy</MenuItem>}
          {!host.readOnly && host.look && <MenuItem icon="image" onClick={() => { const { from } = at; close(); setTimeout(() => host.look?.(note, from), 0); }}>Icon and cover…</MenuItem>}
          {link && <MenuItem icon="link" onClick={run(() => host.copyLink(link))}>Copy a link to this note</MenuItem>}
          {host.moveAway && <MenuItem icon="move" onClick={run(host.moveAway)}>{MOVE_WORK_LABEL}</MenuItem>}
          {!host.readOnly && <MenuSep />}
          {!host.readOnly && <MenuItem icon="trash" danger shortcut={formatShortcut(DELETE_KEY)} onClick={run(host.remove)}>Delete note</MenuItem>}
        </>}
      </Popover>
    ),
  };
}
