// The two steps of a reading table that stand over Notes in the pane beside what is read (view `beside`, param `table`):
//   Start  the pages or PDFs another app handed over, the questions, and "Make the table" (or more rows for one that is there);
//   Add    the words selected in the Browser or the Reader: the person shortens them if they like and presses the question they
//          answer. The table is under it, so what is still empty is in sight.
// Nothing is written before a press here. The view writes, not the worker, so a team's table works the same way.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { sourceKey } from "@mini/sdk/source";
import { detailsFromSource, authorsAndYear, type CiteDetails } from "@mini/sdk/cite";
import { parseTableStart, type TablePlace, type TableStart } from "@mini/sdk/readingTable";
import { Button, Checkbox, Field, Icon, IconButton, Segmented, Select, Spinner, TextArea } from "@mini/kit";
import { explain } from "../api";
import { titleOf } from "../core";
import { noteIn } from "../noteIn";
import { landedIn, readingOf, takeOut, type Landed, type Reading } from "../beside/model";
import type { NotesPort } from "../beside/port";
import { askReader } from "../sources/askReader";
import { inHome, type TableRecord } from "./index";
import { keepTable, readTables } from "./keep";
import { LIMITS, STARTERS, addColumn, addRows, answerFrom, columnsOf, fillCell, nameRow, newTableText, readingTableIn, rowOf, sourceCell } from "./model";
import "../capture/capture.css";
import "./readtable.css";

const FRESH_MS = 60_000;
const UNDO_ADD = "Undo add";
export type TableAsked = { is: "start"; at: number; start: TableStart } | { is: "add"; at: number; noteId: string; reading: Reading; words: string };

/** What the view was opened for, or null. An old hand-off is the pane's own params after a restart: the note stands there without it. */
export function tableAsked(params: unknown, now = Date.now()): TableAsked | null {
  const p = params as { noteId?: unknown; table?: { at?: unknown; start?: unknown; add?: { reading?: unknown; words?: unknown } } } | null | undefined, t = p?.table;
  if (!t || typeof t !== "object" || typeof t.at !== "number" || Math.abs(now - t.at) > FRESH_MS) return null;
  const start = parseTableStart(t.start);
  if (start) return { is: "start", at: t.at, start };
  const reading = readingOf(t.add?.reading), words = typeof t.add?.words === "string" ? t.add.words.trim() : "";
  return reading && words && typeof p?.noteId === "string" ? { is: "add", at: t.at, noteId: p.noteId, reading, words } : null;
}

const say = (text: string, action?: string) => { try { if (action) mini.ui.toast(text, action); else mini.ui.toast(text); } catch { /* not hosted */ } };
/** How the record of a table made or used here says where its note lives. */
const homeOf = (p: NotesPort): Pick<TableRecord, "room" | "team" | "project"> => ({ ...(p.home.room ? { room: true as const } : {}), ...(p.home.team ? { team: p.home.team } : {}), ...(p.home.room && p.home.project ? { project: p.home.project } : {}) });

export function TableStep({ asked, port, onDone }: { asked: TableAsked; port: NotesPort; onDone(): void }) {
  return asked.is === "start" ? <Start key={asked.at} start={asked.start} port={port} onDone={onDone} /> : <Add key={asked.at} asked={asked} port={port} onDone={onDone} />;
}

// ---------------------------------------------------------------- start

const nameOf = (p: TablePlace): string => p.title || (p.kind === "document" ? p.path.split(/[\\/]/).pop() ?? p.path : p.url.replace(/^https?:\/\/(www\.)?/i, ""));
const NEW = "";

function Start({ start, port, onDone }: { start: TableStart; port: NotesPort; onDone(): void }) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(start.pick ? [] : start.sources.map(sourceKey)));
  const [set, setSet] = useState<string>(() => (start.sources.some((s) => s.kind === "document") ? "papers" : "articles"));
  const [columns, setColumns] = useState<string[]>(() => [...(STARTERS.find((s) => s.id === set)?.columns ?? [])]);
  const [typed, setTyped] = useState(""), [name, setName] = useState("Reading table");
  const [known, setKnown] = useState<ReadonlyMap<string, CiteDetails>>(new Map());
  const [tables, setTables] = useState<TableRecord[]>([]), [into, setInto] = useState(NEW);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const asking = useRef<Promise<ReadonlyMap<string, CiteDetails>>>(Promise.resolve(new Map()));
  const { team, readOnly } = port.home;

  useEffect(() => {
    let live = true;
    asking.current = askReader(start.sources.flatMap((s) => (s.kind === "document" ? [s.path] : [])));
    void asking.current.then((m) => { if (live) setKnown(m); });
    void readTables().then(async (all) => {
      const ours = all.filter((t) => inHome(t, port.home)), here = await Promise.all(ours.map((t) => noteIn(port.store(), t.noteId, port.workspace())));
      if (live) setTables(ours.filter((_, i) => here[i]));
    }).catch(() => { /* a new table can still be made */ });
    return () => { live = false; };
  }, []);

  const details = (p: TablePlace, from = known): CiteDetails => ({ ...detailsFromSource(p), ...(p.kind === "document" ? from.get(p.path) : {}) });
  const rows = start.sources.filter((s) => picked.has(sourceKey(s))), all = picked.size === start.sources.length;
  const chosen = columnsOf(typed.trim() ? [...columns, typed] : columns), target = tables.find((t) => t.noteId === into);
  const addTyped = () => { const next = columnsOf([...columns, typed]); if (typed.trim()) { setColumns(next); setTyped(""); } };
  const swapSet = (id: string) => { setSet(id); setColumns([...(STARTERS.find((s) => s.id === id)?.columns ?? [])]); };

  const make = async () => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const now = await asking.current, shared = !!team;
      const cells = rows.map((p) => ({ key: sourceKey(p), cell: sourceCell(p, details(p, now), shared) }));
      // A row whose place the note does not say is remembered here by its words.
      const named = cells.filter((_c, i) => shared && rows[i]?.kind === "document");
      const keep = (id: string, title: string, was: readonly { key: string; cell?: string }[] = []) => keepTable(id, () => ({ noteId: id, title, at: Date.now(), rows: [...was, ...cells.filter((c) => !was.some((w) => w.key === c.key)).map((c) => (named.includes(c) ? c : { key: c.key }))], ...homeOf(port) }));
      let id = target?.noteId ?? "";
      if (target) {
        const added = await port.change(id, (text) => {
          if (!readingTableIn(text)) throw new Error("There is no reading table in that note any more. Choose another one.");
          return addRows(text, cells, new Set(target.rows.filter((r) => r.cell).map((r) => r.key)));
        });
        await keep(id, target.title, target.rows);
        say(added ? `Added to “${target.title}”` : `“${target.title}” has these already`);
      } else {
        const text = newTableText(name, chosen, cells.map((c) => c.cell));
        id = (await port.store().create(text, false, port.workspace())).id;
        await keep(id, titleOf(text));
      }
      mini.ui.openView({ view: "beside", params: { noteId: id, mode: "preview" } });
      onDone();
    } catch (e) { setError(explain(e)); setBusy(false); }
  };

  const things = start.sources.every((s) => s.kind === "document") ? "PDFs" : start.sources.every((s) => s.kind === "page") ? "pages" : "pages and PDFs";
  return (
    <div class="capture rt-start">
      <header class="capture-head"><h1>Compare in a table</h1><p class="capture-sm muted capture-fine">One row for each, one column for each question. You fill it in as you read.</p></header>
      {team && !readOnly && <p class="capture-notice capture-fine rt-team"><Icon name="users" size={14} /><span>Notes here are shared with everyone in {team}.{start.sources.some((s) => s.kind === "document") ? " They see a PDF's title, not where it is on your computer." : ""}</span></p>}
      {error && <div class="capture-error" role="alert"><Icon name="warn" size={12} /><span>{error}</span></div>}
      {readOnly ? <><p class="capture-notice capture-fine">You can only view the notes{team ? ` of ${team}` : " here"}, so no table can be made in them.</p><div class="capture-actions"><Button onClick={onDone}>Close</Button></div></> : <>
        {tables.length > 0 && <Select label="Table" value={into} options={[{ value: NEW, label: "A new table" }, ...tables.map((t) => ({ value: t.noteId, label: t.title || "Untitled" }))]} onChange={setInto} />}
        <fieldset class="capture-group">
          <legend>{`Rows: ${rows.length} of ${start.sources.length} ${things}`}</legend>
          <div class="rt-rows">
            {start.sources.map((p) => {
              const key = sourceKey(p), d = details(p), title = known.has(p.kind === "document" ? p.path : "") ? d.title || nameOf(p) : nameOf(p);
              const sub = [authorsAndYear(d), p.kind === "page" ? d.publisher : ""].filter(Boolean).join(" · ");
              return <Checkbox key={key} checked={picked.has(key)} disabled={busy} label={title} sub={sub || undefined} onChange={(on) => setPicked((was) => { const next = new Set(was); if (on) next.add(key); else next.delete(key); return next; })} />;
            })}
          </div>
          {start.sources.length > 2 && <div><Button size="sm" kind="ghost" disabled={busy} onClick={() => setPicked(new Set(all ? [] : start.sources.map(sourceKey)))}>{all ? "Clear all" : "Select all"}</Button></div>}
        </fieldset>
        {!target && <>
          <fieldset class="capture-group">
            <legend>Columns</legend>
            <div class="rt-sets"><Segmented kind="choice" label="Start with the questions for" items={STARTERS.map((s) => ({ value: s.id as string, label: s.label }))} value={set} onChange={swapSet} /></div>
            <ul class="rt-columns" aria-label="Columns">{columns.map((c) => <li key={c}><span>{c}</span><IconButton icon="x" size={12} label={`Remove ${c}`} disabled={busy} onClick={() => setColumns(columns.filter((x) => x !== c))} /></li>)}</ul>
            {columns.length < LIMITS.columns && <Field ariaLabel="Another column" placeholder="Another question, then Enter" value={typed} onInput={setTyped} onEnter={addTyped} disabled={busy} trailing={typed.trim() ? <Button size="sm" kind="ghost" onClick={addTyped}>Add</Button> : undefined} />}
          </fieldset>
          <Field label="Name" value={name} onInput={(v) => setName(v.slice(0, 120))} disabled={busy} />
        </>}
        <div class="capture-actions">
          <Button onClick={onDone} disabled={busy}>Cancel</Button>
          <Button kind="primary" disabled={busy || !rows.length || (!target && !chosen.length)} onClick={() => void make()}>{target ? `Add ${rows.length} ${rows.length === 1 ? "row" : "rows"}` : "Make the table"}</Button>
        </div>
      </>}
    </div>
  );
}

// ---------------------------------------------------------------- add

function Add({ asked, port, onDone }: { asked: Extract<TableAsked, { is: "add" }>; port: NotesPort; onDone(): void }) {
  const { reading } = asked;
  const [noteId, setNoteId] = useState(asked.noteId), [tables, setTables] = useState<TableRecord[]>([]);
  const [text, setText] = useState<string | null>(null), [answer, setAnswer] = useState(() => answerFrom(asked.words));
  const [column, setColumn] = useState<string | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const undo = useRef<{ id: string; title: string; landed: Landed } | null>(null), portNow = useRef(port);
  portNow.current = port;
  const read = async (id: string) => {
    const note = await noteIn(portNow.current.store(), id, portNow.current.workspace());
    setText(note?.text ?? "");
  };
  useEffect(() => { void readTables().then((all) => setTables(all.filter((t) => inHome(t, port.home) && t.rows.some((r) => r.key === reading.key)))).catch(() => {}); }, []);
  useEffect(() => { void read(noteId).catch((e) => { setText(""); setError(explain(e)); }); }, [noteId]);
  useEffect(() => mini.on("command", ({ name, args }) => {
    if (name !== "toast.action" || (args as { action?: unknown } | undefined)?.action !== UNDO_ADD) return;
    const u = undo.current;
    undo.current = null;
    if (!u) return;
    void portNow.current.change(u.id, (now) => takeOut(now, u.landed)).then(
      (out) => say(out ? `Taken back out of “${u.title}”` : `“${u.title}” was changed since, so the answer stays in it`), (e) => say(explain(e)));
  }), []);

  // By now the Reader has opened the PDF, and may know more of it than its file's name.
  const about = useRef<CiteDetails | undefined>(undefined);
  useEffect(() => { const { path } = reading; if (path) void askReader([path]).then((m) => { about.current = { ...(reading.title ? { title: reading.title } : {}), ...m.get(path) }; }); }, []);
  const table = useMemo(() => (text ? readingTableIn(text) : null), [text]), title = text ? titleOf(text) : "";
  const named = tables.find((t) => t.noteId === noteId)?.rows.find((r) => r.key === reading.key)?.cell, row = table ? rowOf(table, reading.key, named) : -1;
  const act = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(explain(e)); } finally { setBusy(false); }
  };
  const put = (into: string, make = false) => act(async () => {
    let landed: Landed | null = null;
    const ok = await port.change(noteId, (now) => {
      const row = about.current ? nameRow(now, reading.key, about.current) : now, base = make ? addColumn(row, into) ?? row : row, out = fillCell(base, { key: reading.key, named, column: into, answer, words: asked.words, reading, shared: !!port.home.team });
      // A question made for these words goes with them when the add is taken back.
      if (out) landed = landedIn(now, out.text);
      return out?.text ?? null;
    });
    if (!ok || !landed) { say(`These words are under “${into}” already`); onDone(); return; }
    undo.current = { id: noteId, title, landed };
    await keepTable(noteId, (was) => (was ? { ...was, title, at: Date.now() } : null)).catch(() => { /* only which table is offered first */ });
    say(`Added to “${into}”`, UNDO_ADD);
    // The strip goes, and stays mounted a while for the toast's Undo.
    setDone(true);
  });
  // The person came here with a press: the keyboard is at the answer.
  const box = useRef<HTMLElement>(null), ready = !!table && row >= 0;
  useEffect(() => { if (ready) box.current?.querySelector("textarea")?.focus({ preventScroll: true }); }, [ready]);
  if (done) return null;

  const fresh = column === null ? "" : columnsOf([column])[0] ?? "";
  return (
    <section ref={box} class="beside-strip rt-add" aria-label="Add to the table" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onDone(); } }}>
      <div class="rt-head">
        <div class="beside-what">
          <div class="beside-title" title={reading.title}>{reading.title}</div>
          {port.home.team && <span class="beside-team"><Icon name="users" size={12} />Shared with everyone in {port.home.team}</span>}
        </div>
        <IconButton icon="x" label="Do not add these words" onClick={onDone} />
      </div>
      {tables.length > 1 && <Select ariaLabel="Table" value={noteId} options={tables.map((t) => ({ value: t.noteId, label: t.title || "Untitled" }))} onChange={(id) => void act(async () => { if (await port.open(id)) setNoteId(id); })} />}
      {text === null ? <div role="status"><Spinner /><span class="muted"> Opening the table</span></div>
        : port.home.readOnly ? <p class="capture-fine">You can only view these notes, so nothing can be added.</p>
        : !table || row < 0 ? <p class="capture-fine" role="alert">{table ? "This table has no row for what you are reading any more." : "This note has no reading table any more."}</p>
        : <>
          <TextArea label="Answer" rows={2} value={answer} maxLength={LIMITS.answer} disabled={busy} onInput={setAnswer} />
          {/* biome-ignore lint/a11y/useSemanticElements: buttons with a line over them, not a form; a fieldset brings a form's box */}
          <div class="rt-pick" role="group" aria-labelledby="rt-under">
            <span class="lbl" id="rt-under">Add it under</span>
            {table.columns.map((c, i) => {
              const has = !!table.rows[row]?.cells[i]?.trim();
              return <Button key={c} size="sm" icon={has ? "check" : undefined} disabled={busy || !answer.trim()} label={has ? `${c}, has an answer. Adds after it` : c} title={has ? "Has an answer. This goes after it" : undefined} onClick={() => void put(c)}>{c || "Untitled"}</Button>;
            })}
            {column === null && table.columns.length < LIMITS.columns && <Button size="sm" kind="ghost" icon="plus" disabled={busy} onClick={() => setColumn("")}>New column</Button>}
          </div>
          {column !== null && <Field ariaLabel="Name of the new column" placeholder="What does it answer?" value={column} autoFocus onInput={setColumn} disabled={busy} onEnter={() => { if (fresh && answer.trim()) void put(fresh, true); }}
            trailing={<Button size="sm" kind="ghost" disabled={busy || !fresh || !answer.trim()} onClick={() => void put(fresh, true)}>Add</Button>} />}
        </>}
      {error && <div class="beside-error" role="alert">{error}</div>}
    </section>
  );
}
