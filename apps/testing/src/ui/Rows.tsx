// Labs, "Run once for each row": where the table of values is given, and the grid of what happened with it.
import { Banner, Button, Dialog, ErrorNote, FilePicker, Icon, IconButton, Segmented, TextArea } from "@mini/kit";
import { useMemo, useState } from "preact/hooks";
import { labelOf } from "../core/address";
import { sayMs } from "../core/checks";
import { oneByOne, patterns, reportRows, rowState, saysRows } from "../core/rows";
import { secretValue } from "../core/secrets";
import { MAX_ROWS, MAX_TABLE, type Table, readTable, rowWords } from "../core/table";
import type { Collection } from "../core/types";
import { namesIn, namesOfAll } from "../core/values";
import { explain } from "../host";
import type { Tests } from "../model";
import { cellWord } from "../rows";
import { Mark, type Tone, whenOf } from "./parts";

const rowsWord = (n: number): string => (n === 1 ? "1 row" : `${n} rows`);
const shown = (t: Table, i: number, v: string): string => (v === "" ? "empty" : secretValue(t.names[i] ?? "", v) ? "hidden" : v);

export function RowsDialog({ m, set, onClose }: { m: Tests; set: Collection; onClose: () => void }) {
  const had = m.state.tables[set.id]?.table, [text, setText] = useState(""), [file, setFile] = useState(""), [failed, setFailed] = useState<string | null>(null), [from, setFrom] = useState<string>();
  const read = useMemo(() => (text.trim() ? readTable(text, from) : null), [text, from]), table = read ? (read.ok ? read.table : undefined) : had, names = table?.names ?? [];
  const used = new Set([...namesOfAll(set), ...set.requests.flatMap((r) => r.checks.flatMap((c) => namesIn(c.value)))]), first = names[0] ?? "email";
  const open = async (f?: File) => {
    if (!f) return;
    setFile(f.name); setFailed(null);
    if (f.size > MAX_TABLE) { setFailed("That file is too large to use as a table."); return; }
    try { setText(await f.text()); setFrom(f.name); } catch (e) { setFailed(explain(e)); }
  };
  const use = () => { if (read?.ok) m.rows.use(set.id, read.table); m.showRun(set.id); onClose(); };
  return (
    <Dialog title="Run once for each row" sub="Give this collection a table of values. The first row names them, and Run all goes through every request once for each row under it." width={620} typed={[text]} onClose={onClose}
      footer={<>{had && !read && <Button kind="ghost" icon="trash" onClick={() => { m.rows.drop(set.id); onClose(); }}>Take the table away</Button>}<span class="ts-gap" /><Button onClick={onClose}>{had && !read ? "Close" : "Cancel"}</Button><Button kind="primary" disabled={!read?.ok} onClick={use}>{read?.ok ? `Use ${rowsWord(read.table.rows.length)}` : "Use these rows"}</Button></>}>
      <div class="ts-open">
        <TextArea label={had ? "Paste other cells to replace the table" : "Paste cells from a spreadsheet"} value={from ? "" : text} rows={from || had ? 2 : 5} mono placeholder={"email\trole\texpected\nada@example.com\tadmin\t200\ngrace@example.com\tguest\t403"} onInput={(v) => { setFrom(undefined); setFile(""); setFailed(null); setText(v); }} />
        <FilePicker label="Or open a .csv file" accept=".csv,.tsv,.txt,text/csv" fileNames={file ? [file] : []} onFiles={(f) => void open(f[0])} />
        <ErrorNote error={failed ?? (read && !read.ok ? read.error : null)} />
        {table && <>
          <p class="ts-open-sum"><strong>{rowsWord(table.rows.length)}</strong><span class="muted">{names.length === 1 ? "1 value" : `${names.length} values`} in each{table.from ? `, from ${table.from}` : ""}</span></p>
          {read?.ok && read.notes.map((n) => <p key={n} class="ts-hint">{n}</p>)}
          {!read && table.lost && <Banner tone="warn" title="Passwords and keys were not kept.">Their cells are empty now. Paste the table again to use them.</Banner>}
          <div class="ts-grid-box"><table class="ts-peek"><thead><tr>{names.map((n) => <th key={n} scope="col">{n}</th>)}</tr></thead><tbody>{table.rows.slice(0, 4).map((r, i) => <tr key={i}>{names.map((n, j) => <td key={n} data-empty={r[j] ? undefined : ""}><span class="ell">{shown(table, j, r[j] ?? "")}</span></td>)}</tr>)}</tbody></table></div>
          {table.rows.length > 4 && <p class="ts-hint">And {table.rows.length - 4} more.</p>}
          {!names.some((n) => used.has(n)) && <p class="ts-hint ts-tip"><Icon name="info" size={14} />No request uses these names yet. Write <code>{`{{${first}}}`}</code> in an address, a header, a body or a check.</p>}
        </>}
        {!table && <p class="ts-hint">Up to {MAX_ROWS} rows. Use a value by its name, like <code>{"{{email}}"}</code>, in a request, and in a check, like status is <code>{"{{expected}}"}</code>.</p>}
      </div>
    </Dialog>
  );
}

const TONE: Record<string, Tone> = { passed: "ok", failed: "bad", error: "bad", blocked: "skip", notrun: "skip", held: "skip", none: "none" };

/** A run with a table: rows down, requests across, and the sentence that says what the failing rows share. */
export function RowsRun({ m, set, ways, onTable }: { m: Tests; set: Collection; ways: preact.ComponentChildren; onTable: () => void }) {
  const tabled = m.state.tables[set.id], table = tabled?.table as Table, grid = m.state.grid?.set === set.id ? m.state.grid : undefined, last = grid ? undefined : tabled?.last, [only, setOnly] = useState<"all" | "failed">("all");
  const cells = grid?.cells ?? last?.cells ?? [], ids = grid?.requests ?? last?.requests ?? set.requests.map((q) => q.id), cols = ids.flatMap((id, j) => { const r = set.requests.find((x) => x.id === id); return r ? [{ r, j }] : []; });
  const states = table.rows.map((_, i) => rowState(cells[i] ?? [])), n = (s: string) => states.filter((x) => x === s).length, live = !!grid?.live, res = grid?.result ?? last, bad = n("failed"), doing = new Set(grid?.doing ?? []), over = !live && res && !res.stopped;
  const names = ids.map((id) => { const r = set.requests.find((x) => x.id === id); return r ? labelOf(r) : "A request"; }), said = over ? saysRows(table, cells, names) : undefined, total = table.rows.length;
  const done = states.filter((s, i) => s !== "none" && !doing.has(i)).length;
  const head = live ? `${done} of ${rowsWord(total)} done.` : res?.stopped ? `Stopped after ${done} of ${rowsWord(total)}.` : said?.head ?? `${rowsWord(total)} to run.`;
  const rest = live ? "" : res?.stopped ? "This run is not kept." : said?.rest ?? "", each = set.requests.length, all = each * total;
  const tape = over ? (bad ? "bad" : n("held") || n("none") ? "part" : "ok") : undefined;
  // The first column says which row it is; a value the failing rows share is always among what it says.
  const shared = over ? patterns(table, states).map((p) => p.name) : [], first = [...new Set([table.names[0] ?? "", ...shared, table.names[1] ?? ""])].filter(Boolean).slice(0, 2);
  const copy = async () => { if (!res) return; try { await m.host.copy(reportRows(set, table, res, grid?.outcomes ?? new Map(), { ...(res.set ? { set: res.set } : {}), when: whenOf(res.at) })); m.say("Report copied"); } catch (e) { m.say(explain(e), undefined, true); } };
  const rows = table.rows.map((row, i) => ({ row, i })).filter(({ i }) => only === "all" || live || states[i] === "failed");
  return (
    <div class="ts-run" data-fresh={over && grid ? "" : undefined}>
      <header class="ts-run-head">
        <div class="ts-run-say" key={live ? "going" : "over"}>
          <p class="ts-over">{set.name}{res?.set ? `, ${res.set}` : ""}</p>
          <h2>{head}</h2>
          <p class="sr-only" role="status">{over ? `${head} ${rest}` : ""}</p>
          {rest && <p class="ts-run-rest">{rest}</p>}
          <p class="muted">{live ? (bad ? `${bad} failed so far.` : oneByOne(set) ? "One row at a time." : "A few rows at a time.") : over && res ? (grid ? `${rowsWord(total)}, took ${sayMs(res.ms)}` : whenOf(res.at)) : `${each} ${each === 1 ? "request" : "requests"} for each row, ${all} in all.`}</p>
        </div>
        <div class="ts-run-do">
          {over && <Button icon="copy" onClick={() => void copy()}>Copy report</Button>}
          {live ? <Button icon="stop" onClick={() => m.rows.stop()}>Stop</Button> : <Button kind="primary" icon="play" disabled={!each || m.busy()} onClick={() => void m.runAll(set.id)}>{res ? "Run again" : `Run ${rowsWord(total)}`}</Button>}
        </div>
      </header>
      {!live && ways}
      {!live && table.lost && <Banner tone="warn" title="Passwords and keys in the table were not kept." action={<Button size="sm" onClick={onTable}>Give the table again</Button>}>Their cells are empty now.</Banner>}
      <div class="ts-tape" data-over={tape} data-many={total > 40 ? "" : undefined} aria-hidden="true"><span>{states.map((s, i) => <i key={i} data-tone={doing.has(i) ? "busy" : TONE[s]} />)}</span>{tape && <Mark tone={tape === "part" ? "skip" : tape} size={22} />}</div>
      {cols.length > 0 && (
        <div class="ts-grid-part">
          {over && bad > 0 && bad < total && <Segmented<"all" | "failed"> kind="choice" label="Rows to show" items={[{ value: "all", label: `All ${total}` }, { value: "failed", label: `Failed ${bad}` }]} value={only} onChange={setOnly} />}
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table scrolls in its own place, and the keyboard has to reach it */}
          <section class="ts-grid-box" tabIndex={0} aria-label="Rows and requests">
            <table class="ts-grid">
              <thead><tr><th scope="col">Row</th>{cols.map(({ r }) => <th key={r.id} scope="col"><span class="ell" title={labelOf(r)}>{labelOf(r)}</span></th>)}</tr></thead>
              <tbody>{rows.map(({ row, i }) => (
                <tr key={i} data-tone={states[i] === "failed" ? "bad" : undefined}>
                  <th scope="row"><span class="num ts-grid-n">{i + 1}</span><span class="ts-grid-who">{first.map((name, k) => { const v = shown(table, table.names.indexOf(name), row[table.names.indexOf(name)] ?? ""); return <span key={name} class="ell" title={`${name}: ${v}`}>{k || v === "empty" ? <span class="muted">{name} </span> : null}{v}</span>; })}</span></th>
                  {cols.map(({ r, j }) => {
                    const c = cells[i]?.[j] ?? { s: "none" as const }, busy = doing.has(i) && c.s === "none", tone: Tone = busy ? "busy" : TONE[c.s] ?? "none", word = busy ? "Running" : c.s === "none" && !live ? (res ? "Not reached" : "Not run") : cellWord(c.s);
                    const body = <><Mark tone={tone} size={16} /><span>{word}</span>{c.s === "failed" && c.status !== undefined && <span class="num muted">{c.status}</span>}</>;
                    return <td key={r.id} data-tone={tone}>{["failed", "error", "blocked", "notrun"].includes(c.s) ? <button type="button" class="ts-cell" aria-label={`Row ${i + 1}, ${labelOf(r)}: ${word}${c.status ? `, ${c.status}` : ""}. Open`} onClick={() => m.rows.open(set.id, i, r.id)}>{body}</button> : <span class="ts-cell">{body}</span>}</td>;
                  })}
                </tr>
              ))}</tbody>
            </table>
          </section>
        </div>
      )}
    </div>
  );
}

/** Over a request that is looked at with one row's values: which row, and the way back to all of them. */
export function RowBar({ m }: { m: Tests }) {
  const at = m.state.inRow, t = at && m.state.tables[at.set]?.table, row = at && t?.rows[at.row];
  if (!m.state.labs.rows || !at || !t || !row) return null;
  return (
    <div class="ts-inrow" role="note">
      <Button size="sm" kind="ghost" icon="left" onClick={() => m.rows.back()}>All rows</Button>
      <span class="ell" title={rowWords(t, row, 30)}><b>With row {at.row + 1}</b> {rowWords(t, row, 4)}</span>
      <IconButton icon="x" size={14} label="Stop using this row" onClick={() => m.rows.leave()} />
    </div>
  );
}
