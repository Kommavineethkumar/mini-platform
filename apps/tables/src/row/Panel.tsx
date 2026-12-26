/** biome-ignore-all lint/a11y/noStaticElementInteractions: the panel hears the keys of the fields in it, which take the focus themselves */
// One row as a form, beside the table, or over all of it where the view is narrow. It goes through the rows as they stand on screen
// (Find, the conditions and the order are in `view.rows`, groups in `rows`) and hands every change to the desk. Which row it is, and that it stays the same
// one while others come and go, is useOpenRow.ts; what stands in a field is Fields.tsx.
import { formatShortcut, IconButton, MenuItem, MenuSep, personActed, Popover, SETTLE_SM, settle } from "@mini/kit";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Kept } from "../cells/kinds";
import { copyTable } from "../clipboard";
import type { Desk, SheetView } from "../desk";
import { guess } from "../views/calendar/months";
import { type FieldActs, grow, RowField } from "./Fields";
import { longOnes, rowAsText } from "./rowText";
import type { OpenRow } from "./useOpenRow";
import "./row.css";

const MENU = 224;
export interface RowPanelProps {
  desk: Desk; view: SheetView; at: OpenRow;
  /** The rows as they stand on screen, where that is not `view.rows`: a table in groups. */
  rows?: readonly number[];
  /** Where the row stands in the sheet now. */
  row: number;
  /** Another row in its place. The view behind it goes along. */
  onRow: (row: number) => void;
  /** Shows it in the table. Left out while that is what is behind it. */
  onTable?: () => void;
  onClose: () => void;
  /** How each column is drawn, by its place (cells/useCells.tsx). */
  kept: readonly (Kept | undefined)[];
  say: { toast: (text: string) => void; error: (text: string) => void };
}

export function RowPanel({ desk, view, at, row, rows = view.rows, onRow, onTable, onClose, kept, say }: RowPanelProps) {
  const { shown } = view, { file, sheet, id } = at, uid = useId(), canType = desk.canType(file);
  const root = useRef<HTMLElement>(null), body = useRef<HTMLDivElement>(null), [menu, setMenu] = useState<{ x: number; y: number }>(), [note, setNote] = useState<{ id: number; words: string }>();
  // Which column names a row does not change while one is being filled in.
  const names = JSON.stringify(shown.columns.map((c) => [c.name, c.kind])), title = useMemo(() => guess(shown, -1).title, [names]), long = useMemo(() => longOnes(shown), [names]);
  const place = useMemo(() => rows.indexOf(row), [rows, row]), was = useRef(place);
  if (place >= 0) was.current = place;
  /** Left out by Find or a condition by now, it is still here to be finished; the arrows go on from where it stood. */
  const before = rows[place >= 0 ? place - 1 : Math.min(was.current, rows.length) - 1], after = rows[place >= 0 ? place + 1 : was.current];
  const name = shown.columns[title] ? shown.text(row, title).trim() : "";

  // ---- changes ---------------------------------------------------------------------------------------------------
  const drafts = useRef<{ col: number; text: string } | null>(null);
  const keep = () => {
    const d = drafts.current, now = desk.view(), to = file.edits.placeOf(sheet, id);
    drafts.current = null;
    if (!d || !now || desk.front !== file || file.sheet !== sheet || to < 0) return;
    const said = now.shown.text(to, d.col), text = /\r\n/.test(said) ? d.text.replace(/\r?\n/g, "\r\n") : d.text;
    if (said !== text && said.replace(/\r\n/g, "\n") !== d.text) desk.type(to, d.col, text);
  };
  // Whatever closes the panel or puts another row in it, what was typed is kept first: these run with the row it was typed for.
  useEffect(() => { const mine = keep; return () => mine(); }, [id]);
  // So it is before another file or sheet takes the place of this one, or the file is read anew (desk.ts).
  const latest = useRef(keep);
  latest.current = keep;
  useEffect(() => { const mine = () => latest.current(); desk.finish = mine; return () => { if (desk.finish === mine) desk.finish = null; }; }, [desk]);
  const fields = () => [...(body.current?.querySelectorAll<HTMLElement>("[data-field]") ?? [])];
  const acts: FieldActs = {
    draft: (col, text) => { drafts.current = text === null ? null : { col, text }; }, keep,
    put: (col, text) => { drafts.current = null; if (shown.text(row, col) !== text) desk.type(row, col, text); },
    next: (col) => { const all = fields(), to = all[all.findIndex((f) => f.dataset.field === String(col)) + 1]; to?.focus(); if (to instanceof HTMLTextAreaElement) to.select(); },
  };
  const go = (to: number | undefined) => { if (to === undefined) return; keep(); onRow(to); };
  const shut = () => { keep(); onClose(); };

  // ---- where the keyboard is ---------------------------------------------------------------------------------------
  useLayoutEffect(() => { if (root.current && personActed()) settle(root.current, SETTLE_SM); }, []);
  useEffect(() => {
    // A menu that closes gives the keyboard back in the same moment, so the panel takes it after that. A new row begins at its name.
    const frame = requestAnimationFrame(() => {
      const col = at.col ?? (name ? undefined : title), field = col === undefined ? null : body.current?.querySelector<HTMLElement>(`[data-field="${col}"]`);
      (field ?? body.current?.querySelector<HTMLElement>(".rowp-title"))?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [at.turn]);
  // Another row, other columns or another width: how tall the fields are is asked again.
  const tall = () => { if (body.current) grow(body.current.querySelectorAll("textarea")); };
  useLayoutEffect(tall, [id, names, kept]);
  useEffect(() => {
    const el = body.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let was = el.clientWidth;
    const ro = new ResizeObserver(() => { if (el.clientWidth !== was) { was = el.clientWidth; tall(); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const shownId = useRef(id);
  useLayoutEffect(() => { if (shownId.current !== id) { shownId.current = id; if (body.current) body.current.scrollTop = 0; } }, [id]);
  const keys = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || !root.current?.contains(e.target as Node)) return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); shut(); }
    else if (e.key === "Enter" && mod) { e.preventDefault(); e.stopPropagation(); shut(); }
    else if (e.altKey && !mod && !e.shiftKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); go(e.key === "ArrowDown" ? after : before); }
    // Keys that go to another file, or save this one, must find what was typed.
    else if (mod && /^[osf]$/i.test(e.key)) keep();
  };

  const copy = async () => { if (await copyTable(rowAsText(desk.view()?.shown ?? shown, row))) say.toast("Copied the row as text"); else say.error("The row could not be copied. Select its words and copy them."); };
  const duplicate = async () => { keep(); const to = await desk.duplicateRows([row]); if (to === null) return; onRow(to); setNote({ id: file.edits.rowAt(sheet, to), words: "This is the copy. The first one is just above it." }); };
  const pick = (act: () => void) => () => { setMenu(undefined); act(); };
  const spot = place >= 0 ? `${(place + 1).toLocaleString("en-US")} of ${rows.length.toLocaleString("en-US")}` : "Not among the rows shown";
  return (
    <aside ref={root} class="rowp" aria-label={`Row${name ? `: ${name.slice(0, 120)}` : ""}`} onKeyDown={keys}>
      <div class="rowp-bar">
        <IconButton icon="up" label="Previous row" shortcut={formatShortcut("Alt+ArrowUp")} disabled={before === undefined} onClick={() => go(before)} />
        <IconButton icon="down" label="Next row" shortcut={formatShortcut("Alt+ArrowDown")} disabled={after === undefined} onClick={() => go(after)} />
        <span class="rowp-at">{spot}</span>
        <span class="grow" />
        <IconButton icon="more" label="More for this row" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? undefined : { x: Math.max(8, r.right - MENU), y: r.bottom + 4 }); }} />
        <IconButton icon="x" label="Close" shortcut={formatShortcut("Mod+Enter")} onClick={shut} />
      </div>
      <div ref={body} class="rowp-body">
        <h2 class="rowp-title" tabIndex={-1} data-bare={!name || undefined}>{name ? name.slice(0, 400) : `Row ${(row + 1).toLocaleString("en-US")}`}</h2>
        {note?.id === id && <p class="rowp-note">{note.words}</p>}
        <div class="rowp-fields">{shown.columns.map((_, c) => <RowField key={`${id}:${c}`} sheet={shown} row={row} col={c} id={`${uid}-${c}`} long={long.has(c)} canType={canType} acts={acts} desk={desk} kept={kept[c]} />)}</div>
      </div>
      <span class="sr-only" role="status">{`${name.slice(0, 120) || `Row ${row + 1}`}, ${spot}`}</span>
      {menu && <Popover x={menu.x} y={menu.y} width={MENU} label="This row" onClose={() => setMenu(undefined)}>
        {canType && <MenuItem icon="copy" onClick={pick(() => void duplicate())}>Duplicate row</MenuItem>}
        <MenuItem icon="text" onClick={pick(() => void copy())}>Copy as text</MenuItem>
        {onTable && <MenuItem icon="grid" onClick={pick(onTable)}>Show in the table</MenuItem>}
        {canType && <><MenuSep /><MenuItem icon="trash" onClick={pick(() => { drafts.current = null; void desk.removeRows([row]); })}>Remove row</MenuItem></>}
      </Popover>}
    </aside>
  );
}
