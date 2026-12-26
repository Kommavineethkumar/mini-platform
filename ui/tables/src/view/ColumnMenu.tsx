// The menu of one column, opened from its heading: put the rows in order by it, keep only some of its values, say where it stands and
// what stands under it, or ask one of the questions that column is good for. What is done to the view alone is in a group of its own.
import { useLayoutEffect, useMemo, useState } from "preact/hooks";
import { formatShortcut, MenuGroup, MenuItem, MenuSep, Popover, useMenuGroups } from "@mini/kit";
import type { Filter, Question, RowSort, Sheet } from "../types";
import { ConditionPanel, usePanelWidth } from "./Choices";
import { ColourRules } from "./ColourRules";
import { TotalChoices } from "./GridFoot";
import { type GridLayout, listOf, MOST_FROZEN, MOST_GROUPS, MOST_SORTS, movedTo, sortAlso, sortsOf } from "./gridLayout";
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
  /** How the table is laid out, and which rows are shown. Left out: the menu offers nothing of the layout. */
  layout?: GridLayout;
  onLayout?: (change: Partial<GridLayout>, said?: string) => void;
  rows?: readonly number[];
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

export function ColumnMenu({ sheet, column, anchor, sort, onSort, only, onOnly, onAsk, onRename, onRemove, onWork, onShow, showSays, layout, onLayout, rows, onClose }: ColumnMenuProps) {
  const [picking, setPicking] = useState<"" | "values" | "figure" | "rules">(""), groups = useMenuGroups("tablesColumn"), width = usePanelWidth(), col = sheet.columns[column];
  const [at, setAt] = useState({ x: 0, y: 0 });
  useLayoutEffect(() => { const r = anchor.getBoundingClientRect(); setAt({ x: Math.round(r.left + 4), y: Math.round(r.bottom + 2) }); }, [anchor, column]);
  const index = only.findIndex((f) => f.column === column), mine = index < 0 ? null : only[index] ?? null, others = useMemo(() => only.filter((_, i) => i !== index), [JSON.stringify(only), index]);
  const sorts = sortsOf(sort), turn = sorts.findIndex((s) => s.column === column), also = sorts.length > 0 && turn !== 0 && (turn > 0 || sorts.length < MOST_SORTS);
  // Ten rows at most: a question gives way to what the column can already do.
  const room = 10 - 3 - (sort?.column === column ? 1 : 0) - (mine ? 1 : 0) - (also ? 1 : 0) - [onRename, onRemove, onWork, onShow, onLayout].filter(Boolean).length;
  const asks = useMemo(() => questionsAbout(sheet, column).slice(0, Math.max(0, room)).map((q) => ({ q, text: shortSay(sheet, q) })), [sheet, column, room]);
  if (!col) return null;
  const set = (f: Filter | null): void => { const next = [...only]; if (index < 0) { if (f) next.push(f); } else if (f) next[index] = f; else next.splice(index, 1); onOnly(next); };
  const then = (fn: () => void) => () => { onClose(); fn(); };
  if (picking === "figure" && onLayout) return <Popover key="figure" x={at.x} y={at.y} width={236} label={`Figure under ${col.name}`} onClose={onClose}><TotalChoices sheet={sheet} rows={rows ?? []} column={column} layout={layout ?? {}} onLayout={onLayout} onDone={onClose} /></Popover>;
  if (picking === "rules" && onLayout) return <Popover key="rules" role="dialog" x={at.x} y={at.y} width={Math.min(344, width + 56)} label="Colour rules" onClose={onClose}><ColourRules sheet={sheet} layout={layout ?? {}} onLayout={onLayout} column={column} /></Popover>;
  if (picking) return <Popover key="values" role="dialog" x={at.x} y={at.y} width={width} label={`Keep only some of ${col.name}`} onClose={onClose}><ConditionPanel sheet={sheet} column={column} filter={mine} others={others} onChange={set} title={<>Keep only where <b>{col.name}</b> is…</>} /></Popover>;
  const list = listOf(sheet.columns.length, layout), place = list.indexOf(column), frozen = layout?.freeze ?? 0, by = (layout?.groups ?? []).filter((c) => sheet.columns[c]), lay = (change: Partial<GridLayout>, said?: string) => then(() => onLayout?.(change, said));
  // One further along than can stay in sight goes to the others that do.
  const freeze = place < frozen ? <MenuItem icon="pin" onClick={lay({ freeze: place || (layout?.freeze ? 0 : undefined) })}>{place ? "Keep only those before it in sight" : "Let it slide with the others"}</MenuItem>
    : place < MOST_FROZEN ? <MenuItem icon="pin" onClick={lay({ freeze: place + 1 })}>{place ? "Keep in sight up to here" : "Keep in sight"}</MenuItem>
      : frozen < MOST_FROZEN ? <MenuItem icon="pin" onClick={lay({ shown: movedTo(list, place, frozen), freeze: frozen + 1 })}>Keep in sight at the left</MenuItem> : null;
  const way = sort?.column === column ? sort.down : null;
  return (
    <Popover key="menu" x={at.x} y={at.y} width={Math.min(width, 268)} label={col.name} onClose={onClose}>
      <MenuItem icon="up" check={way === false} onClick={then(() => onSort({ column, down: false }))}>{sortWords(col, false)}</MenuItem>
      <MenuItem icon="down" check={way === true} onClick={then(() => onSort({ column, down: true }))}>{sortWords(col, true)}</MenuItem>
      {way !== null && <MenuItem icon="refresh" onClick={then(() => onSort(null))}>Back to the order of the file</MenuItem>}
      {also && <MenuItem icon={turn > 0 ? "check" : "plus"} onClick={then(() => onSort(sortAlso(sort, column)))}>{turn < 0 ? <>Then by this, {sortWords(col, false).toLowerCase()}</> : sorts[turn]?.down ? "Stop sorting by this too" : <>Turn round: {sortWords(col, true).toLowerCase()}</>}</MenuItem>}
      <MenuSep />
      <MenuItem icon="filter" onClick={() => setPicking("values")}>{mine ? "Change what is kept…" : "Keep only some rows…"}</MenuItem>
      {mine && <MenuItem icon="x" onClick={then(() => set(null))}>Keep every row again</MenuItem>}
      {onLayout && <MenuGroup id="layout" label="Layout" icon="sliders" groups={groups}>
        <MenuItem icon="list" onClick={() => setPicking("figure")}>{layout?.totals?.[column] ? "Change the figure under it…" : "Figure under it…"}</MenuItem>
        <MenuItem icon="tag" onClick={() => setPicking("rules")}>Colour rules…</MenuItem>
        {by.includes(column) ? <MenuItem icon="layers" onClick={lay({ groups: by.length > 1 ? by.filter((c) => c !== column) : undefined, shut: undefined })}>Stop grouping by this</MenuItem>
          : <MenuItem icon="layers" onClick={lay({ groups: [...by.slice(0, MOST_GROUPS - 1), column], shut: undefined })}>{by.length ? "Group by this too" : "Group rows by this"}</MenuItem>}
        {freeze}
        {place > 0 && <MenuItem icon="left" shortcut={formatShortcut("Alt+Shift+Left")} onClick={lay({ shown: movedTo(list, place, place - 1) })}>Move left</MenuItem>}
        {place >= 0 && place < list.length - 1 && <MenuItem icon="right" shortcut={formatShortcut("Alt+Shift+Right")} onClick={lay({ shown: movedTo(list, place, place + 2) })}>Move right</MenuItem>}
        {list.length > 1 && <MenuItem icon="eyeoff" onClick={lay({ shown: list.filter((c) => c !== column), ...(place < frozen ? { freeze: frozen - 1 } : {}) }, `${col.name} is hidden`)}>Hide column</MenuItem>}
      </MenuGroup>}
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
