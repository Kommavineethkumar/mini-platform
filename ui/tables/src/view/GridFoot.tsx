/** biome-ignore-all lint/a11y/useSemanticElements: a row of the ARIA grid in Grid.tsx, which says why it is no <table> */
/** biome-ignore-all lint/a11y/useFocusableInteractive: as in Grid.tsx, the grid takes the focus and not its cells */
// What stands at the foot of the grid and opens from it: the row of figures under the columns, the menu of one such figure, and the
// menu of the whole layout (row height, which columns, groups, colour rules). The figures come in ready (gridReckon.ts).
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useState } from "preact/hooks";
import { Button, Checkbox, Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { type Total, total } from "../ask";
import type { Sheet } from "../types";
import { KindMark, under, usePanelWidth } from "./Choices";
import { ColourRules } from "./ColourRules";
import { broughtBack, type Figure, type GridLayout, hiddenOf, listOf, MOST_GROUPS, totalName, totalsFor } from "./gridLayout";
import { groupersOf, many } from "./words";

/** More rows than this are not added up just to show each figure beside its name in the menu. */
const PREVIEW = 50_000;

export function TotalsRow({ sheet, feet, pins, cols, before, edges, full, rowIndex, left }: {
  sheet: Sheet; feet: readonly (Figure | undefined)[]; pins: readonly number[]; cols: readonly number[]; before: number; edges: readonly number[]; full: number; rowIndex: number; left: (c: number) => string;
}) {
  const cell = (c: number) => {
    const col = sheet.columns[c], f = feet[c], name = f && totalName(f.of, col?.kind);
    return (
      <span key={c} role="gridcell" aria-colindex={c + 2} class={`tb-cell tb-total${col?.kind === "number" ? " n" : ""}${c < pins.length ? " pin" : ""}`} style={{ width: (edges[c + 1] ?? 0) - (edges[c] ?? 0), ...(c > 0 && c < pins.length ? { left: left(c) } : {}) }}>
        <button type="button" tabIndex={-1} data-foot={c} aria-haspopup="menu" class={f ? "" : "none"} title={f ? `${name} of ${col?.name ?? ""}: ${f.shown}` : `Choose a figure for ${col?.name ?? "this column"}`} aria-label={f ? `${name} of ${col?.name ?? ""}: ${f.shown}` : `Choose a figure for ${col?.name ?? "this column"}`}>
          {f ? <><span class="tb-total-n">{name}</span><span class="tb-total-v">{f.shown}</span></> : <span class="tb-total-n">Figure<Icon name="down" size={11} /></span>}
        </button>
      </span>
    );
  };
  return (
    <div class="tb-totals" role="row" aria-rowindex={rowIndex} style={{ width: full }}>
      <span class="tb-num" role="rowheader" aria-colindex={1}><span class="sr-only">Figures</span></span>
      {pins.map(cell)}
      <span role="presentation" class="tb-gap" style={{ width: before }} />
      {cols.map(cell)}
    </div>
  );
}

/** The rows of the menu of a column's figure, for the foot and for the heading's own menu. */
export function TotalChoices({ sheet, rows, column, layout, onLayout, onDone }: { sheet: Sheet; rows: readonly number[]; column: number; layout: GridLayout; onLayout: (change: Partial<GridLayout>, said?: string) => void; onDone: () => void }) {
  const col = sheet.columns[column], now = layout.totals?.[column], able = totalsFor(sheet, column);
  const shown = useMemo(() => (rows.length <= PREVIEW ? new Map(able.map((t) => [t, total(sheet, t, column, rows).shown])) : null), [sheet, rows, column]);
  const set = (t: Total | undefined) => () => {
    const next = sheet.columns.map((_, c) => (c === column ? t : layout.totals?.[c]));
    onDone();
    onLayout({ totals: next.some((x) => x) ? next : undefined });
  };
  return <>
    {able.map((t) => <MenuItem key={t} icon={now === t ? "check" : undefined} sub={shown?.get(t)} onClick={set(t)}>{totalName(t, col?.kind)}</MenuItem>)}
    {now && <><MenuSep /><MenuItem icon="x" onClick={set(undefined)}>No figure here</MenuItem></>}
  </>;
}
export function TotalMenu({ anchor, column, onClose, ...rest }: { sheet: Sheet; rows: readonly number[]; column: number; anchor: HTMLElement; layout: GridLayout; onLayout: (change: Partial<GridLayout>, said?: string) => void; onClose: () => void }) {
  const at = usePlace(anchor);
  return <Popover x={at.x} y={at.y} up={at.up} width={236} label={`Figure under ${rest.sheet.columns[column]?.name ?? "this column"}`} onClose={onClose}><TotalChoices {...rest} column={column} onDone={onClose} /></Popover>;
}
/** Under what was pressed, or over it at the foot of the window. */
function usePlace(anchor: HTMLElement): { x: number; y: number; up: boolean } {
  const [at, setAt] = useState({ x: 0, y: 0, up: false });
  useLayoutEffect(() => { const r = anchor.getBoundingClientRect(), up = r.top > window.innerHeight / 2; setAt({ x: Math.round(r.left), y: Math.round(up ? r.top - 5 : under(anchor).y), up }); }, [anchor]);
  return at;
}

export type TablePage = "menu" | "columns" | "groups" | "rules";

/** At the end of the line at the foot: what is not on screen, and the way to the layout. */
export function FootEnd({ hidden, open, onOpen }: { hidden: number; open: TablePage | "total" | undefined; onOpen: (page: TablePage, anchor: HTMLElement) => void }) {
  return (
    <span class="tb-foot-end">
      {hidden > 0 && <button type="button" class="tb-foot-more" aria-haspopup="dialog" aria-expanded={open === "columns"} onClick={(e) => onOpen("columns", e.currentTarget)}><Icon name="eyeoff" size={13} />{many(hidden, "column")} hidden</button>}
      <button type="button" class="tb-foot-more tb-foot-layout" aria-haspopup="menu" aria-expanded={open === "menu"} aria-label="Layout of the table" title="Row height, columns, groups and colours" onClick={(e) => onOpen("menu", e.currentTarget)}><Icon name="sliders" size={13} /><span>Layout</span></button>
    </span>
  );
}

export interface TableMenuProps {
  sheet: Sheet; rows: readonly number[]; page: TablePage; anchor: HTMLElement; layout: GridLayout; onLayout: (change: Partial<GridLayout>, said?: string) => void;
  /** The keys of every group, while the rows are grouped. */
  groups: readonly string[] | undefined;
  onFit: () => void; onClose: () => void;
}
const EMPTY: Record<keyof GridLayout, undefined> = { shown: undefined, freeze: undefined, height: undefined, totals: undefined, rules: undefined, groups: undefined, shut: undefined };

export function TableMenu({ sheet, page: first, anchor, layout, onLayout, groups, onFit, onClose }: TableMenuProps) {
  const [page, setPage] = useState(first), at = usePlace(anchor), width = usePanelWidth(page === "rules" ? 344 : 288), wide = sheet.columns.length;
  const then = (fn: () => void) => () => { onClose(); fn(); }, set = (change: Partial<GridLayout>, said?: string) => then(() => onLayout(change, said));
  const place = { x: at.x, y: at.y, up: at.up, width, onClose };
  if (page === "rules") return <Popover key="rules" {...place} role="dialog" label="Colour rules"><ColourRules sheet={sheet} layout={layout} onLayout={onLayout} /></Popover>;
  if (page === "columns") return <Popover key="columns" {...place} role="dialog" label="Columns"><ColumnTicks sheet={sheet} layout={layout} onLayout={onLayout} /></Popover>;
  if (page === "groups") return <Popover key="groups" {...place} label="Group the rows"><GroupChoices sheet={sheet} layout={layout} onPick={(by) => { onClose(); onLayout({ groups: by, shut: undefined }); }} /></Popover>;
  const hidden = hiddenOf(wide, layout).length, on = layout.groups?.length ?? 0, colours = layout.rules?.length ?? 0, any = Object.values(layout).some((v) => v !== undefined);
  const closed = (layout.shut?.length ?? 0) > 0;
  // Of very many closed groups the app keeps the last ones (gridLook.ts), so the outer ones, which hide all the others, come last.
  return (
    <Popover key="menu" {...place} width={Math.min(width, 268)} label="Layout of the table">
      <MenuItem icon={layout.height === "compact" ? "check" : undefined} onClick={set({ height: "compact" })}>Low rows</MenuItem>
      <MenuItem icon={layout.height ? undefined : "check"} onClick={set({ height: undefined })}>Usual rows</MenuItem>
      <MenuItem icon={layout.height === "tall" ? "check" : undefined} onClick={set({ height: "tall" })}>Tall rows, long text wraps</MenuItem>
      <MenuSep />
      <MenuItem icon="columns" sub={hidden ? `${hidden} hidden` : undefined} onClick={() => setPage("columns")}>Columns…</MenuItem>
      <MenuItem icon="fit" onClick={then(onFit)}>Fit every column</MenuItem>
      <MenuItem icon="layers" sub={on ? sheet.columns[layout.groups?.[0] ?? -1]?.name : undefined} onClick={() => setPage("groups")}>Group rows…</MenuItem>
      {groups && <MenuItem icon={closed ? "down" : "right"} onClick={set({ shut: closed ? undefined : [...groups].sort((a, b) => +b.includes("\u0001") - +a.includes("\u0001")) })}>{closed ? "Open every group" : "Close every group"}</MenuItem>}
      <MenuItem icon="tag" sub={colours ? String(colours) : undefined} onClick={() => setPage("rules")}>Colour rules…</MenuItem>
      {any && <><MenuSep /><MenuItem icon="refresh" onClick={set(EMPTY, "The table is plain again")}>Back to the plain table</MenuItem></>}
    </Popover>
  );
}

/** Which columns are on screen: a tick for each. The last one cannot go. */
function ColumnTicks({ sheet, layout, onLayout }: { sheet: Sheet; layout: GridLayout; onLayout: (change: Partial<GridLayout>, said?: string) => void }) {
  const wide = sheet.columns.length, list = listOf(wide, layout), hidden = hiddenOf(wide, layout), [words, setWords] = useState("");
  const every = [...list, ...hidden].filter((c) => (sheet.columns[c]?.name ?? "").toLowerCase().includes(words.trim().toLowerCase()));
  return (
    <div class="tb-panel">
      <div class="tb-panel-title">Columns on screen. The file keeps every one.</div>
      {wide > 10 && <input class="inp tb-find-col" type="text" value={words} placeholder="Find a column" aria-label="Find a column" spellcheck={false} autocomplete="off" onInput={(e) => setWords(e.currentTarget.value)} />}
      <div class="tb-list">
        {every.map((c) => { const col = sheet.columns[c], on = list.includes(c); return (
          <div key={c} class="tb-col-tick"><Checkbox checked={on} disabled={on && list.length === 1} onChange={(v) => onLayout({ shown: v ? broughtBack(wide, layout, [c]) : list.filter((x) => x !== c) })} label={<span class="tb-col-name">{col && <KindMark kind={col.kind} />}<span>{col?.name}</span></span>} /></div>
        ); })}
        {!every.length && <p class="tb-hush">No column is called that.</p>}
      </div>
      {hidden.length > 0 && <div class="tb-panel-foot"><Button size="sm" kind="ghost" onClick={() => onLayout({ shown: broughtBack(wide, layout, hidden) })}>Show all {wide.toLocaleString("en-US")} columns</Button></div>}
    </div>
  );
}

function GroupChoices({ sheet, layout, onPick }: { sheet: Sheet; layout: GridLayout; onPick: (by: number[] | undefined) => void }) {
  const now = (layout.groups ?? []).filter((c) => sheet.columns[c]), { good } = groupersOf(sheet), more = now.length > 0 && now.length < MOST_GROUPS;
  const some = good.filter((c) => !now.includes(c)).slice(0, now.length ? 7 : 9);
  const row = (c: number, go: () => void, words?: ComponentChildren) => { const col = sheet.columns[c]; return col && <button key={c} type="button" role="menuitem" class="mi tb-opt" onClick={go}><KindMark kind={col.kind} /><span class="t">{words ?? col.name}</span></button>; };
  return <>
    {now.length > 0 && <MenuItem icon="x" onClick={() => onPick(undefined)}>Do not group the rows</MenuItem>}
    {now.length > 0 && now.map((c, i) => <MenuItem key={`on${c}`} icon="check" sub={now.length > 1 ? (i ? "inside it" : "first") : undefined} onClick={() => onPick(now.length > 1 ? now.filter((x) => x !== c) : undefined)}>{sheet.columns[c]?.name}</MenuItem>)}
    {now.length > 0 && some.length > 0 && <MenuSep />}
    {some.map((c) => row(c, () => onPick(more ? [...now, c] : [c]), more ? <>Then by {sheet.columns[c]?.name}</> : undefined))}
    {!some.length && !now.length && <p class="tb-hush">No column here puts rows together: every value stands alone.</p>}
  </>;
}
