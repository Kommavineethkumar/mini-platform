// "Get a table from this page": the tables the page shows, each with its first rows; untick columns, then copy it or save it as a file.
// The panel is about the page as it was read. When that page changes or closes, it says so and offers nothing from it any more.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, EmptyPanel, Radio, useFieldId, useMakesRoom } from "@mini/kit";
import { TABLE_LIMITS, cutLine, sizeLine, tableInSight, type PageTable } from "../core/pageTables";
import { csvFileName, pickColumns, toCsv, toHtml, toMarkdown, toTsv, type TablePick } from "../core/tableExport";
import { copyText } from "../clipboard";
import { capturePageActionSource, isCurrentPageActionSource } from "../integrations";
import { quietToast } from "../live";
import { openInTables } from "../openInTables";
import { copyTable, readPageTables, tablesTab, type TablesRead } from "../pageTables";
import { saveBlob } from "../saveText";
import { canKeep, keepTable, keptAlready } from "../keepTable";
import { openTableFile } from "../watchPages";
import { activeTab } from "../state";
import { useOcclusion } from "../tabActions";
import { KeepButton, KeepTable, useKeeping } from "./KeepTable";
import "./PageTablesDialog.css";

const TITLE = "Get a table from this page";
const FIRST_ROWS = { chosen: 5, other: 2 };
/** Enough columns to tell a table by; the chosen one shows them all and scrolls. */
const OTHER_COLUMNS = 6;

const SAYS = {
  reading: { kind: "loading", title: "Reading the tables on this page…" },
  loading: { kind: "empty", title: "This page is still loading", body: "Wait until it has finished, then try again.", again: "Try again" },
  failed: { kind: "empty", title: "Mini couldn't read this page", body: "Try again in a moment. Some pages can't be read.", again: "Try again" },
  changed: { kind: "empty", title: "This page has changed", body: "The tables here were from the page as it was before. Read it again to see what it shows now.", again: "Read again" },
  gone: { kind: "empty", title: "This page is closed", body: "Its tables can't be copied any more." },
  none: { kind: "empty", title: "No tables on this page", body: "Mini looks for text in rows and columns. A table inside a picture can't be read, and some pages show theirs only after you scroll to it.", again: "Look again" },
} as const;

export function PageTablesDialog() {
  const tabId = tablesTab.value;
  return tabId ? <Panel key={tabId} tabId={tabId} /> : null;
}

const close = () => { tablesTab.value = null; };

function Panel({ tabId }: { tabId: string }) {
  useOcclusion(true, "page-tables");
  const [read, setRead] = useState<TablesRead | { state: "reading" }>({ state: "reading" });
  // Each reading has a number: an answer to an earlier one is dropped.
  const asked = useRef(0);
  const start = () => {
    const mine = ++asked.current;
    setRead({ state: "reading" });
    void readPageTables(tabId).then((r) => { if (asked.current === mine) setRead(r); });
  };
  useEffect(() => { start(); return () => { asked.current++; }; }, []);

  // Read while drawing, so a page that moves on takes its tables off the panel at once; the effect makes that final.
  const now: TablesRead | { state: "reading" } = read.state !== "ready" || isCurrentPageActionSource(read.source) ? read : { state: capturePageActionSource(tabId) ? "changed" : "gone" };
  useEffect(() => { if (now !== read) setRead(now); }, [now.state]);
  const front = activeTab.value?.id === tabId, open = capturePageActionSource(tabId) !== undefined;
  useEffect(() => {
    if (front || !open) return;
    close();
    quietToast("The tables were closed because another tab is in front.");
  }, [front, open]);

  if (now.state === "ready" && now.tables.length) return <Tables tables={now.tables} more={now.more} page={now.source} />;
  const says = SAYS[now.state === "ready" ? "none" : now.state];
  return (
    <Dialog title={TITLE} width={640} onClose={close} footer={<Button onClick={close}>Close</Button>}>
      {/* One panel for every state: it keeps the keyboard when its own button goes with the press, and puts it on the next one there is. */}
      <EmptyPanel size="compact" kind={says.kind} announce title={says.title} icon={null} body={"body" in says ? says.body : undefined}
        action={"again" in says ? { label: says.again, onClick: start } : undefined} />
    </Dialog>
  );
}

function Tables({ tables, more, page }: { tables: PageTable[]; more: number; page: { url: string; private: boolean } }) {
  const [at, setAt] = useState(() => tableInSight(tables));
  // The ticks of each table, by its place in the list; a table that was not touched has every column.
  const [ticks, setTicks] = useState<Record<number, boolean[]>>({});
  const [said, setSaid] = useState("");
  const group = useFieldId("tables");
  const list = useRef<HTMLDivElement>(null);
  const table = tables[at] as PageTable;
  const on = ticks[at] ?? table.columns.map(() => true);
  const pick = pickColumns(table, on);
  const none = pick.columns.length === 0;
  const [keeping, setKeeping] = useKeeping();
  const kept = keptAlready(page.url, table, at), may = !page.private && canKeep(page.url);

  // The panel opens on the table the person was looking at, with focus on it.
  useEffect(() => {
    const first = list.current?.querySelector<HTMLElement>('[data-chosen] input[type="radio"], [data-chosen] input, [data-chosen] [tabindex]');
    first?.focus({ preventScroll: true });
  }, []);
  // The chosen card opens up, so it may need more room than it had. The list is scrolled before the cards slide, so they come to where they stay.
  useLayoutEffect(() => { list.current?.querySelector("[data-chosen]")?.scrollIntoView?.({ block: "nearest" }); }, [at]);

  // Another table chosen: its card opens and the others make room.
  useMakesRoom(list, String(at), ":scope > [data-chosen] > :not(:first-child)");

  const choose = (i: number) => { if (keeping.state === "busy") return; setAt(i); setSaid(""); setKeeping({ ...keeping, state: "asked" }); };
  const tick = (next: boolean[]) => { setTicks((all) => ({ ...all, [at]: next })); setSaid(""); };
  const what = sizeLine(pick.rows.length, pick.columns.length).replace(",", " and");
  const tell = (ok: boolean, done: string, failed: string) => setSaid(ok ? done : failed);
  const copySheet = async () => tell(await copyTable(toTsv(pick), toHtml(pick)), `Copied ${what}. Paste into a spreadsheet.`, "Mini couldn't copy the table. Try again.");
  const copyMarkdown = async () => tell(await copyText(toMarkdown(pick)), `Copied ${what} as Markdown.`, "Mini couldn't copy the table. Try again.");
  const openTable = async () => {
    const failed = await openInTables(table, pick, { url: page.url, title: activeTab.value?.title ?? "" });
    if (failed) setSaid(failed); else close();
  };
  const save = () => {
    const name = csvFileName(table.name);
    tell(saveBlob(name, toCsv(pick), "text/csv;charset=utf-8"), `Saving ${name} to your downloads.`, "Mini couldn't save the file. Try again.");
  };

  // The panel may be closed while Mini looks: what comes of it is then said by a toast (keepTable.ts).
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const keep = async () => {
    setSaid(""); setKeeping({ ...keeping, state: "busy" });
    const no = await keepTable({ url: page.url, title: activeTab.value?.title ?? "", ...(activeTab.value ? { tabId: activeTab.value.id } : {}) }, table, at, on.flatMap((yes, i) => (yes ? [i] : [])), Number(keeping.every));
    if (no === "") { if (alive.current) close(); return; }
    if (!alive.current) { if (no) quietToast(no); return; }
    setKeeping({ ...keeping, state: no === null ? "folder" : "asked" });
    setSaid(no ?? "This workspace has no folder to keep the file in yet.");
  };

  return (
    <Dialog title={TITLE} width={640} onClose={close} class="pt-dialog"
      sub={tables.length === 1 && !more ? "Mini found one table." : `Mini found ${tables.length + more} tables. Choose one.`}
      footer={<>
        <span class="pt-said" role="status">{none ? "Tick at least one column." : said}</span>
        {may && keeping.on && !kept ? <KeepButton keeping={keeping} disabled={none} onStart={() => void keep()} onChange={setKeeping} /> : <>
          <Button onClick={() => void copyMarkdown()} disabled={none}>Copy as Markdown</Button>
          <Button onClick={save} disabled={none}>Save as CSV</Button>
          {!page.private && <Button onClick={() => void openTable()} disabled={none}>Open in Tables</Button>}
          <Button kind="primary" onClick={() => void copySheet()} disabled={none}>Copy for a spreadsheet</Button>
        </>}
      </>}>
      {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: the role is "radiogroup" wherever there is a label */}
      <div ref={list} class="pt-list" role={tables.length > 1 ? "radiogroup" : undefined} aria-label={tables.length > 1 ? "Tables on this page" : undefined}>
        {tables.map((t, i) => {
          const chosen = i === at, size = sizeLine(t.rows.length, t.columns.length);
          return (
            // biome-ignore lint/a11y/noStaticElementInteractions: a press anywhere on a card chooses it; its radio is the control
            // biome-ignore lint/a11y/useKeyWithClickEvents: the radio inside takes the keyboard
            <div key={i} class="pt-table" data-chosen={chosen ? "" : undefined} onClick={chosen ? undefined : () => choose(i)}>
              {tables.length > 1
                ? <Radio name={group} checked={chosen} onChange={() => choose(i)} label={<strong class="pt-name">{t.name}</strong>} sub={size} />
                : <div><strong class="pt-name">{t.name}</strong><span class="pt-size">{size}</span></div>}
              {chosen && cutLine(t) && <p class="pt-note">{cutLine(t)}</p>}
              {chosen && <Columns table={t} on={on} onChange={tick} />}
              {chosen
                ? !none && <Preview name={t.name} pick={pick} rows={FIRST_ROWS.chosen} scroll />
                : <Preview name={t.name} pick={pickColumns(t, t.columns.map((_, n) => n < OTHER_COLUMNS))} rows={FIRST_ROWS.other} />}
            </div>
          );
        })}
      </div>
      {may && <KeepTable keeping={keeping} onChange={(k) => { setKeeping(k); setSaid(""); }} {...(kept ? { kept } : {})} part={table.cut.rows || table.total !== undefined} />}
      {more > 0 && <p class="pt-note">{`Only the first ${tables.length} are listed. The page has more than Mini reads at once (up to ${TABLE_LIMITS.tables}).`}</p>}
    </Dialog>
  );
}

function Columns({ table, on, onChange }: { table: PageTable; on: boolean[]; onChange: (next: boolean[]) => void }) {
  if (table.columns.length < 2) return null;
  const all = on.every(Boolean);
  return (
    <fieldset class="pt-columns" aria-label="Columns to take">
      <div class="pt-bar">
        <span aria-hidden="true">Columns to take</span>
        {table.columns.length > 3 && <Button size="sm" kind="ghost" onClick={() => onChange(on.map(() => !all))}>{all ? "Untick all" : "Tick all"}</Button>}
      </div>
      <div class="pt-ticks">
        {table.columns.map((name, i) => <Checkbox key={i} checked={!!on[i]} onChange={(v) => onChange(on.map((was, n) => (n === i ? v : was)))} label={<span class="pt-column" title={name}>{name}</span>} />)}
      </div>
    </fieldset>
  );
}

function Preview({ name, pick, rows, scroll }: { name: string; pick: TablePick; rows: number; scroll?: boolean }) {
  const shown = pick.rows.slice(0, rows);
  const grid = (
    <table>
      {pick.header && <thead><tr>{pick.columns.map((c, i) => <th key={i} scope="col" data-num={pick.numeric[i] ? "" : undefined}>{c}</th>)}</tr></thead>}
      <tbody>{shown.map((r, n) => <tr key={n}>{r.map((c, i) => <td key={i} data-num={pick.numeric[i] ? "" : undefined}>{c}</td>)}</tr>)}</tbody>
    </table>
  );
  if (!scroll) return <div class="pt-preview" aria-hidden="true">{grid}</div>;
  return (
    <div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table scrolls sideways, so the keyboard needs a way in */}
      <section class="pt-preview" data-scroll="" tabIndex={0} aria-label={`First rows of ${name}`}>{grid}</section>
      {pick.rows.length > rows && <p class="pt-note">{`The first ${rows} rows are shown. All ${pick.rows.length.toLocaleString("en-US")} are copied or saved.`}</p>}
    </div>
  );
}
