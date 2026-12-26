// The menu of one column, opened from its heading: put the rows in order by it, keep only some of its values, or ask one of
// the questions that column is good for.
import { useLayoutEffect, useMemo, useState } from "preact/hooks";
import { MenuItem, MenuSep, Popover } from "@mini/kit";
import type { Filter, Question, RowSort, Sheet } from "../types";
import { ConditionPanel, usePanelWidth } from "./Choices";
import { sortWords } from "./gridMath";
import { bestColumn, bestGroup, groupersOf, shortSay, suits } from "./words";
import "./tables.css";

export interface ColumnMenuProps {
  sheet: Sheet;
  column: number;
  /** The heading (or its button) to open under. */
  anchor: HTMLElement;
  sort: RowSort | null;
  onSort: (sort: RowSort | null) => void;
  /** The conditions on the rows as they stand, on every column. */
  only: readonly Filter[];
  onOnly: (only: Filter[]) => void;
  onAsk: (q: Question) => void;
  /** Left out: the column keeps its name, and stays. */
  onRename?: () => void;
  onRemove?: () => void;
  /** A column worked out from this one was asked for or, where it works itself out, another way of doing so. */
  onWork?: () => void;
  /** How the cells are drawn is the app's: it is given a row here, with what the column looks like it holds. */
  onShow?: () => void;
  showSays?: string;
  onClose: () => void;
}

/** Up to three questions this column is good for, best first. */
export function questionsAbout(sheet: Sheet, column: number): Question[] {
  const c = sheet.columns[column], out: Question[] = [], group = bestGroup(sheet, column), groups = groupersOf(sheet).good.includes(column);
  const by = (col: number): Pick<Question, "by" | "order"> => ({ by: { column: col }, ...(sheet.columns[col]?.kind === "date" ? {} : { order: "most" as const }) });
  if (!c) return out;
  // In a short table they are seen at once.
  const few = (down: boolean): Question[] => (sheet.rows > 10 ? [{ measure: { of: "rows" }, only: [], pick: { column, down, top: 5 } }] : []);
  if (c.kind === "number" && suits(c, "sum")) { out.push({ measure: { of: "sum", column }, only: [], ...(group >= 0 ? by(group) : {}) }, { measure: { of: "average", column }, only: [] }, ...few(true)); return out; }
  if (c.kind === "number" && suits(c, "average")) return [{ measure: { of: "average", column }, only: [], ...(group >= 0 ? by(group) : {}) }, { measure: { of: "highest", column }, only: [] }];
  const sum = bestColumn(sheet, "sum");
  if (groups && sum >= 0) out.push({ measure: { of: "sum", column: sum }, only: [], ...by(column) });
  if (groups) out.push({ measure: { of: "rows" }, only: [], ...by(column) });
  else out.push({ measure: { of: "different", column }, only: [] });
  return [...out.slice(0, 2), ...(c.kind === "date" ? few(true) : [])];
}

export function ColumnMenu({ sheet, column, anchor, sort, onSort, only, onOnly, onAsk, onRename, onRemove, onWork, onShow, showSays, onClose }: ColumnMenuProps) {
  const [picking, setPicking] = useState(false), width = usePanelWidth(), col = sheet.columns[column];
  const [at, setAt] = useState({ x: 0, y: 0 });
  useLayoutEffect(() => { const r = anchor.getBoundingClientRect(); setAt({ x: Math.round(r.left + 4), y: Math.round(r.bottom + 2) }); }, [anchor, column]);
  const index = only.findIndex((f) => f.column === column), mine = index < 0 ? null : only[index] ?? null, others = useMemo(() => only.filter((_, i) => i !== index), [JSON.stringify(only), index]);
  // Ten rows at most: a question gives way to what the column can already do.
  const room = 10 - 3 - (sort?.column === column ? 1 : 0) - (mine ? 1 : 0) - [onRename, onRemove, onWork, onShow].filter(Boolean).length;
  const asks = useMemo(() => questionsAbout(sheet, column).slice(0, room).map((q) => ({ q, text: shortSay(sheet, q) })), [sheet, column, room]);
  if (!col) return null;
  const set = (f: Filter | null): void => { const next = [...only]; if (index < 0) { if (f) next.push(f); } else if (f) next[index] = f; else next.splice(index, 1); onOnly(next); };
  const then = (fn: () => void) => () => { onClose(); fn(); };
  if (picking) return <Popover key="values" role="dialog" x={at.x} y={at.y} width={width} label={`Keep only some of ${col.name}`} onClose={onClose}><ConditionPanel sheet={sheet} column={column} filter={mine} others={others} onChange={set} title={<>Keep only where <b>{col.name}</b> is…</>} /></Popover>;
  const way = sort?.column === column ? sort.down : null;
  return (
    <Popover key="menu" x={at.x} y={at.y} width={Math.min(width, 268)} label={col.name} onClose={onClose}>
      <MenuItem icon="up" check={way === false} onClick={then(() => onSort({ column, down: false }))}>{sortWords(col, false)}</MenuItem>
      <MenuItem icon="down" check={way === true} onClick={then(() => onSort({ column, down: true }))}>{sortWords(col, true)}</MenuItem>
      {way !== null && <MenuItem icon="refresh" onClick={then(() => onSort(null))}>Back to the order of the file</MenuItem>}
      <MenuSep />
      <MenuItem icon="filter" onClick={() => setPicking(true)}>{mine ? "Change what is kept…" : "Keep only some rows…"}</MenuItem>
      {mine && <MenuItem icon="x" onClick={then(() => set(null))}>Keep every row again</MenuItem>}
      {(onRename || onRemove || onWork || onShow) && <MenuSep />}
      {onShow && <MenuItem icon="star" sub={showSays} onClick={then(onShow)}>Show as…</MenuItem>}
      {onWork && <MenuItem icon="columns" onClick={then(onWork)}>{col.work ? "Change how it is worked out…" : "Work out a column…"}</MenuItem>}
      {onRename && <MenuItem icon="edit" onClick={then(onRename)}>Rename column</MenuItem>}
      {onRemove && <MenuItem icon="trash" onClick={then(onRemove)}>Remove column</MenuItem>}
      {asks.length > 0 && <MenuSep />}
      {asks.map(({ q, text }) => <button key={text} type="button" role="menuitem" class="mi tb-askrow" onClick={then(() => onAsk(q))}><span class="mi-ic" /><span class="t">{text}</span></button>)}
    </Popover>
  );
}
