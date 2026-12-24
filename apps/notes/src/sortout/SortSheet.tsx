// The sheet of "Sort this out…": the note's lines that are something to do, somewhere to be, or decided, each with what it becomes,
// all of it to change; one press makes them, and one Undo (Mini's toast) takes them back. The reading is in model.ts, the making in make.ts.
import { Button, DateField, ErrorNote, Icon, NumberField, Select, Sheet, Spinner, TimeField, useKeepClear } from "@mini/kit";
import { mini, type Context } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { MEETING_KEY, decidedDay, decidedWords } from "../board/decided";
import { TITLE_MAX, fromNote, titleWith, type BoardNow } from "../board/model";
import { boardKey, readBoard, readSent, settleOpen, why, type BoardDeps } from "../board/send";
import { dateOf, dayOf } from "../todos/model";
import { makeRow, readPlanned, stamps, type Got, type Made } from "./make";
import { madeWords, rowProblem, sortOut, turned, type Kind, type SortRow } from "./model";
import "../board/board.css";
import "./sortout.css";

type Went = Exclude<Got, { is: "failed" }> | { is: "making"; waiting?: boolean } | { is: "failed"; why: string };
interface Ready { rows: SortRow[]; more: number; board: BoardNow | null; schedule: boolean; decided: string | null; seen: Set<string>; /** What could not be read, in words. */ off: string | null }

export interface SortSheetProps {
  noteId: string; text: string; written: number; updated: number | undefined; at: Context; personal: boolean; me: string | null; deps: BoardDeps;
  /** Which of the two are installed and let Notes in. */
  has: { board: boolean; schedule: boolean };
  /** The place and the note the sheet was opened for are still the ones shown. */
  here: () => boolean;
  /** Made: Mini says so with an Undo. */
  onMade: (made: Made, said: string) => void;
  /** Opens "Add to-dos to Board", for a board that asks for more. */
  toBoard?: (() => void) | undefined;
  open: (what: { task: string } | { day: string }) => void;
  onClose: () => void;
}

const NAMES: Record<Kind, string> = { task: "Task", event: "Event", stay: "Keep in note" };
const dayWords = (day: string): string => dateOf(day).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

export function SortSheet(p: SortSheetProps) {
  const [ready, setReady] = useState<Ready | null>(null);
  const [went, setWent] = useState<ReadonlyMap<number, Went>>(new Map());
  const [busy, setBusy] = useState<{ n: number; of: number } | null>(null);
  const [tried, setTried] = useState(false);
  const [said, setSaid] = useState("");
  const live = useRef(true), stop = useRef<AbortController | null>(null), made = useRef<Made>({ noteId: p.noteId, tasks: [], events: [] });
  const status = useRef<HTMLParagraphElement>(null), body = useRef<HTMLDivElement>(null);
  const today = dayOf(new Date()), key = boardKey(p.at), from = fromNote(p.text);
  useEffect(() => () => { live.current = false; stop.current?.abort(); }, []);
  useEffect(() => {
    void (async () => {
      let off: string | null = null, board: BoardNow | null = null, sent: Awaited<ReturnType<typeof readSent>> = [];
      try { if (p.has.board) { board = await readBoard(p.deps, p.personal); sent = await settleOpen(p.deps, p.noteId, await readSent(p.deps, p.noteId, key), board.tasks); } }
      catch (e) { board = null; off = `Board could not be read, so no tasks are offered. ${why(e)}`; }
      // Without this answer an event may be offered that is there already; Schedule itself then says so and adds none.
      const planned = p.has.schedule ? await readPlanned(p.deps.call, p.noteId).catch(() => []) : null;
      const meetings = await p.deps.kv.get(MEETING_KEY).catch(() => null);
      if (!live.current) return;
      const decided = decidedWords(decidedDay(p.text, { id: p.noteId, createdAt: p.written, updatedAt: p.updated }, meetings, today), p.personal ? from : null, today);
      const asks = !!board?.needs.length;
      const { rows, more } = sortOut(p.text, { now: Date.now(), written: p.written, me: p.me, board: asks ? null : board, sent, planned });
      setReady({ rows, more, board, schedule: planned !== null, decided, seen: new Set(sent.map((s) => s.key)), off });
    })();
  }, []);
  // The sheet is up before Board has answered: the keyboard goes to the first line once it is there.
  useEffect(() => { if (ready) body.current?.querySelector<HTMLElement>("input, select, button")?.focus({ preventScroll: true }); }, [!!ready]);
  // What needs the person's OK is asked while this is open: the notice rests above the footer's buttons, not on them.
  useKeepClear(mini.ui, () => status.current?.closest<HTMLElement>(".df") ?? null);

  const needs = ready?.board?.needs ?? [], canTask = !!ready?.board && !needs.length, canEvent = !!ready?.schedule;
  const rows = ready?.rows ?? [], offered = rows.filter((r) => !r.there), there = rows.filter((r) => r.there);
  const isMade = (r: SortRow) => { const w = went.get(r.line); return w?.is === "added" || w?.is === "there"; };
  const todo = offered.filter((r) => r.is !== "stay" && !isMade(r)), tasks = todo.filter((r) => r.is === "task").length, events = todo.length - tasks;
  const bad = todo.filter((r) => rowProblem(r, Date.now()));
  const edit = (line: number, change: (r: SortRow) => SortRow) => { if (!busy) setReady((s) => s && { ...s, rows: s.rows.map((r) => (r.line === line ? change(r) : r)) }); };
  const mark = (line: number, w: Went) => { if (live.current) setWent((m) => new Map(m).set(line, w)); };

  const make = async () => {
    if (busy || !ready || !todo.length) return;
    setTried(true); setSaid("");
    if (bad.length) { setTimeout(() => body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0); return; }
    const ends = new AbortController(); stop.current = ends;
    let failed = 0, done = 0;
    for (const [i, r] of todo.entries()) {
      if (ends.signal.aborted || !p.here()) break;
      if (live.current) setBusy({ n: i + 1, of: todo.length });
      mark(r.line, { is: "making" });
      const got = await makeRow(p.deps, r, { noteId: p.noteId, board: key, today, text: p.text, decided: ready.decided, seen: ready.seen, tasks: ready.board?.tasks ?? [], signal: ends.signal, waiting: (w) => mark(r.line, { is: "making", waiting: w }) });
      mark(r.line, got);
      if (got.is === "failed") failed++; else done++;
      if (got.is === "added") { if (r.is === "task") made.current.tasks.push({ id: got.id, stamp: null }); else made.current.events.push({ id: got.id, version: got.version ?? null }); }
    }
    const at = await stamps(p.deps.call, made.current.tasks.map((t) => t.id));
    made.current.tasks = made.current.tasks.map((t) => ({ ...t, stamp: at.get(t.id) ?? t.stamp }));
    const words = madeWords(made.current.tasks.length, made.current.events.length);
    const all = !failed && done === todo.length;
    if (words) p.onMade(made.current, `${words} made from ${from ? `“${from.length > 40 ? `${from.slice(0, 39).trimEnd()}…` : from}”` : "this note"}`);
    if (!live.current) return;
    if (all) { p.onClose(); return; }
    setBusy(null);
    setSaid(`${words ? `${words} made. ` : ""}${failed ? `${failed} not made.` : "Stopped."}`);
    setTimeout(() => { if (document.activeElement === document.body || !document.activeElement?.isConnected) status.current?.focus(); }, 0);
  };

  const line = busy ? [...went.values()].some((w) => w.is === "making" && w.waiting) ? "Waiting for your OK in Requests." : `Making ${busy.n} of ${busy.of}` : said || (tried && bad.length ? `${bad.length === 1 ? "One line needs" : `${bad.length} lines need`} a look first.` : "");
  const where = [canTask && (p.personal ? "Tasks go to your own board." : `Tasks go to ${ready?.board?.name ?? "the team"}. Everyone there sees them, and only Board deletes them.`), canEvent && "Events go to your Schedule, where only you see them.", "The note is not changed."].filter(Boolean).join(" ");
  const making = offered.filter((r) => r.is !== "stay"), staying = offered.filter((r) => r.is === "stay");
  // The row goes to the other part of the sheet, and the keyboard with it.
  const turn = (line: number, to: Kind) => { edit(line, (x) => turned(x, to)); setTimeout(() => body.current?.querySelector<HTMLElement>(`[data-line="${line}"] :is(select, button)`)?.focus(), 0); };
  const label = madeWords(tasks, events);
  return (
    <Sheet title="Sort this out" sub={from ? `From ${from}` : undefined} width={600} scrim onClose={() => { stop.current?.abort(); p.onClose(); }} footer={<>
      <p ref={status} class="nb-said" role="status" tabIndex={-1}>{line}</p>
      {busy ? <Button onClick={() => stop.current?.abort()}>Stop</Button>
        : label || !ready ? <Button kind="primary" disabled={!ready} onClick={() => void make()}>{ready ? `Make ${label}` : "Make"}</Button>
          : <Button onClick={p.onClose}>Close</Button>}
    </>}>
      {!ready ? <p class="nb-say" role="status"><Spinner color="currentColor" label="" /> Reading the note</p> : <div ref={body} class="so-body">
        {ready.off && <ErrorNote error={ready.off} />}
        {needs.length > 0 && <p class="nb-hint" role="note">This board asks for {needs.map((n) => n.name).join(", ")} on every new task, so tasks are not made here.{p.toBoard && <> <button type="button" class="nb-link" onClick={p.toBoard}>Add to-dos to Board</button> asks for it.</>}</p>}
        {offered.length > 0 && <p class="nb-hint">{where}</p>}
        {making.length > 0 && <ul class="so-rows" aria-label="To make">{making.map((r) => (
          <Line key={r.line} row={r} went={went.get(r.line)} busy={!!busy} canTask={canTask} canEvent={canEvent} people={p.personal ? [] : ready.board?.people ?? []} me={p.me}
            problem={tried ? rowProblem(r, Date.now()) : null} edit={(f) => edit(r.line, f)} turn={(to) => turn(r.line, to)} open={p.open} />
        ))}</ul>}
        {staying.length > 0 && <section class="so-stays" aria-label="Stays in the note">
          <h3>Stays in the note</h3>
          <ul class="so-rows">{staying.map((r) => <li key={r.line} class="so-stay" data-line={r.line}>
            <div class="so-main"><span class="so-t">{r.title}</span>{(r.hint || r.as !== "Line") && <span class="nb-hint">{[r.as === "Line" ? "" : r.as, r.hint ?? ""].filter(Boolean).join(". ")}</span>}</div>
            {canTask && <Button size="sm" kind="ghost" disabled={!!busy} label={`Make “${r.title}” a task`} onClick={() => turn(r.line, "task")}>Task</Button>}
            {canEvent && <Button size="sm" kind="ghost" disabled={!!busy} label={`Make “${r.title}” an event`} onClick={() => turn(r.line, "event")}>Event</Button>}
          </li>)}</ul>
        </section>}
        {ready.more > 0 && <p class="nb-hint">{ready.more} more {ready.more === 1 ? "line does" : "lines do"} not fit here. Sort these out first, then open this again.</p>}
        {!rows.length && <div class="so-none"><p class="nb-say">There is nothing here to make a task or an event of yet.</p><p class="nb-hint">To-dos, lines under a heading such as Actions, and lines with a day and a time (“Site visit Tuesday 3pm”) are offered. Decisions and questions stay in the note.</p></div>}
        {there.length > 0 && <section class="nb-there so-there" aria-label="There already">
          <div class="nb-head"><h3>There already</h3></div>
          <ul class="nb-rows">{there.map((r) => <There key={r.line} row={r} open={p.open} />)}</ul>
        </section>}
      </div>}
    </Sheet>
  );
}

function There({ row: r, open }: { row: SortRow; open: SortSheetProps["open"] }) {
  const t = r.there;
  if (!t) return null;
  return <li class="nb-row"><span class="nb-mark"><Icon name={t.app === "board" ? "kanban" : "cal"} size={14} /></span>
    <div class="nb-main"><span class="nb-t">{r.title}</span><span class="nb-hint">{t.app === "board" ? ["On Board", t.column].filter(Boolean).join(" · ") : `On your Schedule · ${dayWords(t.day)}`}</span></div>
    <Button size="sm" kind="ghost" label={`Open “${r.title}”`} onClick={() => open(t.app === "board" ? { task: t.id } : { day: t.day })}>Open</Button></li>;
}

function Line({ row: r, went, busy, canTask, canEvent, people, me, problem, edit, turn, open }: {
  row: SortRow; went: Went | undefined; busy: boolean; canTask: boolean; canEvent: boolean; people: BoardNow["people"]; me: string | null; problem: string | null;
  edit: (change: (r: SortRow) => SortRow) => void; turn: (to: Kind) => void; open: SortSheetProps["open"];
}) {
  const [dated, setDated] = useState(false);
  const box = useRef<HTMLLIElement>(null);
  if (went?.is === "added" || went?.is === "there") {
    const board = r.is === "task";
    return <li class="so-row"><span class="so-made"><Icon name="check" size={14} /> {board ? "On Board" : "On your Schedule"}</span>
      <div class="so-parts"><span class="so-t">{r.title}</span>{(!board || went.is === "added") && <Button size="sm" kind="ghost" label={`Open “${r.title}”`} onClick={() => open(board && went.is === "added" ? { task: went.id } : { day: r.date })}>Open</Button>}</div></li>;
  }
  const kinds = (["task", "event", "stay"] as const).filter((k) => k === "stay" || k === r.is || (k === "task" ? canTask : canEvent));
  const say = went?.is === "failed" ? <p class="nb-hint nb-why" role="alert">Not made. {went.why}</p> : went?.is === "making" ? <p class="nb-hint">{went.waiting ? "Waiting for your OK in Requests" : "Making it"}</p>
    : problem ? <p class="nb-hint nb-why" role="alert">{problem}</p> : r.hint ? <p class="nb-hint">{r.hint}</p> : null;
  return (
    <li ref={box} class="so-row" data-line={r.line}>
      <Select ariaLabel={`What “${r.title}” becomes`} value={r.is} disabled={busy || kinds.length < 2} options={kinds.map((k) => ({ value: k, label: NAMES[k] }))} onChange={turn} />
      <div class="so-main">
        <input class="inp" aria-label={r.is === "task" ? "Task title" : "Event name"} value={r.title} maxLength={r.is === "task" ? TITLE_MAX : 120} readOnly={busy} aria-invalid={problem && !r.title.trim() ? true : undefined}
          onInput={(e) => { const title = e.currentTarget.value; edit((x) => ({ ...x, title })); }} />
        <div class="so-parts">
          {r.is === "task" ? r.as === "Decision" ? <span class="nb-hint">Marked as a decision on Board</span> : <>
            {people.length > 0 && <Select ariaLabel={`Who “${r.title}” is for`} width={190} value={r.who ?? ""} disabled={busy}
              options={[{ value: "", label: "No one yet" }, ...people.map((q) => ({ value: q.id, label: q.id === me ? `${q.name} (you)` : q.name }))]}
              onChange={(v) => edit((x) => ({ ...x, who: v || null, title: titleWith(x.read, x.title, x.who, v || null) }))} />}
            {dated || r.due ? <DateField ariaLabel={`Due date of “${r.title}”`} width={170} value={r.due ?? ""} disabled={busy} onInput={(v) => { setDated(true); edit((x) => ({ ...x, due: /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null })); }} />
              : <Button size="sm" kind="ghost" icon="cal" disabled={busy} onClick={() => { setDated(true); setTimeout(() => box.current?.querySelector<HTMLElement>('input[type="date"]')?.focus(), 0); }}>Add a date</Button>}
          </> : <>
            <DateField ariaLabel={`Day of “${r.title}”`} width={150} value={r.date} disabled={busy} invalid={!!problem && !/^\d{4}-/.test(r.date)} onInput={(date) => edit((x) => ({ ...x, date }))} />
            <TimeField ariaLabel={`Start time of “${r.title}”`} width={100} value={r.time} disabled={busy} invalid={!!problem && !!r.title.trim()} onInput={(time) => edit((x) => ({ ...x, time: time.slice(0, 5) }))} />
            <NumberField ariaLabel={`Length of “${r.title}” in minutes`} width={100} unit="min" min={5} max={1440} value={r.minutes} disabled={busy} onInput={(v) => edit((x) => ({ ...x, minutes: v ?? 0 }))} />
          </>}
        </div>
        {say}
      </div>
    </li>
  );
}
