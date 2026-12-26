// The menu of one row, or of the rows that are selected: open it by itself, put an empty one beside it, or take them out.
import { formatShortcut, MenuItem, MenuSep, Popover } from "@mini/kit";

export interface RowMenuProps {
  /** How many rows are meant. */
  count: number;
  at: { x: number; y: number };
  /** Opens the one row by itself. Not offered for several. */
  onOpen?: () => void;
  /** Left out, with `onRemove`: the table is only read. */
  onInsert?: (below: boolean) => void;
  /** Left out: the rows cannot be put in a second time. */
  onDuplicate?: () => void;
  /** Puts what the top one of the selected cells says into the others, across `columns` columns. */
  onDown?: () => void;
  columns?: number;
  onRemove?: () => void;
  onClose: () => void;
}

export function RowMenu({ count, at, onOpen, onInsert, onDuplicate, onDown, columns = 1, onRemove, onClose }: RowMenuProps) {
  const then = (fn: () => void) => () => { onClose(); fn(); };
  return (
    <Popover x={at.x} y={at.y} width={onDown ? 262 : 210} label={count > 1 ? `${count} rows` : "This row"} onClose={onClose}>
      {onOpen && count === 1 && <MenuItem icon="beside" shortcut={formatShortcut("Shift+Enter")} onClick={then(onOpen)}>Open row</MenuItem>}
      {onOpen && count === 1 && onInsert && <MenuSep />}
      {onInsert && <MenuItem icon="up" onClick={then(() => onInsert(false))}>Insert a row above</MenuItem>}
      {onInsert && <MenuItem icon="down" onClick={then(() => onInsert(true))}>Insert a row below</MenuItem>}
      {onDuplicate && <MenuItem icon="copy" onClick={then(onDuplicate)}>{count > 1 ? `Duplicate ${count.toLocaleString("en-US")} rows` : "Duplicate row"}</MenuItem>}
      {onDown && <MenuItem icon="down" shortcut={formatShortcut("Mod+D")} onClick={then(onDown)}>{columns > 1 ? "Copy the top cells down" : "Copy the top cell down"}</MenuItem>}
      {onRemove && <MenuSep />}
      {onRemove && <MenuItem icon="trash" onClick={then(onRemove)}>{count > 1 ? `Remove ${count.toLocaleString("en-US")} rows` : "Remove row"}</MenuItem>}
    </Popover>
  );
}
