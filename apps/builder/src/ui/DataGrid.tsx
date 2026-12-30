// biome-ignore-all lint/a11y/useSemanticElements: a table that draws only some of its rows is a grid by its roles, not a <table>
// biome-ignore-all lint/a11y/useFocusableInteractive: the grid has the focus and names the cell the keys are on (aria-activedescendant)
// The table in Saved data (ui/DataView.tsx): a grid of typed cells that draws only the rows near what is in sight, so 5,000 of them
// scroll as 50 do. One tab stop: arrows move, Enter changes the value in place, Space ticks, and a record opens from its row.
import { Icon, rowRange } from "@mini/kit";
import { useCallback, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AppRecord, TableField, TableSpec } from "../core/app/records";
import { type Bulk, label, nameOf, titled, tools } from "../core/savedData";
import { CellBox, MENU_MOST, type Named, type Typed, Value } from "./DataCell";

const HEAD = 34;
const PICK = 68;
const wide = (t: TableSpec, f: TableField) => (f.name === t.title ? 220 : f.type === "yesno" ? 96 : f.type === "number" ? 116 : f.type === "date" ? 130 : f.type === "datetime" ? 180 : f.type === "choice" ? 136 : f.type === "long" ? 240 : 176);
/** What names a record first, then the rest as the app has them. */
export const fieldsOf = (t: TableSpec) => [...t.fields.filter((f) => f.name === t.title), ...t.fields.filter((f) => f.name !== t.title)];

export function DataGrid({ t, rows, bulk, named, ticked, onTicked, sort, onSort, open, onOpen, onKeep, onDelete, locked }: {
  t: TableSpec; rows: AppRecord[]; bulk: Bulk; named: Named;
  ticked: ReadonlySet<string>; onTicked: (ids: ReadonlySet<string>) => void;
  sort: { field: string; down: boolean } | null; onSort: (field: string) => void;
  /** The record whose page is open beside it. */
  open?: string; onOpen: (id: string) => void;
  /** Keeps a value typed in place. Answers with what is wrong with it, or "". */
  onKeep: (r: AppRecord, f: TableField, v: Typed) => Promise<string>;
  onDelete: () => void;
  /** They can be looked at only. */
  locked?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState({ top: 0, height: 600 });
  const [at, setAt] = useState<{ row: number; col: number }>({ row: 0, col: 0 });
  const [edit, setEdit] = useState<{ id: string; col: number } | null>(null);
  const [focused, setFocused] = useState(false);
  const last = useRef(0), shift = useRef(false);
  const fields = fieldsOf(t);
  const high = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches ? 46 : 40;
  const cols = `${PICK}px ${fields.map((f) => `minmax(${wide(t, f)}px, ${wide(t, f)}fr)`).join(" ")}`;
  const least = PICK + fields.reduce((n, f) => n + wide(t, f), 0);

  const look = useCallback(() => { const b = box.current; if (b) setSeen((s) => (Math.abs(s.top - b.scrollTop) < 1 && s.height === b.clientHeight ? s : { top: b.scrollTop, height: b.clientHeight || 600 })); }, []);
  useLayoutEffect(() => {
    look();
    const r = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(look);
    if (box.current) r?.observe(box.current);
    return () => r?.disconnect();
  }, []);
  const row = Math.min(at.row, Math.max(0, rows.length - 1));
  const [from, to] = rowRange(rows.length, high, Math.max(0, seen.top - HEAD), seen.height);

  const show = (r: number, c: number) => {
    const b = box.current;
    if (!b) return;
    const top = r * high;
    if (top < b.scrollTop) b.scrollTop = top;
    else if (top + high + HEAD > b.scrollTop + b.clientHeight) b.scrollTop = top + high + HEAD - b.clientHeight;
    const heads = b.querySelectorAll<HTMLElement>(".bd-dv-head > [role=columnheader]"), cell = heads[c + 1];
    // The name stays in sight beside the ticks where there is room (DataView.css): a cell is in sight when it is right of both.
    const held = PICK + (heads[1] && getComputedStyle(heads[1]).position === "sticky" ? heads[1].offsetWidth : 0);
    if (cell && c > 0) {
      const l = cell.offsetLeft, w = cell.offsetWidth;
      if (l - held < b.scrollLeft) b.scrollLeft = Math.max(0, l - held);
      else if (l + w > b.scrollLeft + b.clientWidth) b.scrollLeft = l + w - b.clientWidth;
    } else if (c === 0) b.scrollLeft = 0;
  };
  const go = (r: number, c: number) => {
    const next = { row: Math.max(0, Math.min(rows.length - 1, r)), col: Math.max(0, Math.min(fields.length - 1, c)) };
    setAt(next);
    show(next.row, next.col);
  };
  const begin = (r: number, c: number) => {
    const rec = rows[r], f = fields[c];
    if (!rec || !f) return;
    if (locked || f.works || f.type === "file" || f.type === "record" || f.type === "long" || f.type === "list" || (f.type === "link" && named(f.table ?? "").length > MENU_MOST)) { onOpen(rec.id); return; }
    if (f.type === "yesno") { void onKeep(rec, f, rec[f.name] !== true); return; }
    setEdit({ id: rec.id, col: c });
  };
  const leave = (away = false) => { setEdit(null); if (!away) box.current?.focus({ preventScroll: true }); };
  const tick = (r: number, range = false) => {
    const next = new Set(ticked), id = rows[r]?.id;
    if (!id) return;
    const on = !next.has(id);
    const [a, b] = range ? [Math.min(last.current, r), Math.max(last.current, r)] : [r, r];
    for (let i = a; i <= b; i++) { const x = rows[i]?.id; if (x) { if (on) next.add(x); else next.delete(x); } }
    last.current = r;
    onTicked(next);
  };
  const all = rows.length > 0 && rows.every((r) => ticked.has(r.id));
  const some = !all && rows.some((r) => ticked.has(r.id));
  const tickAll = () => {
    const next = new Set(ticked);
    for (const r of rows) if (all) next.delete(r.id); else next.add(r.id);
    onTicked(next);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.target !== box.current || rows.length === 0) return;
    const page = Math.max(1, Math.floor((seen.height - HEAD) / high) - 1);
    const mod = e.metaKey || e.ctrlKey;
    const move: Record<string, [number, number]> = {
      ArrowDown: [mod ? rows.length : row + 1, at.col], ArrowUp: [mod ? 0 : row - 1, at.col], ArrowRight: [row, at.col + 1], ArrowLeft: [row, at.col - 1],
      PageDown: [row + page, at.col], PageUp: [row - page, at.col], Home: [mod ? 0 : row, 0], End: [mod ? rows.length : row, fields.length - 1],
    };
    const to_ = move[e.key];
    if (to_) { e.preventDefault(); go(...to_); }
    else if (e.key === "Enter" && e.shiftKey) { e.preventDefault(); const r = rows[row]; if (r) onOpen(r.id); }
    else if (e.key === "Enter" || e.key === "F2") { e.preventDefault(); begin(row, at.col); }
    else if (e.key === " " && !locked) { e.preventDefault(); tick(row, e.shiftKey); }
    else if (mod && e.key.toLowerCase() === "a" && !locked) { e.preventDefault(); tickAll(); }
    else if (e.key === "Escape" && ticked.size > 0) { e.preventDefault(); e.stopPropagation(); onTicked(new Set()); }
    else if ((e.key === "Delete" || e.key === "Backspace") && ticked.size > 0 && !locked) { e.preventDefault(); onDelete(); }
  };

  return (
    <div ref={box} class="bd-dv-grid" role="grid" tabIndex={0} aria-label={`${titled(t.many)}. Enter changes a value, Shift and Enter opens the whole ${t.one}${locked ? "" : ", Space ticks it"}.`}
      aria-rowcount={rows.length + 1} aria-colcount={fields.length + 1} aria-multiselectable={!locked} aria-activedescendant={rows.length && row >= from && row < to ? `bd-dv-${row}-${at.col}` : undefined}
      onScroll={look} onKeyDown={keys} onFocus={(e) => setFocused(e.target === box.current)} onBlur={() => setFocused(false)} style={{ "--dv-cols": cols, "--dv-row": `${high}px`, "--dv-least": `${least}px` }}>
      <div class="bd-dv-line bd-dv-head" role="row" aria-rowindex={1}>
        <span role="columnheader" class="bd-dv-pick">
          {!locked && <input type="checkbox" class="bd-dv-check" aria-label={all ? `Untick all ${t.many} in the list` : `Tick all ${t.many} in the list`} checked={all} ref={(el) => { if (el) el.indeterminate = some; }} onChange={tickAll} />}
        </span>
        {fields.map((f) => {
          const on = sort?.field === f.name;
          return (
            <span key={f.name} role="columnheader" data-name={f === fields[0] ? "" : undefined} aria-sort={on ? (sort?.down ? "descending" : "ascending") : undefined} data-num={f.type === "number" ? "" : undefined}>
              <button type="button" class="bd-dv-sort" onClick={() => onSort(f.name)} title={f.works ? `${label(f)}: worked out from other fields` : `Sort by ${label(f).toLowerCase()}`}>
                <span class="ell">{label(f)}</span>{on && <Icon name={sort?.down ? "down" : "up"} size={11} />}
              </button>
            </span>
          );
        })}
      </div>
      <div class="bd-dv-rows" style={{ height: `${rows.length * high}px` }}>
        {rows.slice(from, to).map((r, i) => {
          const n = from + i, name = nameOf(t, r);
          return (
            <div key={r.id} class="bd-dv-line" role="row" aria-rowindex={n + 2} aria-selected={ticked.has(r.id)} data-open={open === r.id ? "" : undefined} style={{ transform: `translateY(${n * high}px)` }}>
              <span role="gridcell" class="bd-dv-pick">
                {!locked && <input type="checkbox" class="bd-dv-check" tabIndex={-1} aria-label={`Tick ${name}`} checked={ticked.has(r.id)} onClick={(e) => { shift.current = e.shiftKey; }} onChange={() => tick(n, shift.current)} />}
                <button type="button" class="bd-dv-open" tabIndex={-1} aria-label={`Open ${name}`} title="Open" onClick={() => onOpen(r.id)}><Icon name="sidepanel" size={14} /></button>
              </span>
              {fields.map((f, c) => {
                const here = row === n && at.col === c;
                const editing = edit?.id === r.id && edit.col === c;
                return (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: the grid itself has the keys (aria-activedescendant)
                  <span key={f.name} id={`bd-dv-${n}-${c}`} role="gridcell" data-num={f.type === "number" ? "" : undefined} data-at={here && focused ? "" : undefined} data-name={c === 0 ? "" : undefined} aria-readonly={locked || f.works ? true : undefined}
                    onClick={(e) => {
                      if (editing) return;
                      // The square of a yes or no is its own switch. Anything else is picked first, and changed with the next press.
                      const square = f.type === "yesno" && (e.target as HTMLElement).closest(".bd-dv-tick");
                      if ((square && !locked) || (here && focused)) begin(n, c);
                      else box.current?.focus({ preventScroll: true });
                      setAt({ row: n, col: c });
                    }}
                    onDblClick={() => { if (!editing && f.type !== "yesno") begin(n, c); }}>
                    {editing ? (
                      <CellBox t={t} f={f} r={r} named={named} onLeave={leave}
                        onKeep={async (v, then) => {
                          const wrong = await onKeep(r, f, v);
                          if (wrong) return wrong;
                          leave(then === "away");
                          if (then === "down") go(n + 1, c);
                          if (then === "next") go(n, c + 1);
                          return "";
                        }} />
                    ) : <><Value t={t} f={f} r={r} bulk={bulk} />{c === 0 && tools.old(r) && <span class="muted small bd-dv-old">Archived</span>}</>}
                  </span>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
