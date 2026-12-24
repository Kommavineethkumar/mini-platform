// The menu a right-click opens on the board (Shift+F10 or the menu key from the keyboard): what can be done with the shapes
// under the pointer, or with the empty board at that very point. Every row is also a key, a command or a toolbar button, so
// nothing lives here alone; the rows only call back into the board (docs/dev/SIMPLE_FIRST.md: at most ten).
import { Fragment } from "preact";
import { MenuItem, MenuSep, Popover } from "@mini/kit";
import { hintText } from "./CommandMenu";
import { isConnector, isKnown, type Doc, type ShapeId } from "./model";

/** One row: its words, the key that does the same, and what it does. */
export interface ContextRow { label: string; run: () => void; icon?: string; keys?: string; danger?: boolean }

export interface ContextActs {
  /** Type in the one selected shape: its words, a line's label, a frame's name. */
  edit(id: ShapeId): void;
  cut(): void;
  copy(): void;
  /** Paste with its middle where the menu was opened. */
  paste(): void;
  duplicate(): void;
  order(side: "front" | "back"): void;
  copyLink(): void;
  remove(): void;
  zoomToSelection(): void;
  /** Put a sticky note or a text box where the menu was opened, open for typing. */
  add(kind: "sticky" | "text"): void;
  selectAll(): void;
  fit(): void;
  layouts(): void;
  commandMenu(): void;
}

const editLabel = (doc: Doc, id: ShapeId): string => {
  const s = doc.get(id);
  return s?.kind === "frame" ? "Name this frame" : isConnector(s) ? "Edit label" : "Edit text";
};

/** The rows for a selection, in groups; a view-only board keeps the ones that change nothing. */
export function selectionRows(o: { doc: Doc; selection: readonly ShapeId[]; readOnly: boolean }, a: ContextActs): ContextRow[][] {
  const only = o.selection.length === 1 ? o.selection[0] : undefined, frame = only !== undefined && o.doc.get(only)?.kind === "frame";
  const copy: ContextRow = { label: "Copy", icon: "copy", keys: "Mod+C", run: a.copy };
  const link: ContextRow = { label: frame ? "Copy link to this frame" : "Copy link to selection", icon: "link", run: a.copyLink };
  const zoom: ContextRow = { label: "Zoom to selection", icon: "eye", keys: "Shift+2", run: a.zoomToSelection };
  if (o.readOnly) return [[copy, link], [zoom]];
  return [
    only !== undefined && isKnown(o.doc.get(only)) ? [{ label: editLabel(o.doc, only), icon: "edit", run: () => a.edit(only) }] : [],
    [
      { label: "Cut", keys: "Mod+X", run: a.cut },
      copy,
      { label: "Paste here", keys: "Mod+V", run: a.paste },
      { label: "Duplicate", keys: "Mod+D", run: a.duplicate },
    ],
    [
      { label: "Bring to front", icon: "up", keys: "]", run: () => a.order("front") },
      { label: "Send to back", icon: "down", keys: "[", run: () => a.order("back") },
    ],
    [link, zoom],
    [{ label: "Delete", icon: "trash", keys: "Delete", danger: true, run: a.remove }],
  ];
}

/** The rows for the empty board, at the point the menu was opened. */
export function boardRows(o: { count: number; readOnly: boolean }, a: ContextActs): ContextRow[][] {
  const all: ContextRow[] = o.count > 0 ? [{ label: "Select all", keys: "Mod+A", run: a.selectAll }] : [];
  const fit: ContextRow[] = o.count > 0 ? [{ label: "Zoom to fit", icon: "map", keys: "Shift+1", run: a.fit }] : [];
  const menu: ContextRow = { label: "Command menu", icon: "search", keys: "Mod+J", run: a.commandMenu };
  if (o.readOnly) return [[...all, ...fit], [menu]];
  return [
    [{ label: "Add a sticky note", icon: "note", run: () => a.add("sticky") }, { label: "Add text", icon: "edit", run: () => a.add("text") }],
    [{ label: "Paste here", keys: "Mod+V", run: a.paste }, ...all],
    [...fit, { label: "Start from a layout…", icon: "grid", run: a.layouts }, menu],
  ];
}

export function BoardContextMenu({ x, y, label, groups, onClose }: { x: number; y: number; label: string; groups: readonly (readonly ContextRow[])[]; onClose: () => void }) {
  // Once the menu has closed and the board has its focus back, so a row that opens a field keeps the focus there.
  const press = (row: ContextRow) => { onClose(); void Promise.resolve().then(row.run); };
  return (
    <Popover x={x} y={y} width={240} onClose={onClose} label={label}>
      {groups.filter((g) => g.length > 0).map((g, i) => (
        <Fragment key={g[0]?.label}>
          {i > 0 && <MenuSep />}
          {g.map((row) => <MenuItem key={row.label} icon={row.icon} shortcut={row.keys && hintText(row.keys)} danger={row.danger} onClick={() => press(row)}>{row.label}</MenuItem>)}
        </Fragment>
      ))}
    </Popover>
  );
}
