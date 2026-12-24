// The cells of one table, to look over before they are taken (Labs, `labsCopyTable`): whether its first row names the columns,
// then to the clipboard for a spreadsheet, or to a CSV file.
import { useState } from "preact/hooks";
import { Button, Dialog, Toggle } from "@mini/kit";
import { lazyPanel } from "../lazyPanel";
import { copyName, saveCopy } from "../view/save";
import { safeCell, toCsv, toHtml, toText } from "./tables";
import type { LabsApi } from "./useReaderLabs";
import type { ShownTable } from "./useTables";

const ColumnFigures = lazyPanel(() => import("../tablemath/ColumnFigures").then((m) => m.ColumnFigures));

/** Rows drawn; the rest are copied all the same, and counted under the grid. */
const ROWS_SHOWN = 60;
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
export const tableSize = (rows: readonly (readonly string[])[]): string => `${count(rows.length, "row")}, ${count(rows[0]?.length ?? 0, "column")}`;
export const csvName = (pdf: string, t: { page: number; nth: number }): string => copyName(`${pdf.replace(/\.pdf$/i, "").slice(0, 80)}, page ${t.page}, table ${t.nth}`).replace(/\.pdf$/i, ".csv");

/** Cells for a spreadsheet, with a table for places that take one; the text alone where the browser allows no more. */
async function copyCells(rows: readonly (readonly string[])[], header: boolean): Promise<void> {
  const text = toText(rows);
  if (typeof ClipboardItem !== "undefined" && typeof navigator.clipboard.write === "function") {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([toHtml(rows, header)], { type: "text/html" }) })]);
      return;
    } catch { /* plain text may still be allowed */ }
  }
  await navigator.clipboard.writeText(text);
}

export function TableDialog({ api, table, name, label, tell, onClose }: { api: LabsApi; table: ShownTable; name: string; label: string; tell(t: string): void; onClose(): void }) {
  const [header, setHeader] = useState(table.header);
  const [problem, setProblem] = useState("");
  const { rows } = table, shown = rows.slice(0, ROWS_SHOWN), changed = rows.some((r) => r.some((c) => safeCell(c).startsWith("'") && !c.startsWith("'")));
  const copy = async () => {
    try { await copyCells(rows, header); tell(`Copied ${count(rows.length, "row")}. Paste into a spreadsheet.`); onClose(); }
    catch { setProblem("Could not copy. Allow Mini to use the clipboard, then try again."); }
  };
  const save = () => {
    const file = csvName(name, table);
    if (saveCopy(new TextEncoder().encode(toCsv(rows)), file, "text/csv")) { tell(`Saving ${file}`); onClose(); }
    else setProblem("Could not save the file. Try copying the cells instead.");
  };
  return (
    <Dialog title="Copy table" sub={`Page ${label}. ${tableSize(rows)}.`} width={640} onClose={onClose} class="tbl-dialog"
      footer={<><Button onClick={save}>Save as CSV</Button><Button kind="primary" onClick={() => void copy()}>Copy cells</Button></>}>
      {table.unsure && <p class="labs-note tbl-unsure">The columns here are a best guess. Check the cells against the page before you copy them.</p>}
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the kit's Toggle is the control */}
      <label class="tbl-head"><Toggle on={header} onChange={setHeader} label="First row is a heading" /><span aria-hidden="true">First row is a heading</span></label>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a grid that scrolls takes focus, so the keyboard can scroll it */}
      <section class="tbl-grid" tabIndex={0} aria-label="Cells">
        <table>
          {header && shown[0] && <thead><tr>{shown[0].map((c, i) => <th key={i} scope="col">{c}</th>)}</tr></thead>}
          <tbody>{(header ? shown.slice(1) : shown).map((r, i) => <tr key={i}>{r.map((c, k) => <td key={k}>{c}</td>)}</tr>)}</tbody>
        </table>
      </section>
      {rows.length > shown.length && <p class="labs-note">{rows.length - shown.length === 1 ? "One more row is" : `${rows.length - shown.length} more rows are`} copied too.</p>}
      {changed && <p class="labs-note">Cells that a spreadsheet would run as a formula are copied with a mark in front, so they stay as text.</p>}
      {api.on.tableMath && <ColumnFigures api={api} table={table} label={label} onDone={onClose} />}
      {problem && <p class="labs-problem" role="alert">{problem}</p>}
    </Dialog>
  );
}
