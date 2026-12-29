// One table of the team, edited by several people at once: the same grid as a file, with who is on which cell in it. It is not a
// file: nothing is saved, every change goes to the team as it is made. The columns are fixed. No model and no agent sees a row.
import { AskForAccess, Banner, BusyButton, Button, Dialog, Field, formatShortcut, Icon, IconButton, MenuItem, MenuSep, Popover, Spinner, useDelayed } from "@mini/kit";
import { mini } from "@mini/sdk";
import { DeletedShared } from "@mini/past";
import type { CollabScope } from "@mini/sdk";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Grid, type GridRowsMore, RowMenu } from "./parts";
import { copyOf, type Listed, nameFor, removedWords } from "./teamTables";
import { told, useOnShow } from "./told";
import { type Said, type TeamRows, useTeamRows } from "./useTeamRows";
import { roomWords } from "./useTeamRoom";
import type { TeamTables } from "./useTeamTables";
import { count } from "./words";

type Reveal = { reveal(row: number, col?: number): void; show(col: number): void; focus(): void; name(col: number): void };
export interface TeamTableProps {
  scope: CollabScope; team: TeamTables; table: Listed;
  onHome: () => void; onCopy: (made: ReturnType<typeof copyOf>) => void; onTakeOff: (t: Listed) => void;
  /** How many of this person's changes still wait here. The page closes when a teammate takes the table off, and says so then. */
  onWaiting: (id: string, rows: number) => void;
  say: Pick<Said, "toast" | "undo">;
}

export function TeamTable({ scope, team, table, onHome, onCopy, onTakeOff, onWaiting, say }: TeamTableProps) {
  useOnShow(table.id, table.name);
  const t = useTeamRows(scope, table, { ...say, did: (words) => told(words) });
  const canTakeOff = !!scope.self && scope.capabilities.canRead && scope.capabilities.canWrite && !!t.sheet && !t.unseen && t.status !== "access-removed" && t.status !== "closed" && team.mayTakeOff(table) && team.mayWrite;
  const takeKey = canTakeOff ? JSON.stringify([scope.key, scope.self?.id, scope.role, table]) : null;
  const takeReview = useRef<{ key: string | null; ticket: object | null }>({ key: null, ticket: null });
  if (takeReview.current.key !== takeKey) takeReview.current = { key: takeKey, ticket: null };
  const takeOwner = takeReview.current;
  useLayoutEffect(() => () => { takeReview.current.ticket = null; }, []);
  const [finding, setFinding] = useState(false), [asking, setAsking] = useState<object | null>(null), [removed, setRemoved] = useState(false), [naming, setNaming] = useState(false);
  const [rowMenu, setRowMenu] = useState<{ rows: number[]; row: number; at: { x: number; y: number }; more: GridRowsMore; key: number } | null>(null);
  const [scrolled, setScrolled] = useState<{ top: number; left: number }>();
  const grid = useRef<Reveal | null>(null), find = useRef<HTMLInputElement>(null);
  useEffect(() => { onWaiting(table.id, t.waiting); }, [table.id, t.waiting]);
  const startFind = () => { setFinding(true); requestAnimationFrame(() => { find.current?.focus(); find.current?.select(); }); };
  const now = useRef({ t, startFind }); now.current = { t, startFind };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.shiftKey || !(e.metaKey || e.ctrlKey) || document.querySelector('[aria-modal="true"]')) return;
      const k = e.key.toLowerCase(), typing = [e.target, document.activeElement].some((el) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)));
      if (k === "f") { e.preventDefault(); now.current.startFind(); }
      else if (k === "z" && !typing) { e.preventDefault(); if (now.current.t.canUndo) void now.current.t.undo(); }
      // There is nothing to save here, and the browser's own dialog would say otherwise.
      else if (k === "s") e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const go = (row: number | null) => { if (row !== null) requestAnimationFrame(() => { grid.current?.reveal(row, 0); grid.current?.focus(); }); };
  const { sheet, rows, all } = t, words = t.words.trim(), write = t.mayWrite;
  const leaveFind = () => { if (!t.words) setFinding(false); grid.current?.focus(); };
  const takeAsked = asking !== null && takeOwner.ticket === asking && takeKey !== null;
  const openTake = () => {
    if (!takeKey || takeReview.current !== takeOwner) return;
    const ticket = {};
    takeOwner.ticket = ticket;
    setAsking(ticket);
  };
  const closeTake = () => {
    if (!takeAsked || takeReview.current !== takeOwner || takeOwner.ticket !== asking) return false;
    takeOwner.ticket = null;
    setAsking(null);
    return true;
  };

  return <>
    <div class="tbar" role="toolbar" aria-label={`Table ${table.name}`}>
      <IconButton icon="left" label="All tables" shortcut="Mod+O" onClick={onHome} />
      <span class="team-name"><b title={table.name}>{table.name}</b><span class="team-place"><Icon name="users" size={12} />{team.place}</span></span>
      <span class="grow" />
      {sheet && !t.unseen && <>
        <div class="find" data-open={finding || t.words ? "" : undefined}>
          <Icon name="search" size={14} />
          <input ref={find} class="inp" type="text" value={t.words} placeholder="Find" aria-label="Find in this table" autoComplete="off" spellcheck={false}
            onInput={(e) => t.setWords(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.isComposing) return;
              if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (t.words) t.setWords(""); else leaveFind(); }
              else if (e.key === "Enter" || e.key === "ArrowDown") { e.preventDefault(); leaveFind(); }
            }} />
          {t.words && <button type="button" class="find-x" aria-label="Clear the words" title="Clear the words" onClick={() => { t.setWords(""); find.current?.focus(); }}><Icon name="x" size={12} /></button>}
        </div>
        <span class="find-open"><IconButton icon="search" label="Find" shortcut="Mod+F" pressed={finding || !!t.words} onClick={() => { if (finding || t.words) { setFinding(false); t.setWords(""); } else startFind(); }} /></span>
        <More canUndo={t.canUndo && write} onUndo={() => void t.undo()} onRename={team.mayWrite && write ? () => setNaming(true) : undefined} onRemoved={t.removed && write ? () => setRemoved(true) : undefined} onCopy={() => onCopy(copyOf(table, t.placed))} onTakeOff={canTakeOff ? openTake : undefined} />
      </>}
    </div>
    <div class="line"><Line t={t} id={table.id} place={team.place} columns={table.columns.length} by={table.by.id === team.me.id ? "" : table.by.name} /></div>
    <main class="work" aria-label={table.name}>
      {!sheet ? <Waiting unopened={t.unopened} retry={t.retry} />
        : t.unseen ? <div class="center" role="status"><Icon name="cloudoff" size={22} /><p>This table was never opened on this device, so its rows are not here yet. They come when you are back online.</p><Button onClick={onHome}>All tables</Button></div>
        : words && !rows.length ? <div class="center" role="status"><Icon name="search" size={22} /><p>No row has “{words}”.</p><Button onClick={() => { t.setWords(""); setFinding(false); }}>Show every row</Button></div>
          : <div class="table-side"><div class="table-area">
            <Grid sheet={sheet} rows={rows} sort={t.sort} onSort={t.setSort} name={table.name} words={words || undefined} gridRef={grid} place={scrolled} onPlace={setScrolled} live={t.live}
              {...(write ? { onEdit: t.type, onEdits: (cells: { row: number; col: number; text: string }[]) => void t.typeAll(cells), onAddRow: t.addRow, onRows: (rows: number[], row: number, at: { x: number; y: number }, more: GridRowsMore) => setRowMenu({ rows, row, at, more, key: performance.now() }) } : {})} />
          </div></div>}
    </main>
    {/* Not announced as people move: there to be read when somebody wants to know. */}
    {t.peers.length > 0 && <p class="sr-only">{t.peers.map((p) => `${p.name} is ${p.typing ? "typing in" : "on"} ${table.columns[p.col]?.name || `column ${p.col + 1}`}, row ${t.live.number(p.row)}.`).join(" ")}</p>}
    {sheet && !t.unseen && <span class="sr-only" role="status">{rows.length !== all.length ? `${rows.length.toLocaleString("en-US")} of ${count(all.length, "row")}` : ""}</span>}
    {rowMenu && write && <RowMenu key={rowMenu.key} count={rowMenu.rows.length} at={rowMenu.at} onInsert={(below) => void t.insertRow(rowMenu.row, below).then(go)} onDuplicate={() => void t.duplicateRows(rowMenu.rows).then(go)} {...rowMenu.more} onRemove={() => void t.removeRows(rowMenu.rows)} onClose={() => setRowMenu(null)} />}
    {naming && <Rename team={team} table={table} onClose={() => setNaming(false)} />}
    {removed && t.removed && <DeletedShared past={t.removed} what="rows" place={team.place} there={() => false} describe={(some) => removedWords(some, table.columns)}
      sure="Delete it for good? Nobody can bring it back then." onBack={(g) => t.bringBack(g.value)} onClose={() => setRemoved(false)} />}
    {takeAsked && <Dialog alert title={`Take “${table.name}” off?`} sub={`It goes away for everyone in ${team.place}. For 30 days it can be brought back from “Recently deleted tables” on the first page.`} width={400} onClose={() => { closeTake(); }}
      footer={<><Button onClick={() => { closeTake(); }}>Keep it</Button><Button kind="danger" onClick={() => { if (closeTake()) onTakeOff(table); }}>Take it off</Button></>} />}
  </>;
}

/** Another name for the table. Whoever may change what is in it may change this too, as with a file two people share. */
function Rename({ team, table, onClose }: { team: TeamTables; table: Listed; onClose: () => void }) {
  const [name, setName] = useState(table.name), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const go = async () => {
    if (busy) return;
    const next = nameFor(name);
    if (!next) { setError("Give the table a name."); return; }
    if (next === table.name) { onClose(); return; }
    setBusy(true);
    try { await team.rename(table, next); told("renamed it", { key: table.id, title: next }); onClose(); }
    catch (e) { setBusy(false); setError(`${roomWords(e)} The name was not changed.`); }
  };
  return (
    <Dialog title="Rename the table" sub={`Everyone in ${team.place} sees the new name.`} width={400} typed={[name]} onClose={busy ? () => { /* it is on its way */ } : onClose}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Renaming…" onClick={() => void go()}>Rename</BusyButton></>}>
      <Field label="Name" value={name} onInput={(v) => { setName(v.slice(0, 80)); setError(""); }} onEnter={() => void go()} error={error || undefined} autoFocus />
    </Dialog>
  );
}

const MORE_W = 232;
function More({ canUndo, onUndo, onRename, onRemoved, onCopy, onTakeOff }: { canUndo: boolean; onUndo: () => void; onRename?: () => void; onRemoved?: () => void; onCopy: () => void; onTakeOff?: () => void }) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  const pick = (go: () => void) => () => { setAt(undefined); go(); };
  return <>
    <IconButton icon="more" label="More" haspopup="menu" expanded={!!at} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? undefined : { x: Math.max(8, r.right - MORE_W), y: r.bottom + 4 }); }} />
    {at && <Popover x={at.x} y={at.y} width={MORE_W} label="More" onClose={() => setAt(undefined)}>
      {canUndo && <><MenuItem icon="undo" shortcut={formatShortcut("Mod+Z")} onClick={pick(onUndo)}>Undo</MenuItem><MenuSep /></>}
      {onRename && <MenuItem icon="edit" onClick={pick(onRename)}>Rename…</MenuItem>}
      <MenuItem icon="copy" onClick={pick(onCopy)}>Save a copy…</MenuItem>
      {onRemoved && <MenuItem icon="history" onClick={pick(onRemoved)}>Recently deleted…</MenuItem>}
      {onTakeOff && <MenuItem icon="trash" onClick={pick(onTakeOff)}>Take it off…</MenuItem>}
    </Popover>}
  </>;
}

function Waiting({ unopened, retry }: { unopened: boolean; retry: () => void }) {
  const slow = useDelayed(true, 250);
  if (unopened) return <div class="center" role="alert"><Icon name="cloudoff" size={22} /><p>Mini could not reach your team, so this table did not open.</p><Button kind="primary" onClick={retry}>Try again</Button></div>;
  return slow ? <div class="center" role="status"><Spinner size={18} label="" /><p>Opening the table…</p></div> : null;
}

/** The tables whose first line was read and put away, for as long as the app is open. */
const read = new Set<string>();
/** One line at a time, the most important first: words that would be lost, then what holds for the whole table. */
function Line({ t, id, place, columns, by }: { t: TeamRows; id: string; place: string; columns: number; by: string }) {
  const { lost } = t, [seen, setSeen] = useState(read.has(id));
  if (lost) return <Banner key={lost.key} layout="bleed" tone="warn" title={lost.title} onDismiss={() => t.settle(lost.key)}
    action={<>{lost.again && t.mayWrite && <Button size="sm" onClick={() => { t.settle(lost.key); lost.again?.act(); }}>{lost.again.label}</Button>}<CopyWords words={lost.words} /></>}>You wrote: “{lost.words.length > 160 ? `${lost.words.slice(0, 160)}…` : lost.words}”</Banner>;
  if (t.status === "access-removed") return <Banner layout="bleed" tone="warn" icon="lock" title={`You no longer have access to ${place}.`}>This is the table as you last saw it.</Banner>;
  if (t.unseen) return null;
  if (t.status === "offline") return <Banner layout="bleed" tone="info" role="status" icon="cloudoff">{t.mayWrite ? "Offline. Your changes wait on this device and go to your team when you are back." : "Offline. This is the table as you last saw it."}</Banner>;
  if (!t.sheet) return null;
  if (!t.mayWrite) return <Banner layout="bleed" tone="info" role="note" icon="eye">You can look at this table but not change it. Save a copy to work on your own. <AskForAccess collab={mini.collab} /></Banner>;
  return seen ? null : <Banner layout="bleed" tone="info" role="note" icon="users" onDismiss={() => { read.add(id); setSeen(true); }}>{by ? `${by} shared this with ${place}. ` : ""}What anyone changes here, everyone in {place} sees right away. The {columns === 1 ? "column stays as it is" : "columns stay as they are"}.</Banner>;
}

function CopyWords({ words }: { words: string }) {
  const [done, setDone] = useState(false);
  return <Button size="sm" kind="ghost" onClick={() => { void navigator.clipboard?.writeText(words).then(() => setDone(true), () => { /* the words are on screen to select */ }); }}>{done ? "Copied" : "Copy your words"}</Button>;
}
