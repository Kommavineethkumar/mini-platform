// The menu of one row, or of the rows that are selected: put an empty one beside it, or take them out.
import { MenuItem, MenuSep, Popover } from "@mini/kit";

export interface RowMenuProps {
  /** How many rows are meant. */
  count: number;
  at: { x: number; y: number };
  onInsert: (below: boolean) => void;
  onRemove: () => void;
  onClose: () => void;
}

export function RowMenu({ count, at, onInsert, onRemove, onClose }: RowMenuProps) {
  const then = (fn: () => void) => () => { onClose(); fn(); };
  return (
    <Popover x={at.x} y={at.y} width={210} label={count > 1 ? `${count} rows` : "This row"} onClose={onClose}>
      <MenuItem icon="up" onClick={then(() => onInsert(false))}>Insert a row above</MenuItem>
      <MenuItem icon="down" onClick={then(() => onInsert(true))}>Insert a row below</MenuItem>
      <MenuSep />
      <MenuItem icon="trash" onClick={then(onRemove)}>{count > 1 ? `Remove ${count.toLocaleString("en-US")} rows` : "Remove row"}</MenuItem>
    </Popover>
  );
}
