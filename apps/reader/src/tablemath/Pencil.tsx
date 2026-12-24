// Work with a table on the page (Labs, `labsTableMath`): rest on a column of figures, or bring the keyboard to it, and its total is
// pencilled under its last figure, in the page itself. Drag down over part of the column, or hold Shift with the arrow keys, and
// only those cells are added up. A press on the figure turns it to the average, the highest, the lowest and how many. The whole
// sheet is laid out as the page is meant to be seen and then turned with it, so it follows zoom and the page's own turn.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, MenuItem, Popover } from "@mini/kit";
import type { Rotation } from "../core";
import type { PageTable } from "../labs/tableReader";
import { turnBox } from "../labs/tables";
import type { LabsApi } from "../labs/useReaderLabs";
import type { PageBox } from "../view/layout";
import { columnName, nextOp, numberColumns, opFor, pencil, spoken, type NumberColumn, type Op, type Range } from "./columns";
import { InTables, useOpen, WAITING, willSave } from "./OpenInTables";
import { placeColumn, rowAt, runs, sheetStyle, straighten, within, type ColumnPlace } from "./place";
import "./tablemath.css";

/** How long the pointer rests before anything is pencilled, and how long it may be away before that goes. */
const REST_MS = 120, AWAY_MS = 350;
/** A finger's press that lasts no longer than this, and moves no further, is a tap. */
const TAP_MS = 500, TAP_PX = 8;
/** The figure is written about as large as the column's own, within what can be read. */
const SMALLEST = 11, LARGEST = 44, NOTE_SMALLEST = 10;
/** Room the two small buttons need beside the figure. */
const DO_WIDTH = 60;
/** Room the tiny line may need to the left of the column's right edge; with less it runs to the right instead. */
const NOTE_WIDTH = 240;

interface Col { id: string; table: PageTable; c: NumberColumn; place: ColumnPlace }
type Hold = "point" | "keys" | "press";
interface At { id: string; hold: Hold; range: Range | null }

export function Pencil({ api, tables, box, rotation, label }: { api: LabsApi; tables: PageTable[]; box: PageBox; rotation: Rotation; label: string }) {
  const cols = useMemo(() => tables.map((t) => numberColumns(t).flatMap((c): Col[] => { const place = placeColumn(c, t.spots); return place ? [{ id: `${t.id}:${c.at}`, table: t, c, place }] : []; })), [tables]);
  const flat = useMemo(() => cols.flat(), [cols]);
  const [at, setAt] = useState<At | null>(null), [op, setOp] = useState<Op>("total"), [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const root = useRef<HTMLDivElement>(null), more = useRef<HTMLButtonElement>(null);
  const now = useRef({ at, flat, box, rotation, menu });
  now.current = { at, flat, box, rotation, menu };
  // Another PDF, or the same page read again: nothing of the old one stays.
  useEffect(() => { setAt(null); setMenu(null); }, [flat]);

  useEffect(() => {
    const pages = root.current?.closest<HTMLElement>(".pages");
    if (!pages || !flat.length) return;
    let rest: ReturnType<typeof setTimeout> | undefined, away: ReturnType<typeof setTimeout> | undefined, waiting = "";
    let drag: { col: Col; from: number; adding: boolean; id: number } | null = null, tap: { col: Col | null; x: number; y: number; t: number } | null = null;
    const point = (e: PointerEvent) => {
      const r = root.current?.getBoundingClientRect();
      if (!r || !(r.width > 0) || !(r.height > 0)) return null;
      const p = straighten((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, now.current.rotation), turned = now.current.rotation % 180 !== 0;
      return { ...p, wide: turned ? r.width / r.height : r.height / r.width };
    };
    /** A column of single digits is a thin thing to point at: as far beside it as its figures are high still counts. */
    const reach = (c: Col, p: { wide: number }) => c.place.tall * p.wide;
    const colAt = (e: PointerEvent): { col: Col; row: number } | null => {
      const p = point(e), away = (c: Col) => (p ? Math.max(c.place.x0 - p.x, p.x - c.place.x1) : 0);
      const [col] = p ? now.current.flat.filter((c) => within(c.place, p.x, p.y, reach(c, p))).sort((a, b) => away(a) - away(b)) : [];
      return p && col ? { col, row: rowAt(col.place, p.y) } : null;
    };
    const mine = (e: Event) => e.target instanceof Element && !!e.target.closest(".tm-pencil") && !!root.current?.contains(e.target);
    const stay = () => { clearTimeout(away); away = undefined; };
    const leave = () => {
      clearTimeout(rest); waiting = "";
      if (away || now.current.at?.hold !== "point" || now.current.menu) return;
      away = setTimeout(() => { away = undefined; if (now.current.at?.hold === "point" && !now.current.menu) setAt(null); }, AWAY_MS);
    };
    const show = (col: Col) => {
      clearTimeout(rest);
      if (now.current.at) { setAt({ id: col.id, hold: "point", range: null }); return; }
      waiting = col.id;
      rest = setTimeout(() => { if (!now.current.at) setAt({ id: col.id, hold: "point", range: null }); }, REST_MS);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      if (drag && e.pointerId === drag.id) {
        const p = e.buttons & 1 ? point(e) : null;
        if (!p) { end(); return; }
        const row = rowAt(drag.col.place, p.y), on = within(drag.col.place, p.x, p.y, reach(drag.col, p));
        // Down the column is adding up; a drag inside one cell, or away to the side, selects words as anywhere on the page.
        if (!drag.adding && !on) { drag = null; return; }
        if (!drag.adding && row === drag.from) return;
        drag.adding = true;
        pages.dataset.adding = "";
        document.getSelection()?.removeAllRanges();
        setAt({ id: drag.col.id, hold: "press", range: { from: drag.from, to: row } });
        return;
      }
      if (e.buttons || mine(e)) { if (mine(e)) stay(); return; }
      if (now.current.at && now.current.at.hold !== "point") return;
      const hit = colAt(e);
      if (!hit) { leave(); return; }
      stay();
      if (now.current.at?.id !== hit.col.id && waiting !== hit.col.id) show(hit.col);
    };
    const down = (e: PointerEvent) => {
      if (mine(e)) return;
      const hit = e.target instanceof Element && e.target.closest("a, button, input") ? null : colAt(e);
      if (e.pointerType === "touch") { tap = { col: hit?.col ?? null, x: e.clientX, y: e.clientY, t: e.timeStamp }; return; }
      // What was chosen stays until the next press somewhere else.
      if (now.current.at?.hold === "press") setAt(null);
      if (e.button === 0 && !e.shiftKey && hit && pages.dataset.tool !== "hand") {
        drag = { col: hit.col, from: hit.row, adding: false, id: e.pointerId };
        window.addEventListener("pointerup", end, true);
        window.addEventListener("pointercancel", end, true);
      }
    };
    const end = () => {
      if (drag?.adding) document.getSelection()?.removeAllRanges();
      drag = null;
      delete pages.dataset.adding;
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
    };
    const up = (e: PointerEvent) => {
      if (e.pointerType !== "touch" || !tap) return;
      const { col, x, y, t } = tap;
      tap = null;
      if (e.timeStamp - t > TAP_MS || Math.hypot(e.clientX - x, e.clientY - y) > TAP_PX) return;
      setAt(col && now.current.at?.id !== col.id ? { id: col.id, hold: "press", range: null } : null);
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && now.current.at?.hold === "press" && !now.current.menu) setAt(null); };
    pages.addEventListener("pointermove", move, { passive: true });
    pages.addEventListener("pointerdown", down);
    pages.addEventListener("pointerup", up);
    pages.addEventListener("pointerleave", leave);
    window.addEventListener("keydown", key);
    return () => {
      end();
      clearTimeout(rest); clearTimeout(away);
      pages.removeEventListener("pointermove", move);
      pages.removeEventListener("pointerdown", down);
      pages.removeEventListener("pointerup", up);
      pages.removeEventListener("pointerleave", leave);
      window.removeEventListener("keydown", key);
    };
  }, [flat]);

  const shown = at && flat.find((c) => c.id === at.id) || null, said = shown && pencil(shown.c, op, at?.range);
  /** Change it from the keyboard or by a press, and tell a screen reader what it says now. */
  const say = (col: Col, next: Op, range: Range | null) => api.deps.say(spoken(col.c, pencil(col.c, next, range)));
  const turn = (col: Col) => { const next = nextOp(col.c, opFor(col.c, op)); setOp(next); say(col, next, at?.range ?? null); };
  const choose = (col: Col, range: Range | null) => { setAt({ id: col.id, hold: "keys", range }); say(col, op, range); };
  const onKey = (e: KeyboardEvent, col: Col, row: Col[]) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    const rows = col.place.bands.map((b) => b.row), range = at?.id === col.id ? at.range : null, end = rows.length - 1;
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0, side = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (step) {
      const here = range ? rows.indexOf(range.to) + step : step > 0 ? 0 : end, to = rows[Math.min(end, Math.max(0, here))] as number;
      choose(col, { from: e.shiftKey && range ? range.from : to, to });
    } else if (side && !e.shiftKey) {
      const next = row[row.indexOf(col) + side];
      if (next) root.current?.querySelector<HTMLElement>(`[data-col="${next.id}"]`)?.focus({ preventScroll: true });
    } else if (e.key === "Escape" && range) choose(col, null);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const openMenu = () => { const r = more.current?.getBoundingClientRect(); if (r) setMenu({ x: Math.max(8, Math.min(r.left, window.innerWidth - 288)), y: r.bottom + 4 }); };
  // The menu hands the keyboard back to its button, so the pencil stays while that has it, wherever the pointer is.
  const closeMenu = () => { setMenu(null); setAt((a) => a && { ...a, hold: "keys" }); more.current?.focus({ preventScroll: true }); };

  const sideways = rotation % 180 !== 0, high = sideways ? box.w : box.h, across = sideways ? box.h : box.w;
  const size = Math.min(LARGEST, Math.max(SMALLEST, ((shown?.place.tall ?? 0) * high) / 1.25));
  return (
    <>
      <div ref={root} class="tm-frame">
        <div class="tm-sheet" data-turned={rotation || undefined} style={sheetStyle(box.w, box.h, rotation)}
          onFocusOut={(e) => { const to = e.relatedTarget; if (!menu && at?.hold === "keys" && to instanceof Element && !e.currentTarget.contains(to) && !to.closest("[role=dialog]")) setAt(null); }}>
          {shown && said && <Shade col={shown} rows={said.rows} />}
          {cols.map((row, i) => row.length > 0 && (
            // biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form; these are columns of a table on the page
            <div key={row[0]?.table.id} role="group" aria-label={`Columns of figures in ${tables.length > 1 ? `table ${tables[i]?.nth}` : "the table"} on page ${label}`}>
              {row.map((col, k) => (
                <button key={col.id} type="button" class="tm-col" data-col={col.id} tabIndex={(shown?.table === col.table ? shown.id === col.id : k === 0) ? 0 : -1}
                  aria-label={spoken(col.c, pencil(col.c, op, at?.id === col.id ? at.range : null))} aria-description="Arrow keys choose cells, Shift adds more. Enter shows the average and more."
                  style={boxOf(col.place)} onFocus={() => { if (at?.id !== col.id) setAt({ id: col.id, hold: "keys", range: null }); }} onKeyDown={(e) => onKey(e, col, row)} onClick={() => turn(col)} />
              ))}
              {shown && said && shown.table.id === row[0]?.table.id && (
                <div class="tm-under" style={{ left: `${shown.place.x0 * 100}%`, width: `${(shown.place.x1 - shown.place.x0) * 100}%`, top: `${shown.place.bands[0] ? shown.place.bands[0].top * 100 : 0}%`,
                  "--tm-size": `${size.toFixed(1)}px`, "--tm-note": `${Math.max(NOTE_SMALLEST, size * 0.72).toFixed(1)}px`, "--tm-rows": `${((shown.place.under - (shown.place.bands[0]?.top ?? 0)) * high).toFixed(1)}px` } as never}>
                  {/* biome-ignore lint/a11y/noStaticElementInteractions: only keeps a mouse press on its buttons from taking the focus out of the page */}
                  <div class="tm-pencil" data-side={(1 - shown.place.x1) * across < DO_WIDTH ? "left" : undefined} data-from={shown.place.x1 * across < NOTE_WIDTH ? "start" : undefined} onMouseDown={(e) => e.preventDefault()}>
                    {said.figure ? <button type="button" class="tm-figure" tabIndex={-1} title="Press for the average, the highest, the lowest and how many" aria-label={spoken(shown.c, said)} onClick={() => turn(shown)}>{said.figure}</button> : null}
                    <span class="tm-note">{said.note}</span>
                    <span class="tm-do">
                      {said.bare && <button type="button" aria-label={`Copy ${said.bare}`} title="Copy the figure" onClick={() => void copy(api, said.bare)}><Icon name="copy" size={13} /></button>}
                      <button ref={more} type="button" aria-label={`More for this table, ${columnName(shown.c)}`} title="More" aria-haspopup="menu" aria-expanded={!!menu} onClick={openMenu}><Icon name="more" size={13} /></button>
                    </span>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      {tables.map((t) => { const b = turnBox(t.box, rotation); return <div key={t.id} class="tm-mark" style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%` }}><InTables api={api} table={t} label={label} /></div>; })}
      {menu && shown && <TableMenu api={api} table={shown.table} label={label} at={menu} onClose={closeMenu} />}
    </>
  );
}

const boxOf = (p: ColumnPlace) => { const top = p.bands[0]?.top ?? 0; return { left: `${p.x0 * 100}%`, top: `${top * 100}%`, width: `${(p.x1 - p.x0) * 100}%`, height: `${((p.bands.at(-1)?.bottom ?? top) - top) * 100}%` }; };

/** The cells that count, softly shaded with one fine guide beside them, and a tick by the PDF's own total when it adds up. */
function Shade({ col: { c, place }, rows }: { col: Col; rows: readonly number[] }) {
  const read = new Set(rows.filter((r) => c.cells[r]?.is !== "text")), check = c.check, own = check && place.cell(check.row);
  return (
    <div aria-hidden="true">
      {runs(place, read).map((r, i) => <div key={i} class="tm-run" style={{ left: `${place.x0 * 100}%`, width: `${(place.x1 - place.x0) * 100}%`, top: `${r.top * 100}%`, height: `${(r.bottom - r.top) * 100}%` }} />)}
      {check && own && <div class="tm-own" data-off={check.off ? "" : undefined} style={{ left: `${own.x * 100}%`, width: `${own.w * 100}%`, top: `${own.y * 100}%`, height: `${own.h * 100}%` }}>
        {!check.off && <svg viewBox="0 0 12 12" role="presentation"><path d="M2 6.8 4.8 9.6 10.2 2.6" /></svg>}</div>}
    </div>
  );
}

async function copy(api: LabsApi, figure: string): Promise<void> {
  try { await navigator.clipboard.writeText(figure); api.deps.tell(`Copied ${figure}`); }
  catch { api.deps.problem("Could not copy. Allow Mini to use the clipboard, then try again."); }
}

function TableMenu({ api, table, label, at, onClose }: { api: LabsApi; table: PageTable; label: string; at: { x: number; y: number }; onClose(): void }) {
  const open = useOpen(api, table, label, true), { made, gone, step, name } = open, again = !!made && !gone;
  const toTables = async () => {
    onClose();
    const said = await open.press();
    if (said.text) (said.ok ? api.deps.tell : api.deps.problem)(said.text);
  };
  return (
    <Popover x={at.x} y={at.y} width={280} label="This table" onClose={onClose}>
      <MenuItem icon="copy" onClick={() => { onClose(); api.tables.show(table); }}>Look over the cells</MenuItem>
      {open.here && <MenuItem icon="grid" disabled={!!step || (!again && !name)} sub={step === "waiting" ? WAITING : step ? "Saving…" : again ? "The file made before" : name ? willSave(name) : "Finding a name…"} onClick={() => void toTables()}>{gone ? "Make it again in Tables" : "Open in Tables"}</MenuItem>}
    </Popover>
  );
}
