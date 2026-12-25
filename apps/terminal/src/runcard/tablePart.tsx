// The run card: the table in what the command printed. A look at its first rows, and the way to Tables (a new CSV file in the workspace
// folder, written by Files, which never writes over one) or to any sheet through the clipboard.
import { mini } from "@mini/sdk";
import { Button } from "@mini/kit";
import { WORKSPACE } from "@mini/kit/src/workspacePath";
import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import type { Part, Run, RunPart, Tools } from "./parts";
import { readTable, type RunTable } from "./runTable";
import { FILE_BYTES, another, coverTable, coveredWords, csvOf, tableFileName, tsvOf } from "./tableFile";

export const CREATE_FILE = "files.create.v1";
export const TABLES_APP = "dev.mini.tables";
const ROWS = 3, COLS = 4, TRIES = 30;

const count = (n: number, one: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;

/** Why the file was not saved, for a person. */
function failure(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code, said = String((e as { message?: unknown } | null)?.message ?? "");
  if (/no folder/i.test(said)) return "This workspace has no folder yet. Set one in Settings › Accounts › Workspaces, or copy the table instead.";
  if (code === "capability_not_granted" || code === "capability_not_declared") return "Terminal may not save files here. You can allow it on Terminal's page in the Library, or copy the table instead.";
  if (code === "request_denied" || code === "denied_by_rule") return "The file was not saved, because the request was declined.";
  return "Couldn't save the file. Try again, or copy the table instead.";
}

async function openInTables(run: Run, table: RunTable, tools: Tools): Promise<void> {
  const { table: safe, covered } = coverTable(table), content = csvOf(safe);
  if (new TextEncoder().encode(content).length > FILE_BYTES) throw new Error("This table is too large to save from here. Copy it instead.");
  const base = tableFileName(run.entry, Date.now());
  let name = base;
  for (let n = 1; ; n++) {
    name = another(base, n);
    try {
      await mini.call(CREATE_FILE, { path: name, content }, { onPending: () => tools.toast("Saving this file needs your approval in Requests") });
      break;
    } catch (e) {
      if (n < TRIES && /already exists/i.test(String((e as { message?: unknown } | null)?.message))) continue;
      throw new Error(failure(e));
    }
  }
  // Straight to Tables: any app that opens text can open a CSV file too, and this button names one.
  mini.ui.openView({ app: TABLES_APP, view: "main", slot: "pane", params: { path: `${WORKSPACE}/${name}` } });
  const also = coveredWords(covered);
  tools.toast(`Saved as ${name}${also ? `. ${also}` : ""}`);
  tools.close();
}

function TableLook({ table, cut, tools }: { table: RunTable; cut: boolean; tools: Tools }) {
  const look = useMemo(() => coverTable({ ...table, rows: table.rows.slice(0, ROWS) }).table, [table]);
  const cells = (row: readonly string[]) => row.slice(0, COLS), more = table.headers.length > COLS, below = table.rows.length > ROWS;
  const box = useRef<HTMLDivElement>(null);
  // It fades at the right where there is more of it: columns that are left out, or ones too wide for the card.
  useLayoutEffect(() => { const el = box.current; el?.toggleAttribute("data-more", more || el.scrollWidth > el.clientWidth); });
  const copy = async () => {
    const { table: safe, covered } = coverTable(table), also = coveredWords(covered);
    await tools.copy(tsvOf(safe), `Copied ${count(table.rows.length, "row")}${also ? `. ${also}` : ""}`);
  };
  return (
    <div class="rc-table">
      <div class="rc-look" ref={box} data-below={below ? "" : undefined}>
        <table>
          <caption class="sr-only">The start of the table in the output</caption>
          <thead><tr>{cells(look.headers).map((h, i) => <th key={i} scope="col" title={h}>{h}</th>)}</tr></thead>
          <tbody>{look.rows.map((row, r) => <tr key={r}>{cells(row).map((c, i) => <td key={i} title={c || undefined}>{c}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <div class="rc-under">
        <span class="num">{count(table.rows.length, "row")}, {count(table.headers.length, "column")}{cut && <span class="rc-cut">The first rows had scrolled away</span>}</span>
        <Button size="sm" kind="ghost" icon="copy" title="Pastes into any spreadsheet" onClick={() => void copy()}>Copy as a table</Button>
      </div>
    </div>
  );
}

export const tablePart: RunPart = {
  id: "table",
  look(run, tools): Part | null {
    const table = run.lines && readTable(run.lines.lines, run.lines.cut);
    if (!table) return null;
    const cut = !!run.lines?.cut && table.from === 0;
    return {
      ...(run.apps.files && run.apps.tables ? { act: { label: "Open in Tables", icon: "grid", run: () => openInTables(run, table, tools) }, hint: "Saves a file in your workspace folder" } : {}),
      body: <TableLook table={table} cut={cut} tools={tools} />,
    };
  },
};
