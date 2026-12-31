import { mini } from "@mini/sdk";
import { Button, EmptyPanel, Icon } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Preview } from "../core";
import { useLabSwitch } from "../labSwitch";
import { copyForms, filterRows, haystack, nextSort, rowsLine, showNumber, sortRows, sumUp, type Column, type Sort, type Sum, type Table, widths, windowOf } from "./table";
import { useTable } from "./useTable";
import "./tables.css";

export const useTablesLab = (): boolean => useLabSwitch("labsTables");
/** Table files, also those over the ordinary preview's 1 MB. */
export const isTableFile = (path: string, preview: Preview): boolean => preview.kind === "csv" || (preview.kind === "oversize" && /\.(csv|tsv)$/i.test(path));

/** A short table wraps its cells as a page would. A longer one keeps every row this high, so only the rows in view are drawn. */
const WRAP_UP_TO = 300, ROW = 30;

/** Copy both forms at once; the sandbox may refuse the newer clipboard, and this older way carries a table too. */
function copyBoth(forms: { text: string; html: string }): boolean {
  let put = false;
  const fill = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    e.clipboardData.setData("text/plain", forms.text);
    e.clipboardData.setData("text/html", forms.html);
    e.preventDefault();
    e.stopImmediatePropagation();
    put = true;
  };
  document.addEventListener("copy", fill, true);
  try { return document.execCommand("copy") && put; } catch { return false; }
  finally { document.removeEventListener("copy", fill, true); }
}

function Foot({ col, sum }: { col: Column; sum: Sum }) {
  if (sum.of === "values") return <span class="tv-values">{sum.different === 0 ? "No values" : sum.different === 1 ? "1 value" : `${sum.different.toLocaleString("en-US")} different`}</span>;
  const line = (label: string, n: number, average = false) => <div><dt>{label}</dt><dd>{showNumber(col, n, average)}</dd></div>;
  return <dl class="tv-sums">
    {sum.total !== undefined && line("Total", sum.total)}
    {line("Average", sum.average, true)}{line("Lowest", sum.lowest)}{line("Highest", sum.highest)}
    {sum.other > 0 && <div class="tv-other">{sum.other === 1 ? "1 cell is not a number" : `${sum.other.toLocaleString("en-US")} cells are not numbers`}</div>}
  </dl>;
}

function Sheet({ name, table, note, copy, retry, find }: { name: string; table: Table; note: string; copy: (text: string) => Promise<boolean>; retry?: () => void; find?: string }) {
  // Found by words that stand across cells, no row holds them: then all rows are shown.
  const [words, setWords] = useState(() => find && filterRows(haystack(table), find).length ? find : ""), [sort, setSort] = useState<Sort>(null);
  const hay = useMemo(() => haystack(table), [table]);
  const kept = useMemo(() => filterRows(hay, words), [hay, words]);
  const rows = useMemo(() => sortRows(table, kept, sort), [table, kept, sort]);
  const sums = useMemo(() => table.columns.map((_, i) => sumUp(table, i, kept)), [table, kept]);
  const sizes = useMemo(() => widths(table), [table]);
  const wrap = table.rows.length <= WRAP_UP_TO;

  const box = useRef<HTMLElement>(null);
  const [view, setView] = useState({ top: 0, height: 800 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || wrap) return;
    // A step at a time: a new set of rows only once the view has moved by a few.
    const look = () => setView((v) => { const next = { top: Math.floor(el.scrollTop / (ROW * 4)) * ROW * 4, height: el.clientHeight || 800 }; return next.top === v.top && next.height === v.height ? v : next; });
    look();
    el.addEventListener("scroll", look, { passive: true });
    const ro = new ResizeObserver(look);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", look); ro.disconnect(); };
  }, [wrap]);
  // Another order or other rows begin at the top.
  useLayoutEffect(() => { if (box.current) box.current.scrollTop = 0; }, [rows]);
  const [from, to] = wrap ? [0, rows.length] : windowOf(view.top, view.height, ROW, rows.length, 16);

  const copyShown = async () => {
    const forms = copyForms(table, rows), said = rows.length === 1 ? "Copied 1 row." : `Copied ${rows.length.toLocaleString("en-US")} rows.`;
    if (copyBoth(forms) || await copy(forms.text)) mini.ui.toast(said); else mini.ui.toastError("Files could not copy the table.");
  };
  const numeric = (col: Column) => col.kind === "number" ? "tv-n" : undefined;
  const span = table.columns.length;
  return <div class="tv">
    <div class="tv-bar">
      <label class="search-row tv-find"><Icon name="search" size={14} /><input value={words} placeholder="Filter rows" aria-label={`Filter the rows of ${name}`} onInput={(e) => setWords(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === "Escape" && words && !e.isComposing) { e.preventDefault(); e.stopPropagation(); setWords(""); } }} /></label>
      <span class="tv-count" role="status">{rowsLine(rows.length, table.rows.length)}</span>
      <span class="toolbar-grow" />
      <Button size="sm" kind="ghost" icon="copy" label="Copy as table" disabled={!rows.length} onClick={() => void copyShown()}><span class="tv-word">Copy as table</span></Button>
    </div>
    {note && <p class="tv-note">{note}{retry && <> <Button size="sm" onClick={retry}>Try again</Button></>}</p>}
    {table.width > span && <p class="tv-note">Showing the first {span} of {table.width.toLocaleString("en-US")} columns.</p>}
    <section ref={box} class="tv-box" aria-label={`Table of ${name}`}>
      <table class={wrap ? "wrap" : undefined} aria-rowcount={rows.length + 2} style={{ minWidth: `calc(${sizes.reduce((a, b) => a + b, 0)}ch + ${span * 24}px)` }}>
        <colgroup>{sizes.map((w, i) => <col key={i} style={{ width: `calc(${w}ch + 24px)` }} />)}</colgroup>
        <thead><tr aria-rowindex={1}>{table.columns.map((col, i) => {
          const on = sort?.column === i;
          return <th key={i} scope="col" class={numeric(col)} aria-sort={on ? (sort.down ? "descending" : "ascending") : "none"}>
            <button type="button" title={on && sort.down ? "Back to the file's own order" : `Sort by ${col.name}${on ? ", the other way round" : ""}`} onClick={() => setSort(nextSort(sort, i))}>
              <span class="tv-name">{col.name}</span><span class="tv-way" aria-hidden="true">{on && <Icon name={sort.down ? "down" : "up"} size={12} />}</span></button></th>;
        })}</tr></thead>
        {from > 0 && <tbody aria-hidden="true" class="tv-gap"><tr><td colSpan={span} style={{ height: from * ROW }} /></tr></tbody>}
        <tbody class="tv-rows">
          {rows.slice(from, to).map((r, i) => <tr key={r} aria-rowindex={from + i + 2} style={wrap ? undefined : { height: ROW }}>{table.columns.map((col, ci) => {
            const cell = table.rows[r][ci] ?? "";
            return <td key={ci} class={numeric(col)} title={!wrap && cell.length > 24 ? cell : undefined}>{cell}</td>;
          })}</tr>)}
          {!rows.length && <tr><td class="tv-none" colSpan={span}>{table.rows.length ? "No row holds these words." : "There are no rows under the headings."}</td></tr>}
        </tbody>
        {to < rows.length && <tbody aria-hidden="true" class="tv-gap"><tr><td colSpan={span} style={{ height: (rows.length - to) * ROW }} /></tr></tbody>}
        {rows.length > 0 && <tfoot><tr aria-rowindex={rows.length + 2}>{table.columns.map((col, i) => <td key={i} class={sums[i].of === "numbers" ? "tv-n" : numeric(col)}><Foot col={col} sum={sums[i]} /></td>)}</tr></tfoot>}
      </table>
    </section>
  </div>;
}

/** A CSV or TSV file that can be put in order, filtered and added up. Only the view changes: nothing is ever written to the file.
 *  `onTable` hears the table once it is read, and nothing (undefined) when it leaves the screen. `find`: the words the file was found by, which begin as its filter. */
export function TableView({ path, preview, copy, onTable, find }: { path: string; preview: Preview; copy: (text: string) => Promise<boolean>; onTable?: (table: Table | undefined) => void; find?: string }) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const [turn, setTurn] = useState(0);
  const read = useTable(path, preview, turn);
  const table = read.kind === "ready" ? read.table : undefined;
  useEffect(() => { onTable?.(table); return () => onTable?.(undefined); }, [table, onTable]);
  const again = () => setTurn((n) => n + 1);
  if (read.kind === "reading") return <EmptyPanel fill kind="loading" title={`Reading ${name}`} />;
  if (read.kind === "failed") return <EmptyPanel fill kind="error" title={`Could not read ${name}`} body={read.message} action={{ label: "Try again", icon: "refresh", onClick: again }} />;
  if (!read.table.columns.length) return <EmptyPanel fill icon="file" title="This table is empty" body="The file holds no rows." />;
  return <Sheet name={name} table={read.table} note={read.note} copy={copy} retry={read.note.startsWith("The rest") ? again : undefined} find={find} />;
}
