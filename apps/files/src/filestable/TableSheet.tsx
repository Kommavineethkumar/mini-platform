// Make a table from these files (Labs): the sheet. One row for each file, columns filled from what the files say, the file beside at the place
// a cell was read from, and the cells to check one after the other. It only reads; what it makes is one new file.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Icon, IconButton, MenuItem, Popover, ProgressLine, Sheet, Spinner } from "@mini/kit";
import { csvBytes, xlsxBytes } from "@mini/tables/file";
import { explain } from "../api";
import { AskDialog } from "./AskDialog";
import { CellCard } from "./CellCard";
import { checkAll, totals, type CheckRow, type Note } from "./checks";
import { kindOf, type Column, type Kind } from "./columns";
import { ColumnsMenu } from "./ColumnsMenu";
import { sheetOf, tableName } from "./export";
import type { Fix } from "./keep";
import type { Paper } from "./paper";
import { storeFor } from "./read";
import { SourcePanel, type Picked } from "./SourcePanel";
import type { Sorted } from "./sources";
import type { ColumnId } from "./table";
import { toCheck, useSession, cellOf, type Row } from "./useSession";
import { amountWords, dayWords, monthFirstHere, plural, shown } from "./words";
import "./filestable.css";

export interface SheetHost {
  folder: string; sorted: Sorted; workspace: string | undefined; /** Only some files of the folder. */ picked: boolean;
  /** Writes the new file beside the others and answers its path. */
  save: (name: string, bytes: Uint8Array) => Promise<string>;
  undo: () => void; openTable: (path: string) => void; close: () => void;
}
interface At { path: string; id?: ColumnId }
const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const monthFirst = monthFirstHere();
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const WORDS = { amount: amountWords, day: dayWords };
/** A named column with nothing in some of the files is offered to the Agent once. */
type Blank = { id: string; column: Column; text: string };

export function TableSheet({ host }: { host: SheetHost }) {
  const [store] = useState(() => storeFor(host.folder, host.workspace)), s = useSession(host.sorted, store, monthFirst), { rows, columns, phase } = s;
  const [at, setAt] = useState<At>(), [checking, setChecking] = useState(false), [focus, setFocus] = useState(0), [picked, setPicked] = useState<Picked>();
  const [menu, setMenu] = useState<{ what: "columns" | "save"; x: number; y: number }>(), [sort, setSort] = useState<{ id: ColumnId | "file"; down: boolean }>({ id: "file", down: false });
  const [noteAt, setNoteAt] = useState(0), [asking, setAsking] = useState<Column>(), [said, setSaid] = useState(""), [saving, setSaving] = useState(false), [made, setMade] = useState<string>(), [failed, setFailed] = useState("");
  const paper = useRef<Paper>(null), table = useRef<HTMLTableElement>(null), opener = useRef<HTMLElement | null>(null);

  const inTable = useMemo(() => rows.filter((r) => !r.out), [rows]);
  const kinds = useMemo(() => columns.map((c): Kind => kindOf(c, inTable.map((r) => cellOf(r, c.id).v))), [columns, inTable]);
  const kindFor = (id: ColumnId): Kind => kinds[columns.findIndex((c) => c.id === id)] ?? "text";
  const ordered = useMemo(() => {
    if (sort.id === "file") return sort.down ? [...rows].reverse() : rows;
    const id = sort.id, kind = kindFor(id), way = sort.down ? -1 : 1;
    // What is empty stands last, whichever way.
    return [...rows].sort((a, b) => { const x = cellOf(a, id).v, y = cellOf(b, id).v; if (!x || !y) return x ? -1 : y ? 1 : 0; return way * (kind === "amount" && Number.isFinite(Number(x)) && Number.isFinite(Number(y)) ? Number(x) - Number(y) : x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" })); });
  }, [rows, sort, kinds]);
  const queue = useMemo(() => toCheck(ordered, columns, s.set), [ordered, columns, s.set]);
  const ready = phase.at === "ready", busy = !ready, read = rows.filter((r) => r.state === "read").length, silent = rows.filter((r) => r.state === "no-text").length;

  const notes = useMemo((): (Note | Blank)[] => {
    if (!ready) return [];
    const list = inTable.map((r): CheckRow => ({ path: r.path, name: r.name, values: r.values, ...(r.reading?.adds ? { adds: true } : {}), ...(r.reading ? { print: r.reading.print } : {}) }));
    const blanks = columns.filter((c) => c.id.startsWith("own:")).flatMap((column): Blank[] => {
      const all = inTable.filter((r) => r.state === "read"), has = all.filter((r) => cellOf(r, column.id).v || cellOf(r, column.id).by).length;
      return all.length && has < all.length ? [{ id: `blank:${column.id}:${all.length - has}`, column, text: has ? `“${column.name}” was found in ${has} of ${plural(all.length, "file")}.` : `“${column.name}” was not found in these files.` }] : [];
    });
    return [...(s.set === "invoices" ? checkAll(list, today(), WORDS) : checkAll(list, today(), WORDS).filter((n) => n.kind === "twice" || n.kind === "far")), ...blanks].filter((n) => !s.mine.fine.includes(n.id));
  }, [inTable, columns, ready, s.mine.fine, s.set]);
  const note = notes[Math.min(noteAt, notes.length - 1)];
  const flagged = useMemo(() => new Map(notes.flatMap((n) => ("kind" in n && n.kind !== "gap" ? n.paths.map((p) => [`${p}\n${n.column}`, n.text] as const) : []))), [notes]);

  const open = rows.find((r) => r.path === at?.path), column = columns.find((c) => c.id === at?.id), value = open && at?.id ? open.values[at.id] : undefined;
  const cellKey = at ? `${at.path}\n${at.id ?? ""}` : "";
  const go = (next: At | undefined, how: { check?: boolean; field?: boolean } = {}) => {
    setPicked(undefined); setAt(next); setChecking(!!how.check && !!next);
    if (how.field) setFocus((n) => n + 1);
  };
  const focusCell = (to: At) => { const el = [...(table.current?.querySelectorAll<HTMLElement>("[data-cell]") ?? [])].find((e) => e.dataset.cell === `${to.path}\n${to.id ?? ""}`); el?.focus({ preventScroll: true }); el?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); };
  // The cell in hand stays in sight beside the file that has just opened.
  useLayoutEffect(() => { if (at) [...(table.current?.querySelectorAll<HTMLElement>("[data-cell]") ?? [])].find((e) => e.dataset.cell === cellKey)?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [cellKey]);
  const close = () => { const back = at; go(undefined); if (back) setTimeout(() => focusCell(back), 0); };

  /** The next cell to check after the one in hand, in the order of the table. */
  const after = (from: At | undefined) => {
    if (!from) return queue[0];
    const place = (a: At) => ordered.findIndex((r) => r.path === a.path) * 100 + columns.findIndex((c) => c.id === a.id), here = place(from), rest = queue.filter((q) => q.path !== from.path || q.id !== from.id);
    return rest.find((q) => place(q) > here) ?? rest[0];
  };
  const fix = (f: Fix) => {
    if (!at?.id) return;
    const next = after(at);
    s.fix(at.path, at.id, f);
    if (!checking) { setPicked(undefined); setSaid("Saved"); setTimeout(() => focusCell(at), 0); return; }
    if (next) go(next, { check: true, field: true }); else { setSaid("All checked"); close(); }
  };
  const skip = () => { const place = queue.findIndex((q) => q.path === at?.path && q.id === at?.id), next = queue[place + 1]; if (next) go(next, { check: true, field: true }); else close(); };

  // Arrow keys go from cell to cell, and the file beside follows.
  const keys = (e: KeyboardEvent) => {
    const el = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>("[data-cell]") : null;
    if (!el || e.altKey || e.metaKey || e.ctrlKey) return;
    const [path = "", id = ""] = (el.dataset.cell ?? "").split("\n"), row = ordered.findIndex((r) => r.path === path), ids = ["", ...columns.map((c) => c.id)], col = ids.indexOf(id);
    const [dr, dc] = ({ ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Home: [0, -col], End: [0, ids.length - 1 - col] } as Record<string, [number, number]>)[e.key] ?? [];
    if (dr === undefined || dc === undefined) return;
    e.preventDefault();
    const to = ordered[Math.max(0, Math.min(ordered.length - 1, row + dr))], next = ids[Math.max(0, Math.min(ids.length - 1, col + dc))];
    if (!to || next === undefined) return;
    const cell: At = { path: to.path, ...(next ? { id: next as ColumnId } : {}) };
    setRoving(`${cell.path}\n${cell.id ?? ""}`);
    if (at) go(cell);
    setTimeout(() => focusCell(cell), 0);
  };
  const [roving, setRoving] = useState(""), tabbable = cellKey || roving || (ordered[0] ? `${ordered[0].path}\n` : "");

  const menuAt = (what: "columns" | "save", width: number, up = false) => (e: MouseEvent) => { const el = e.currentTarget as HTMLElement, r = el.getBoundingClientRect(); opener.current = el; setMenu(menu ? undefined : { what, x: Math.max(8, what === "save" ? r.right - width : r.left), y: up ? r.top - 4 : r.bottom + 4 }); };
  const closeMenu = () => { setMenu(undefined); opener.current?.focus({ preventScroll: true }); };
  const save = async (ending: "xlsx" | "csv") => {
    closeMenu(); setSaving(true); setFailed(""); setMade(undefined);
    try {
      const sheet = sheetOf(columns, kinds, ordered.filter((r) => !r.out).map((r) => ({ name: r.name, values: r.values })), ending === "csv"), name = tableName(host.folder, ending);
      setMade(await host.save(name, ending === "csv" ? csvBytes(sheet) : await xlsxBytes(sheet, "Table")));
    } catch (e) { setFailed(explain(e)); }
    setSaving(false);
  };
  useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(""), 2400); return () => clearTimeout(t); }, [said]);

  const sums = columns.map((c, i) => (kinds[i] === "amount" ? totals(inTable.map((r) => ({ path: r.path, name: r.name, values: r.values })), c.id) : [])), hasSums = sums.some((x) => x.length), bareSums = !columns.some((c) => c.id === "currency");
  const unsureSums = inTable.some((r) => columns.some((c, i) => kinds[i] === "amount" && r.values[c.id] && !r.values[c.id]?.sure));
  const without = columns.some((c) => c.id === "total") ? inTable.filter((r) => !cellOf(r, "total").v).length : 0;
  const status = said || (ready && s.fresh > 0 ? `${plural(s.fresh, "new file")} read. Your corrections are kept.` : "");
  const outs = host.sorted.out, leftWords = [silent ? `${silent === 1 ? "1 is a picture" : `${silent} are pictures`} without text: press a cell to type what you see.` : "", host.sorted.more ? `Only the first 300 files are in the table. ${plural(host.sorted.more, "more is", "more are")} here.` : ""].filter(Boolean).join(" ");
  const place = queue.findIndex((q) => q.path === at?.path && q.id === at?.id);

  return <Sheet title="Table from these files" sub={`${host.picked ? "Picked files" : host.folder ? leaf(host.folder) : "Workspace"}, ${plural(rows.length, "file")}`} width={1240} scrim onClose={host.close} footer={<div class="ft-foot">
    <div class="ft-left">
      {failed ? <p class="ft-problem" role="alert"><Icon name="warn" size={14} />{failed}</p> : made ? <p role="status"><Icon name="check" size={14} />Saved as “{leaf(made)}” beside the files.</p>
        : <>{leftWords && <p>{leftWords}</p>}{outs.map((o) => <details key={o.why}><summary>{o.why}</summary><ul>{o.names.slice(0, 60).map((n) => <li key={n}>{n}</li>)}</ul></details>)}</>}
    </div>
    {made && <Button kind="ghost" onClick={() => { setMade(undefined); host.undo(); }}>Undo</Button>}
    {made && <Button kind="primary" icon="grid" onClick={() => host.openTable(made)}>Open in Tables</Button>}
    <Button kind={made || column ? undefined : "primary"} busy={saving} disabled={busy || saving || !inTable.length || !columns.length} haspopup="menu" expanded={menu?.what === "save"} onClick={menuAt("save", 260, true)}>{made ? "Save again" : "Save as a table"}</Button>
  </div>}>
    <div class="ft" data-open={at ? "" : undefined}>
      <div class="ft-side">
        <div class="ft-bar">
          {phase.at === "reading" ? <div class="ft-reading"><span role="status">{`Reading ${Math.min(phase.done + 1, phase.total)} of ${phase.total}`}</span><Button size="sm" onClick={s.stop}>Stop</Button><ProgressLine value={phase.total ? phase.done / phase.total : 0} label="Reading files" color="var(--ink2)" /></div>
            : phase.at === "opening" ? <p class="ft-status"><Spinner size={13} label="" />Opening…</p> : <>
              {queue.length > 0 ? <Button icon="check" onClick={() => go(at?.id && place >= 0 ? at : queue[0], { check: true, field: true })}>{`${queue.length} to check`}</Button> : read > 0 && columns.length > 0 && <span class="ft-allgood"><Icon name="check" size={14} />Nothing left to check</span>}
              <Button haspopup="dialog" expanded={menu?.what === "columns"} icon="columns" onClick={menuAt("columns", 320)}>Columns</Button>
              {phase.stopped ? <p class="ft-status">Stopped with {plural(phase.stopped, "file")} left. <Button size="sm" onClick={s.goOn}>Go on</Button></p> : <p class="ft-status" role="status">{status || (s.kept ? "" : "Your corrections could not be kept on this device.")}</p>}
            </>}
        </div>
        {note && !checking && <NoteLine note={note} more={notes.length - 1} onNext={() => setNoteAt((n) => (n + 1) % notes.length)} onFine={() => s.fine(note.id)} onLook={(n) => go({ path: n.paths[0] ?? "", id: columns.some((c) => c.id === n.column) ? n.column : undefined })}
          onSpare={(path) => s.include([path], false)} onAsk={setAsking} />}
        <div class="ft-scroll">
          {ready && !read && !silent ? <p class="ft-blank">None of these files could be read.</p> : ready && !columns.length ? <p class="ft-blank">These files share no labels Mini knows. Press Columns and name what you are looking for.</p> : null}
          {/* The keys go from cell to cell; every cell is a button of its own. */}
          <table ref={table} class="ft-table" aria-label="Table from these files" aria-busy={busy} onKeyDown={keys}>
            <thead><tr><Head name="File" id="file" sort={sort} onSort={setSort} />{columns.map((c, i) => <Head key={c.id} name={c.name} id={c.id} right={kinds[i] === "amount"} sort={sort} onSort={setSort} />)}</tr></thead>
            <tbody>{ordered.map((row) => <TableRow key={row.path} row={row} columns={columns} kinds={kinds} at={at?.path === row.path ? at.id ?? "" : undefined} tabbable={tabbable} flagged={flagged} onOpen={(id) => { setRoving(`${row.path}\n${id ?? ""}`); go({ path: row.path, ...(id ? { id } : {}) }, { field: !!id && row.state === "no-text" }); }} onInclude={(on) => s.include([row.path], on)} />)}</tbody>
            {hasSums && <tfoot><tr><th scope="row" class="ft-total"><span>{plural(inTable.length, "file")}</span>{without > 0 && <span class="ft-sub">{without} without a total</span>}{unsureSums && <span class="ft-sub">Some amounts are to check</span>}</th>{columns.map((c, i) => <td key={c.id} class={kinds[i] === "amount" ? "right" : undefined}>{sums[i]?.map((x) => <span key={x.currency} title={plural(x.n, "file")}>{amountWords(x.sum.toFixed(2), x.currency || undefined)}{!x.currency && !bareSums && <small class="ft-sub"> no currency</small>}</span>)}</td>)}</tr></tfoot>}
          </table>
        </div>
      </div>
      {open && <aside class="ft-panel" aria-label={open.name}>
        <div class="ft-panelhead">
          <IconButton icon="left" label="Back to the table" onClick={close} />
          <div><strong title={open.path}>{open.name}</strong>{checking && <span class="num" role="status">{place >= 0 ? (queue.length > 1 ? `${queue.length} left to check` : "The last one to check") : ""}</span>}</div>
          <IconButton icon="x" label="Close the file" onClick={close} />
        </div>
        <SourcePanel item={open.item} at={picked?.at ?? value?.at} onPick={column ? setPicked : undefined} paper={paper}>
          {open.skipped ? <p class="ft-note">{plural(open.skipped, "page")} in the middle of this file {open.skipped === 1 ? "was" : "were"} not read.</p> : null}
          {column && <CellCard key={cellKey} value={value} column={column} kind={kindFor(column.id)} picked={picked} monthFirst={monthFirst} checking={checking} silent={open.state === "no-text"} focus={focus} paper={paper} onFix={fix} onSkip={skip} />}
        </SourcePanel>
      </aside>}
    </div>
    {menu?.what === "columns" && <ColumnsMenu x={menu.x} y={menu.y} set={s.set} columns={columns} offers={s.offers} onChoose={s.choose} onClose={closeMenu} />}
    {menu?.what === "save" && <Popover x={menu.x} y={menu.y} width={260} up label="Save as a table" onClose={closeMenu}>
      <MenuItem icon="grid" sub="Opens in Tables, Excel and Numbers" onClick={() => void save("xlsx")}>Excel file (.xlsx)</MenuItem>
      <MenuItem icon="doc" sub="For bookkeeping programs" onClick={() => void save("csv")}>CSV file (.csv)</MenuItem>
    </Popover>}
    {asking && <AskDialog column={asking} session={s} onClose={() => setAsking(undefined)} onDone={(found, n) => { setSaid(found ? `The Agent found ${found} of ${n}. Check them.` : "The Agent found it in none of them."); if (note && "column" in note && typeof note.column === "object") s.fine(note.id); setAsking(undefined); }} />}
  </Sheet>;
}

function Head({ name, id, right, sort, onSort }: { name: string; id: ColumnId | "file"; right?: boolean; sort: { id: string; down: boolean }; onSort: (sort: { id: ColumnId | "file"; down: boolean }) => void }) {
  const on = sort.id === id;
  return <th scope="col" class={id === "file" ? "ft-name" : right ? "right" : undefined} aria-sort={on ? (sort.down ? "descending" : "ascending") : undefined}><button type="button" class={`ft-h${id === "file" ? " file" : ""}`} title={`Sort by ${name}`} onClick={() => onSort({ id, down: on && !sort.down })}><span>{name}</span>{on && (id !== "file" || sort.down) && <Icon name={sort.down ? "down" : "up"} size={11} />}</button></th>;
}

function TableRow({ row, columns, kinds, at, tabbable, flagged, onOpen, onInclude }: { row: Row; columns: Column[]; kinds: Kind[]; at?: string; tabbable: string; flagged: ReadonlyMap<string, string>; onOpen: (id?: ColumnId) => void; onInclude: (on: boolean) => void }) {
  const sub = row.state === "failed" ? row.why : row.state === "no-text" ? "No text in it" : row.out ? "Left out" : "", currency = columns.some((c) => c.id === "currency") ? "" : cellOf(row, "currency").v;
  return <tr class={at !== undefined ? "here" : undefined}>
    <th scope="row" class="ft-name"><div>
      <Checkbox checked={!row.out} label={<span class="sr-only">{`${row.name} in the table`}</span>} onChange={onInclude} />
      <button type="button" class={`ft-cell file${row.out ? " out" : ""}`} data-cell={`${row.path}\n`} tabIndex={tabbable === `${row.path}\n` ? 0 : -1} title={row.name} onClick={() => onOpen()}><span>{row.name}</span>{sub && <small class="ft-sub">{sub}</small>}</button>
    </div></th>
    {columns.map((c, i) => {
      const value = row.values[c.id], text = shown(value?.v ?? "", kinds[i] ?? "text", c.id === "total" || c.id === "tax" || c.id === "net" ? currency : ""), key = `${row.path}\n${c.id}`, note = flagged.get(key), state = value?.by === "agent" ? "agent" : value && !value.sure ? "unsure" : undefined;
      return <td key={c.id} class={[kinds[i] === "amount" ? "right" : "", at === c.id ? "at" : ""].filter(Boolean).join(" ") || undefined} data-state={row.out ? undefined : state}>
        <button type="button" class={["ft-cell", row.out ? "out" : state].filter(Boolean).join(" ")} data-cell={key} tabIndex={tabbable === key ? 0 : -1} title={note ?? (text.length > 24 ? text : undefined)} onClick={() => onOpen(c.id)}>
          {note && !row.out && <Icon name="warn" size={12} />}{state === "agent" && !row.out && <Icon name="agent" size={12} />}
          {row.state === "waiting" ? <i class="mini-skel" /> : <span class="ft-say">{text || (value?.why && !value.sure ? "?" : "")}</span>}
          <span class="sr-only">{`${text ? "" : "Empty"}${state && !row.out ? `${text ? ", " : ", "}${state === "agent" ? "from the Agent, " : ""}to check` : ""}`}</span>
        </button></td>;
    })}
  </tr>;
}

function NoteLine({ note, more, onNext, onFine, onLook, onSpare, onAsk }: { note: Note | Blank; more: number; onNext: () => void; onFine: () => void; onLook: (note: Note) => void; onSpare: (path: string) => void; onAsk: (column: Column) => void }) {
  const isNote = "kind" in note;
  return <div class={`ft-notice${isNote ? " warn" : ""}`} role="status">
    <Icon name={isNote ? "warn" : "info"} size={14} /><p>{note.text}</p>
    <div>
      {!isNote && <Button size="sm" icon="agent" onClick={() => onAsk(note.column)}>Ask the Agent…</Button>}
      {isNote && note.kind !== "gap" && <Button size="sm" onClick={() => onLook(note)}>Look</Button>}
      {isNote && note.spare && <Button size="sm" onClick={() => onSpare(note.spare ?? "")}>Leave one out</Button>}
      <Button size="sm" kind="ghost" onClick={onFine}>{isNote ? "It is fine" : "Leave empty"}</Button>
      {more > 0 && <Button size="sm" kind="ghost" label={`Next note, ${more} more`} onClick={onNext}>{`${more} more`}</Button>}
    </div>
  </div>;
}
