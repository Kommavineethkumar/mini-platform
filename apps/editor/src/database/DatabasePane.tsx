// A SQLite database file to look inside (Labs, `labsDatabase`): its tables, their rows, where a value leads, and what changed in
// it while a program ran. It only ever reads the file, and the program that owns it does not notice.
import { Button, EmptyPanel, Icon, IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import { copyWords } from "@mini/kit/src/json/jsonParts";
import { mini } from "@mini/sdk";
import type { DbCell, DbCondition, DbTable } from "@mini/types";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { explain } from "../files";
import { useKeepFocus } from "../keyboard";
import { count, plural, sizeWords } from "../logs/model";
import { isCut, raw, show, toCsv, toJson, toTabs } from "./cells";
import { ChangesPage, clockOf } from "./ChangesPage";
import { equals } from "./links";
import { MOST } from "./pages";
import { QueryPage } from "./QueryPage";
import { RowPage } from "./RowPage";
import { RowsGrid } from "./RowsGrid";
import { DbSession, type Place, reasonOf, type TablePlace } from "./session";
import type { DbKeep } from "./useDatabase";
import { changesText, rowsWords, sorted } from "./words";
import "./database.css";

interface Props { name: string; path: string; keep: DbKeep; /** The folder was taken back: nothing is asked of the file meanwhile. */ held: boolean; onFiles: () => void }
const SOONEST = 1000, LATEST = 5000;
const COPY_ROWS = 5000;

export function DatabasePane({ name, path, keep, held, onFiles }: Props) {
  const s = useMemo(() => { if (!(keep.current instanceof DbSession)) keep.current = new DbSession(path); return keep.current as DbSession; }, [keep, path]);
  const [, draw] = useState(0);
  const redraw = useCallback(() => draw((n) => n + 1), []);
  useEffect(() => { const off = s.listen(redraw); if (!held) void s.open(); redraw(); return off; }, [s, redraw, held]);

  // Follow the file while this is on screen, less often while nothing comes. A watch goes on wherever the person is.
  const [seen, setSeen] = useState(true);
  useEffect(() => mini.on("visibility", (v) => setSeen(v)), []);
  useEffect(() => {
    if (!seen || held) return;
    let timer: ReturnType<typeof setTimeout>, wait = SOONEST, gone = false;
    const step = async () => {
      if (document.visibilityState !== "hidden") { const changed = await s.poll(); wait = changed ? SOONEST : Math.min(LATEST, wait * 1.3); }
      if (!gone) timer = setTimeout(() => void step(), wait);
    };
    timer = setTimeout(() => void step(), wait);
    return () => { gone = true; clearTimeout(timer); };
  }, [seen, held, s]);

  const [said, setSaid] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const say = (words: string) => { setSaid(words); clearTimeout(timer.current); timer.current = setTimeout(() => setSaid(""), 5000); };
  useEffect(() => () => clearTimeout(timer.current), []);
  const [menu, setMenu] = useState<{ what: "more" | "tables"; x: number; y: number } | null>(null);
  const openMenu = (what: "more" | "tables", width: number) => (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu((m) => (m ? null : { what, x: Math.max(8, what === "more" ? r.right - width : r.left), y: r.bottom + 6 })); };
  const [made, setMade] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  // Another table, a row or the way back takes what was pressed with it: the keyboard goes on to what came, as soon as that is read.
  const root = useRef<HTMLElement>(null), page = useRef<HTMLDivElement>(null);
  const land = () => { const el = page.current; (el?.querySelector<HTMLElement>(".db-grid, .db-title") ?? el?.querySelector<HTMLElement>("button") ?? el)?.focus({ preventScroll: true }); };
  useKeepFocus(root, land);
  useEffect(() => { if (page.current && document.activeElement === page.current) land(); });

  const place = s.place, t = s.tables;
  const table = place?.is === "table" || place?.is === "row" ? s.named(place.table) : undefined;
  const linksKey = s.links.map((l) => `${l.from}.${l.column}.${l.to}`).join();
  const leads = useMemo(() => (column: string) => { const l = table && s.linkOf(table.name, column); return l ? { to: l.to, guess: l.guess } : undefined; }, [linksKey, table?.name]);

  if (s.error && !t) return <Whole name={name}><Failure s={s} name={name} onFiles={onFiles} /></Whole>;
  if (!t) return <Whole name={name}>{held ? null : <EmptyPanel fill kind="loading" title="Opening the database" />}</Whole>;
  const lists = sorted(t.tables);
  if (!lists.main.length && !lists.views.length) return <Whole name={name}><EmptyPanel fill icon="db" title="This database has no tables yet" body="They show here as soon as a program makes them." /></Whole>;

  const copy = async (text: string, words: string) => say((await copyWords(text)) ? words : "This could not be copied");
  const copyRow = (row: DbCell[] | undefined) => { if (row) void copy(toTabs([row]), row.some(isCut) ? "Copied. Its long values are cut" : "Copied this row"); };
  const copyAll = async (p: TablePlace | "query", as: "csv" | "json") => {
    setMenu(null);
    try {
      const got = await s.collect(p, COPY_ROWS), cut = got.rows.some((r) => r.some(isCut));
      await copy(as === "csv" ? toCsv(got.columns, got.rows) : toJson(got.columns, got.rows), `Copied ${got.more ? "the first " : ""}${plural(got.rows.length, "row")}${cut ? ". Long values are cut" : ""}`);
    } catch (e) { say(explain(e)); }
  };
  const go = (name: string) => { setMenu(null); s.goTable(name); };
  const copyChanges = () => { const w = s.watch; if (w.is === "done") void copy(changesText(name, clockOf(w.from), clockOf(w.to), w.changes), "Copied. Read it before you share it"); };
  // What a press on the heading of the column one is in does, for the keyboard.
  const by = place?.is === "table" ? place.pages.columns[place.at.col] : undefined, inOrder = place?.is === "table" && place.sort?.column === by ? place.sort : null;
  const order: { words: string; did: string; to: TablePlace["sort"] } | null = by === undefined ? null : !inOrder ? { words: `Sort by ${by}`, did: `Sorted by ${by}`, to: { column: by } }
    : inOrder.down ? { words: "Stop sorting", did: "Not sorted any more", to: null } : { words: `Sort by ${by}, last to first`, did: `Sorted by ${by}, last to first`, to: { column: by, down: true } };
  const watching = s.watch.is === "on" || s.watch.is === "starting";

  return (
    <section ref={root} class="db-view" aria-label={`Database ${name}`} onKeyDown={(e) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f" && field.current) { e.preventDefault(); e.stopPropagation(); field.current.focus(); field.current.select(); }
      if (e.altKey && !e.metaKey && !e.ctrlKey && e.key === "ArrowLeft" && s.places.length > 1 && !(e.target as Element).closest("input, textarea")) { e.preventDefault(); e.stopPropagation(); s.back(); }
    }}>
      <nav class="db-side" aria-label="Tables">
        <TableList s={s} lists={lists} now={table?.name} onGo={go} />
      </nav>
      <div class="db-main">
        <div class="db-bar">
          <span class="db-pick"><Button size="sm" kind="ghost" haspopup="menu" expanded={menu?.what === "tables"} label="Choose a table" onClick={openMenu("tables", 280)}><Icon name="db" size={14} /><span class="db-pick-t">{table?.name ?? "Tables"}</span><Icon name="down" size={12} /></Button></span>
          {place?.is === "table" ? <><h2 class="db-now">{place.table}</h2><Total p={place} table={table} /><Find key={place.table} s={s} p={place} field={field} /></> : <h2 class="db-now">{place?.is === "row" ? place.table : place?.is === "changes" ? "What changed" : "Your query"}</h2>}
          <span class="db-grow" />
          {!watching && place?.is !== "changes" && <Button size="sm" kind="ghost" label="What changed" title="See which rows a program adds, changes and removes" onClick={() => { s.places.push({ is: "changes" }); redraw(); }}><Icon name="history" size={14} /><span class="db-word">What changed</span></Button>}
          <IconButton icon="more" label="More for this database" haspopup="menu" expanded={menu?.what === "more"} onClick={openMenu("more", 270)} />
        </div>
        {watching && <Watching s={s} />}
        {s.places.length > 1 && <Trail s={s} />}
        {(s.gone || s.behind || (s.error && t)) && <div class="db-note" role="status"><Icon name="info" size={14} />{s.gone ? "This file is no longer there. What was read still shows." : s.error ? explain(s.error) : "The file has changed since this was read."}{!s.gone && <button type="button" class="db-more" onClick={() => void s.again()}>Read it again</button>}</div>}
        {place?.is === "table" && place.where.length > 0 && <div class="db-chips">{place.where.map((c, i) => <Condition key={`${c.column} ${i}`} c={c} onEnd={() => s.ask(place, { where: place.where.filter((x) => x !== c) })} />)}</div>}

        <div ref={page} class="db-body" tabIndex={-1}>
          {place?.is === "table" ? <Rows s={s} place={place} table={table} leads={leads} onCopyRow={copyRow} onFind={() => field.current?.focus()} redraw={redraw} />
            : place?.is === "row" ? <div class="db-scroll"><RowPage key={`${place.table} ${s.places.length}`} s={s} place={place} /></div>
            : place?.is === "changes" ? <div class="db-scroll"><ChangesPage s={s} onCopy={copyChanges} /></div>
            : <QueryPage s={s} onCopy={(as) => void copyAll("query", as)} onCopyRow={(r) => copyRow(s.query.pages?.row(r))} />}
        </div>
        {place?.is === "table" && place.at.row >= 0 && place.pages.row(place.at.row) ? <Foot s={s} p={place} said={said} onCopy={() => copyRow(place.pages.row(place.at.row))} /> : said && <div class="db-foot"><span class="db-said" role="status">{said}</span></div>}
      </div>

      {menu?.what === "tables" && <Popover x={menu.x} y={menu.y} width={280} label="Tables" role="dialog" onClose={() => setMenu(null)}><div class="db-drop"><TableList s={s} lists={lists} now={table?.name} onGo={go} /></div></Popover>}
      {menu?.what === "more" && <Popover x={menu.x} y={menu.y} width={270} label="More for this database" onClose={() => setMenu(null)}>
        <MenuItem icon="code" sub="In SQL" onClick={() => { setMenu(null); s.goQuery(); }}>Write a query</MenuItem>
        {table?.sql && <MenuItem icon="doc" onClick={() => { setMenu(null); setMade(table.sql ?? null); }}>Show how this table was made</MenuItem>}
        {place?.is === "table" && <><MenuSep />
          {order && <MenuItem icon="sliders" onClick={() => { setMenu(null); s.ask(place, { sort: order.to }); say(order.did); }}>{order.words}</MenuItem>}
          <MenuItem icon="copy" onClick={() => void copyAll(place, "csv")}>Copy rows as CSV</MenuItem>
          <MenuItem icon="copy" onClick={() => void copyAll(place, "json")}>Copy rows as JSON</MenuItem></>}
        <MenuSep />
        <MenuItem icon="refresh" onClick={() => { setMenu(null); void s.again(); }}>Read the file again</MenuItem>
        <div class="db-about">{sizeWords(t.size)}, {plural(lists.main.length, "table")}. Mini only reads this file.</div>
      </Popover>}
      {made !== null && <Popover x={Math.max(12, window.innerWidth / 2 - 260)} y={90} width={Math.min(520, window.innerWidth - 24)} label="How this table was made" role="dialog" onClose={() => setMade(null)}>
        <div class="db-made"><div class="db-made-h"><h3 class="db-made-t">How {table?.name ?? "this table"} was made</h3><Button size="sm" kind="ghost" icon="copy" onClick={() => { void copy(made, "Copied"); setMade(null); }}>Copy</Button><IconButton icon="x" label="Close" onClick={() => setMade(null)} /></div><pre>{made}</pre></div>
      </Popover>}
    </section>
  );
}

function Whole({ name, children }: { name: string; children: preact.ComponentChildren }) { return <section class="db-view" aria-label={`Database ${name}`}>{children}</section>; }

function Failure({ s, name, onFiles }: { s: DbSession; name: string; onFiles: () => void }) {
  const why = reasonOf(s.error), files = { label: "Show in Files", onClick: onFiles }, again = { label: "Try again", onClick: () => void s.again() };
  const old = /has no operation|unknown capability op/i.test((s.error as Error)?.message ?? "");
  const [icon, title, action] = why === "encrypted" ? ["lock", "This database is encrypted", files] as const
    : why === "not_a_database" ? ["doc", `${name} is not a database`, files] as const
    : why === "damaged" ? ["warn", "This database is damaged", files] as const
    : why === "busy" ? ["clock", "The database is busy", again] as const
    : why === "too_large" ? ["db", "This database is too large to read now", again] as const
    : ["warn", "This database can't be opened", again] as const;
  const body = why === "encrypted" ? "It opens only with the key of the program that made it, and Mini cannot ask for that." : why === "not_a_database" ? "Its name says so, but it holds something else." : old ? "This version of Mini cannot look inside databases yet. Update Mini, then open the file again." : explain(s.error);
  return <EmptyPanel fill icon={icon} title={title} body={body} action={action} announce />;
}

function TableList({ s, lists, now, onGo }: { s: DbSession; lists: { main: DbTable[]; views: DbTable[]; inside: DbTable[] }; now: string | undefined; onGo: (name: string) => void }) {
  const [typed, setTyped] = useState(""), [open, setOpen] = useState(() => lists.inside.some((t) => t.name === now));
  const fits = (t: DbTable) => t.name.toLowerCase().includes(typed.trim().toLowerCase());
  const many = lists.main.length + lists.views.length > 12;
  const row = (t: DbTable) => <li key={t.name}><button type="button" class="db-t-row" aria-current={t.name === now ? "true" : undefined} title={t.trouble ?? t.name} onClick={() => onGo(t.name)}><span class="db-t-name">{t.name}</span><span class="sr-only">, </span><span class={`db-t-n num${t.trouble ? " db-bad" : ""}`}>{rowsWords(t)}</span></button></li>;
  const main = lists.main.filter(fits), views = lists.views.filter(fits), inside = lists.inside.filter(fits);
  return (
    <>
      {many && <label class="db-find db-t-find"><Icon name="search" size={14} /><input value={typed} placeholder="Find a table" aria-label="Find a table" spellcheck={false} autocomplete="off" onInput={(e) => setTyped(e.currentTarget.value)} onKeyDown={(e) => { if (e.isComposing || e.keyCode === 229) return; if (e.key === "Escape" && typed) { e.stopPropagation(); setTyped(""); } else if (e.key === "Enter" && main[0]) onGo(main[0].name); }} /></label>}
      <ul>{main.map(row)}</ul>
      {views.length > 0 && <><h3 class="db-t-h">Views</h3><ul>{views.map(row)}</ul></>}
      {inside.length > 0 && <><button type="button" class="db-t-more" aria-expanded={open || !!typed} onClick={() => setOpen(!open)}><Icon name={open || typed ? "down" : "right"} size={12} />More</button>{(open || !!typed) && <ul>{inside.map(row)}</ul>}</>}
      {many && <span class="sr-only" role="status">{typed && !main.length && !views.length && !inside.length ? "No table is called that." : ""}</span>}
      {typed && !main.length && !views.length && !inside.length && <p class="db-sub db-t-none">No table is called that.</p>}
      {s.tables?.more && <p class="db-sub db-t-none">Only the first 1,000 tables are listed.</p>}
    </>
  );
}

function Total({ p, table }: { p: TablePlace; table: DbTable | undefined }) {
  const { pages } = p, asked = !!p.find || p.where.length > 0;
  if (!pages.ready) return <span class="db-total" />;
  const all = table?.rows ?? null;
  const words = pages.total === null ? "many rows" : asked && all !== null ? `${count(pages.total)} of ${plural(all, "row")}` : plural(pages.total, "row");
  return <span class="db-total num" role="status">{words}</span>;
}

function Find({ s, p, field }: { s: DbSession; p: TablePlace; field: { current: HTMLInputElement | null } }) {
  const [typed, setTyped] = useState(p.find);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => { setTyped(p.find); }, [p]);
  const look = (v: string) => { clearTimeout(timer.current); if (v.trim() !== p.find) s.ask(p, { find: v.trim() }); };
  return <label class="db-find"><Icon name="search" size={14} /><input ref={field} value={typed} maxLength={200} placeholder="Find in this table" aria-label={`Find in ${p.table}`} spellcheck={false} autocomplete="off" autocapitalize="off"
    onInput={(e) => { const v = e.currentTarget.value; setTyped(v); clearTimeout(timer.current); timer.current = setTimeout(() => look(v), 260); }}
    onKeyDown={(e) => { if (e.isComposing) return; if (e.key === "Enter") { e.preventDefault(); look(typed); } else if (e.key === "Escape" && typed) { e.preventDefault(); e.stopPropagation(); setTyped(""); look(""); } else if (e.key === "ArrowDown") { e.preventDefault(); (e.currentTarget.closest(".db-view")?.querySelector(".db-grid") as HTMLElement | null)?.focus(); } }} /></label>;
}

const IS: Record<DbCondition["is"], string> = { equals: "is", not: "is not", over: "is over", under: "is under", has: "has", empty: "is empty", filled: "is not empty" };
function Condition({ c, onEnd }: { c: DbCondition; onEnd: () => void }) {
  const value = "value" in c ? (typeof c.value === "object" ? c.value.int : String(c.value)) : "";
  const said = `${c.column} ${IS[c.is]}${value ? ` ${value}` : ""}`;
  return <span class="db-chip"><span class="db-chip-t"><span class="db-col">{c.column}</span> {IS[c.is]} {value && <b>{value.slice(0, 60)}</b>}</span><button type="button" class="db-x" aria-label={`Leave out: ${said}`} title="Show the other rows too" onClick={onEnd}><Icon name="x" size={11} /></button></span>;
}

const titleOf = (p: Place): string => (p.is === "table" ? p.table : p.is === "row" ? p.title : p.is === "changes" ? "What changed" : "Your query");
function Trail({ s }: { s: DbSession }) {
  // A long way back shows its beginning and its end.
  const all = s.places.map((p, i) => ({ p, i })), shown = all.length > 5 ? [all[0], null, ...all.slice(-3)] : all;
  return <nav class="db-trail" aria-label="The way here">
    <button type="button" class="db-back" aria-label="Back" title="Back (Alt+Left)" onClick={() => s.back()}><Icon name="left" size={14} /></button>
    <ol>{shown.map((x, k) => (x ? <li key={x.i}>{x.i === s.places.length - 1 ? <span class="db-crumb now" aria-current="page">{titleOf(x.p)}</span> : <button type="button" class="db-crumb" onClick={() => s.back(x.i)}>{titleOf(x.p)}</button>}</li> : <li key={`gap${k}`} class="db-gap">…</li>))}</ol>
  </nav>;
}

function Watching({ s }: { s: DbSession }) {
  const w = s.watch;
  return <div class="db-watch"><span class="db-dot" aria-hidden="true" /><span class="db-watch-t"><b>{w.is === "on" ? `Watching since ${clockOf(w.from)}` : "Starting to watch"}</b>
    <span role="status">{w.is !== "on" ? "Keeping the state of now" : w.times === 0 ? "Do something in your program, then press Stop" : w.times === 1 ? "The file has changed" : `The file has changed ${count(w.times)} times`}</span></span>
    <span class="db-grow" /><Button size="sm" kind="ghost" onClick={() => s.stopWatching()}>Cancel</Button><Button size="sm" kind="primary" icon="stop" disabled={w.is !== "on"} onClick={() => void s.endWatch()}>Stop</Button></div>;
}

function Rows({ s, place, table, leads, onCopyRow, onFind, redraw }: { s: DbSession; place: TablePlace; table: DbTable | undefined; leads: (c: string) => { to: string; guess: boolean } | undefined; onCopyRow: (row: DbCell[] | undefined) => void; onFind: () => void; redraw: () => void }) {
  const { pages } = place, names = pages.columns.join("\0");
  const columns = useMemo(() => (names ? names.split("\0") : table?.columns.map((c) => c.name) ?? []).map((name) => table?.columns.find((c) => c.name === name) ?? { name, type: "" }), [names, table]);
  if (pages.error && !pages.length) return <EmptyPanel fill kind="error" title={`${place.table} can't be shown`} body={explain(pages.error)} action={{ label: "Try again", onClick: () => pages.refresh() }} />;
  if (!pages.ready) return <EmptyPanel fill kind="loading" title="Reading the rows" />;
  if (!pages.length) return place.find || place.where.length ? <EmptyPanel fill icon="search" title={place.find ? `Nothing in ${place.table} has “${place.find}”` : "No row fits"} action={{ label: "Show every row", onClick: () => s.ask(place, { find: "", where: [] }) }} announce /> : <EmptyPanel fill icon="db" title={`${place.table} is empty`} body={`It has ${plural(columns.length, "column")}: ${columns.slice(0, 8).map((c) => c.name).join(", ")}${columns.length > 8 ? " and more" : ""}.`} />;
  const sortBy = (column: string) => { const now = place.sort; s.ask(place, { sort: now?.column !== column ? { column } : now.down ? null : { column, down: true } }); };
  const open = (i: number) => { const row = pages.row(i), key = pages.key(i); if (row) s.goRow(place.table, key ? { key } : { row }); };
  return <>
    <RowsGrid key={place.table} pages={pages} columns={columns} label={`Rows of ${place.table}`} at={place.at} onAt={redraw} sort={place.sort} onSort={sortBy} leads={leads} words={place.find}
      onFollow={(column, v) => { const l = s.linkOf(place.table, column); if (l) s.follow(l, v); }} onOpen={open} onCopy={() => onCopyRow(pages.row(place.at.row))} onFind={onFind} />
    {(pages.cut || table?.columnsLeftOut || pages.error) && <p class="db-cut">{pages.error ? explain(pages.error) : pages.cut ? `Only the first ${count(MOST)} rows can be scrolled to. Sort or find to reach the others.` : `${plural(table?.columnsLeftOut ?? 0, "more column")} of this table are not shown.`}</p>}
  </>;
}

function Foot({ s, p, said, onCopy }: { s: DbSession; p: TablePlace; said: string; onCopy: () => void }) {
  const { row, col } = p.at, cells = p.pages.row(row) ?? [], column = p.pages.columns[col] ?? "", cell = cells[col] ?? null, where = equals(column, cell);
  const has = p.where.some((c) => c.column === column);
  const open = () => { const key = p.pages.key(row); s.goRow(p.table, key ? { key } : { row: cells }); };
  return <div class="db-foot">
    <span class="db-said" role="status">{said || <><span class="db-col">{column}</span> <span class="db-foot-v">{cell === null ? "no value" : raw(cell).slice(0, 300) || show(cell).text}</span></>}</span>
    {where && !has && <Button size="sm" kind="ghost" icon="filter" label="Only rows like this" title={`Only rows with the same ${column}`} onClick={() => s.ask(p, { where: [...p.where, where] })}><span class="db-word">Only rows like this</span></Button>}
    <Button size="sm" kind="ghost" icon="copy" label="Copy row" onClick={onCopy}><span class="db-word">Copy row</span></Button>
    <Button size="sm" kind="ghost" onClick={open}>Open row</Button>
  </div>;
}
