// The line over the table: how it is grouped, what it is sorted by and which columns it has. Three controls, each named by what is on.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { Button, Checkbox, IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import { MOST_SORTS, TITLE, canGroup, stepColumn, type GridColumn, type TableSetup } from "./tableSetup";
import type { Sort } from "./table";

type Menu = "group" | "sort" | "cols";
const PANEL: Record<Menu, number> = { group: 230, sort: 320, cols: 290 };

/** Which way round a sort goes, in words that fit what is in the column. */
export function sortWords(c: GridColumn | undefined, dir: Sort["dir"]): string {
  const up = dir === "asc", kind = c?.type === "field" ? c.def?.type : c?.type;
  if (kind === "number") return up ? "Low to high" : "High to low";
  if (kind === "due" || kind === "date") return up ? "Earliest first" : "Latest first";
  if (kind === "column" || kind === "select") return up ? "First to last" : "Last to first";
  if (kind === "checkbox") return up ? "No, then yes" : "Yes, then no";
  return up ? "A to Z" : "Z to A";
}

export function TableBar({ all, shown, sorts, setup, slim, saving, count, foldable, onSetup, onSorts, onFold }: {
  /** Every column there is after the title, and the ones in the table. */
  all: readonly GridColumn[]; shown: readonly GridColumn[]; sorts: readonly Sort[]; setup: TableSetup;
  /** The pane has no room for columns: they are not offered. */ slim: boolean;
  /** Tasks being saved. */ saving: number; count: string;
  /** Whether there are open groups, and folded ones. */ foldable: { open: boolean; folded: boolean };
  onSetup: (part: Partial<TableSetup>) => void; onSorts: (sorts: Sort[]) => void; onFold: (all: boolean) => void;
}) {
  const [menu, setMenu] = useState<{ which: Menu; x: number; y: number } | null>(null);
  const close = () => setMenu(null), then = (what: () => void) => () => { close(); what(); };
  const colOf = (k: string) => (k === "title" ? TITLE : all.find((c) => c.key === k)), named = (k: string) => colOf(k)?.name ?? "a field";
  const opener = (which: Menu, icon: string, on: boolean, words: ComponentChildren, title: string) => (
    <Button size="sm" kind={on ? undefined : "ghost"} icon={icon} title={title} haspopup={which === "group" ? "menu" : "dialog"} expanded={menu?.which === which} onClick={(e) => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setMenu((m) => (m?.which === which ? null : { which, x: Math.max(8, Math.min(r.left, innerWidth - PANEL[which] - 8)), y: r.bottom + 4 }));
    }}>{words}</Button>
  );
  const group = setup.group && all.some((c) => c.key === setup.group && canGroup(c)) ? setup.group : "", [first, ...more] = sorts;
  const free = [TITLE, ...all].filter((c) => !sorts.some((s) => s.key === c.key));
  const cols = shown.map((c) => c.key), off = all.filter((c) => !cols.includes(c.key));
  return (
    // biome-ignore lint/a11y/useSemanticElements: three menus over a table, not fields of a form
    <div class="tv-bar" role="group" aria-label="Table options">
      {opener("group", "layers", !!group, group ? `Grouped by ${named(group)}` : "Group", "Put the tasks in groups you can fold")}
      {opener("sort", "sliders", !!first, first ? `Sorted by ${named(first.key)}${more.length ? ` and ${more.length} more` : ""}` : "Sort", "Choose what the tasks are sorted by")}
      {!slim && opener("cols", "columns", false, "Columns", "Choose the columns and their order")}
      <span class="grow" />
      {saving > 0 ? <span class="muted" role="status">Saving…</span> : <span class="muted num">{count}</span>}
      {menu?.which === "group" && <Popover x={menu.x} y={menu.y} width={PANEL.group} label="Group by" onClose={close}>
        <MenuItem check={!group} onClick={then(() => onSetup({ group: undefined, folded: undefined }))}>No groups</MenuItem>
        {all.filter(canGroup).map((c) => <MenuItem key={c.key} check={c.key === group} onClick={then(() => onSetup({ group: c.key, folded: undefined }))}>{c.name}</MenuItem>)}
        {group && <><MenuSep />
          {foldable.open && <MenuItem icon="up" onClick={then(() => onFold(true))}>Fold all groups</MenuItem>}
          {foldable.folded && <MenuItem icon="down" onClick={then(() => onFold(false))}>Open all groups</MenuItem>}</>}
      </Popover>}
      {menu?.which === "sort" && <Popover x={menu.x} y={menu.y} width={PANEL.sort} label="Sort" role="dialog" modal onClose={close}>
        <div class="tv-panel">
          {sorts.length === 0 && <p class="muted">Tasks are in the board’s own order.</p>}
          {sorts.length > 0 && <ol class="tv-sorts">{sorts.map((s, i) => (
            <li key={s.key}>
              <span class="tv-sorts-n">{i ? "then" : "by"}</span>
              <span class="grow ell">{named(s.key)}</span>
              <Button size="sm" kind="ghost" label={`${named(s.key)}, ${sortWords(colOf(s.key), s.dir)}. Press to turn it round`} icon={s.dir === "asc" ? "up" : "down"} onClick={() => onSorts(sorts.map((x) => (x === s ? { key: s.key, dir: s.dir === "asc" ? "desc" : "asc" } : x)))}>{sortWords(colOf(s.key), s.dir)}</Button>
              <IconButton icon="x" size={12} label={`Stop sorting by ${named(s.key)}`} onClick={() => onSorts(sorts.filter((x) => x !== s))} />
            </li>))}</ol>}
          {sorts.length < MOST_SORTS && <select class="inp sm" aria-label={sorts.length ? "Then sort by" : "Sort by"} value="" onChange={(e) => { const k = e.currentTarget.value; e.currentTarget.value = ""; if (k) onSorts([...sorts, { key: k, dir: "asc" }]); }}>
            <option value="">{sorts.length ? "Then by…" : "Sort by…"}</option>
            {free.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
          </select>}
        </div>
      </Popover>}
      {menu?.which === "cols" && <Popover x={menu.x} y={menu.y} width={PANEL.cols} label="Columns" role="dialog" modal ownPlace onClose={close}>
        <div class="tv-panel">
          <ul class="tv-cols" aria-label="Columns in the table">
            {shown.map((c, i) => <li key={c.key}>
              <Checkbox checked label={c.name} onChange={() => onSetup({ cols: cols.filter((k) => k !== c.key) })} />
              <span class="grow" />
              <IconButton icon="up" size={12} label={`Move ${c.name} earlier`} disabled={i === 0} onClick={() => onSetup({ cols: stepColumn(cols, c.key, -1) })} />
              <IconButton icon="down" size={12} label={`Move ${c.name} later`} disabled={i === shown.length - 1} onClick={() => onSetup({ cols: stepColumn(cols, c.key, 1) })} />
            </li>)}
            {off.map((c) => <li key={c.key}><Checkbox checked={false} label={c.name} onChange={() => onSetup({ cols: [...cols, c.key] })} /></li>)}
          </ul>
          {(setup.cols || setup.widths) && <Button size="sm" kind="ghost" onClick={() => onSetup({ cols: undefined, widths: undefined })}>Back to the usual columns</Button>}
        </div>
      </Popover>}
    </div>
  );
}
