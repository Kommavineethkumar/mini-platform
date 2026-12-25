// The sheet of "Add to-dos to Board": the note's open to-dos as tasks to check (and under them its decisions, decided.ts), one press that adds them one after another,
// and the ones Board has already, with one press that ticks what is finished there. The rules are in model.ts, the calls and
// the record of what was sent in send.ts.
import { Button, Checkbox, DateField, ErrorNote, Field, Icon, NumberField, Select, Sheet, Spinner, useKeepClear, useMakesRoom, Waiting } from "@mini/kit";
import { mini, type Context } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { extractActionItemLines } from "../core";
import { dayOf, type Todo } from "../todos/model";
import { MEETING_KEY, boardWords, decidedDay, decidedWords, decisionLines } from "./decided";
import { TITLE_MAX, fromNote, needValue, rowsOf, taskInput, tasksWord, titleWith, type BoardNow, type Need, type Row, type Rows } from "./model";
import { addOne, boardKey, readBoard, readSent, settleOpen, why, type BoardDeps } from "./send";
import "./board.css";

/** How adding one line went. */
type Went = { is: "adding"; waiting?: boolean } | { is: "added"; id: string | null } | { is: "failed"; why: string };
interface Ready extends Rows { board: BoardNow; /** What a decision's task gets in its notes. */ decided: string | null }

/**
 * The button in the footer changes under the pointer (Add, Stop, Try again, Close), so the second click of a double click is no
 * press of its own there. Stop is also deaf for a moment after it comes, for a double or a held Enter.
 */
const once = (go: () => void) => (e: MouseEvent) => { if (e.detail < 2) go(); };
const STOP_AFTER_MS = 500;

/** As wide as its words need at the text size the person chose, and never past the row. */
const wide = (px: number) => `min(100%, calc(${px}px * var(--text-scale, 1)))`;

export interface BoardSheetProps {
  noteId: string; text: string; createdAt?: number | undefined; updatedAt?: number | undefined; at: Context | undefined; personal: boolean; me: string | null; readOnly: boolean; deps: BoardDeps;
  /** The place the sheet was opened in is still the one shown. */
  here: () => boolean;
  /** Save what is typed in the note. False: it could not be. */
  save: () => Promise<boolean>;
  /** Tick or untick a to-do through Notes' own save; answers why not, or null. */
  tick: (todo: Todo, done: boolean) => Promise<string | null>;
  openBoard: (task?: string) => void;
  onVisible: (cb: () => void) => () => void;
  onClose: () => void;
}

export function BoardSheet(p: BoardSheetProps) {
  const [ready, setReady] = useState<Ready | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [went, setWent] = useState<ReadonlyMap<number, Went>>(new Map());
  const [dated, setDated] = useState<ReadonlySet<number>>(new Set());
  const [needs, setNeeds] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<{ n: number; of: number } | null>(null);
  const [said, setSaid] = useState("");
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [ticking, setTicking] = useState(false);
  const [tickWhy, setTickWhy] = useState<string | null>(null);
  const live = useRef(true), running = useRef(false), stop = useRef(false), began = useRef(0), ends = useRef(new AbortController()), reading = useRef(0);
  const seen = useRef(new Set<string>());
  const status = useRef<HTMLParagraphElement>(null);
  const now = useRef({ text: p.text, went }); now.current = { text: p.text, went };
  const board = boardKey(p.at ?? { workspace: "" });
  const from = useMemo(() => fromNote(p.text), []);
  const today = dayOf(new Date());
  // Its name stays what it was opened as, also once everything in one of the lists is on Board.
  const name = useMemo(() => boardWords(extractActionItemLines(p.text).length > 0, decisionLines(p.text).length > 0), []);
  useEffect(() => () => { live.current = false; stop.current = true; }, []);

  const load = async () => {
    const request = ++reading.current, mine = () => live.current && request === reading.current && !running.current && p.here();
    setProblem(null);
    try {
      const [now_, before, meetings] = await Promise.all([readBoard(p.deps, p.personal), readSent(p.deps, p.noteId, board), p.deps.kv.get(MEETING_KEY).catch(() => null)]);
      const sent = await settleOpen(p.deps, p.noteId, before, now_.tasks);
      if (!mine()) return;
      seen.current = new Set(sent.map((s) => s.key));
      const next = rowsOf(now.current.text, now_, sent, { me: p.me, today, made: p.createdAt ? dayOf(new Date(p.createdAt)) : undefined });
      const day = decidedDay(now.current.text, { id: p.noteId, createdAt: p.createdAt, updatedAt: p.updatedAt }, meetings, today);
      setReady((was) => ({ ...next, board: now_, decided: decidedWords(day, p.personal ? from : null, today), rows: keepEdits(was?.rows, next.rows) }));
      // What was added here stays where it was pressed; the rest is as Board and the note say now.
    } catch (e) { if (mine()) setProblem(why(e)); }
  };
  useEffect(() => { void load(); return p.onVisible(() => { if (!running.current) void load(); }); }, []);

  // The sheet opens before Board has answered: the keyboard goes to the first control of the list once it is there.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { if (ready) body.current?.querySelector<HTMLElement>("input, select, button")?.focus({ preventScroll: true }); }, [!!ready]);

  // Each task may need the person's OK, asked while this sheet is open: the notice rests above Stop, not on it.
  useKeepClear(mini.ui, () => status.current?.closest<HTMLElement>(".df") ?? null);

  const rows = ready?.rows ?? [];
  const is = (r: Row) => went.get(r.line);
  // A line added from this sheet keeps its place in the first list; what Board had before is under it.
  const offered = rows.filter((r) => r.is === "add" || went.get(r.line)?.is === "added"), there = rows.filter((r) => !offered.includes(r));
  const todos = offered.filter((r) => !r.decision), decisions = offered.filter((r) => r.decision);
  const todo = offered.filter((r) => r.on && is(r)?.is !== "added");
  const failed = todo.length > 0 && todo.every((r) => is(r)?.is === "failed");
  const asks = ready?.board.needs ?? [], cannot = asks.filter((n) => n.type === null), empty = asks.filter((n) => n.type && !needs[n.id]?.trim());
  const untitled = todo.some((r) => !r.title.trim());
  // A decision has no box in the note to tick.
  const finished = there.filter((r) => r.task?.done && !r.decision && !ticked.has(r.line));
  const edit = (line: number, change: (r: Row) => Row) => { if (!running.current) setReady((s) => s && { ...s, rows: s.rows.map((r) => (r.line === line ? change(r) : r)) }); };
  const mark = (line: number, w: Went | null) => { if (live.current) setWent((m) => { const next = new Map(m); if (w) next.set(line, w); else next.delete(line); return next; }); };

  const add = async () => {
    if (running.current || !ready || !todo.length || empty.length || cannot.length || untitled) return;
    running.current = true; stop.current = false; began.current = performance.now(); ends.current = new AbortController(); setSaid("");
    const fields = Object.fromEntries(asks.map((n) => [n.id, needValue(n, needs[n.id] ?? "")]));
    let added = 0, not = 0, had = 0, moved = false;
    for (const [i, r] of todo.entries()) {
      if (stop.current || moved) break;
      if (!p.here()) { moved = true; break; }
      if (live.current) setBusy({ n: i + 1, of: todo.length });
      mark(r.line, { is: "adding" });
      const got = await addOne(p.deps, {
        noteId: p.noteId, board, today, words: r.text, decision: r.decision, input: taskInput(r, from, fields, ready.decided), seen: seen.current, instead: r.sent, tasks: ready.board.tasks,
        signal: ends.current.signal, waiting: (w) => mark(r.line, { is: "adding", waiting: w }),
      });
      if (got.is === "added") { added++; mark(r.line, { is: "added", id: got.id }); }
      else if (got.is === "there") { had++; mark(r.line, { is: "added", id: null }); }
      else {
        not++; mark(r.line, { is: "failed", why: got.why });
        // The next try takes the place of this one, and looks on Board first.
        const { unsure } = got;
        if (live.current) setReady((s) => s && { ...s, rows: s.rows.map((x) => (x.line === r.line ? { ...x, sent: unsure ?? (r.sent?.id === null ? null : r.sent) } : x)) });
      }
    }
    running.current = false;
    if (!live.current) return;
    setBusy(null);
    const parts = [added && `${tasksWord(added)} added to Board`, had && `${had} on Board already`, not && `${not} not added`].filter(Boolean).join(", ");
    setSaid(`${stop.current && added + not + had < todo.length ? "Stopped. " : ""}${parts || "Nothing was added"}.`);
    setTimeout(() => { if (document.activeElement === document.body || !document.activeElement?.isConnected) status.current?.focus(); }, 0);
  };

  /** Through the note's own save, one after another. What could not be ticked says why and stays offered. */
  const tickAll = async (list: Row[], done: boolean) => {
    if (ticking || !list.length) return;
    setTicking(true); setTickWhy(null);
    const ok = new Set(ticked);
    let bad: string | null = await p.save() ? null : "What you typed in this note could not be saved first, so nothing was ticked.";
    for (const r of bad ? [] : list) {
      if (!p.here()) break;
      const no = await p.tick({ key: `${p.noteId}:${r.line}:${r.text}`, noteId: p.noteId, note: from ?? "This note", line: r.line, text: r.text, shown: r.title, due: r.due }, done);
      if (no) bad = no; else if (done) ok.add(r.line); else ok.delete(r.line);
    }
    if (!live.current) return;
    setTicked(ok); setTicking(false); setTickWhy(bad);
  };

  const halt = () => { if (performance.now() - began.current < STOP_AFTER_MS) return; stop.current = true; ends.current.abort(); };
  const close = () => { stop.current = true; p.onClose(); };
  const where = p.personal ? "Tasks go to your own board on this device. Only you see them." : `Tasks go to ${ready?.board.name ?? "the team"}. Everyone there sees them.`;
  const tells = !p.personal && todo.some((r) => r.who && r.who !== p.me);
  const line = busy ? [...went.values()].some((w) => w.is === "adding" && w.waiting) ? "Waiting for your OK in Requests." : `Adding ${busy.n} of ${busy.of}` : said || (todo.length && empty.length ? `Fill in ${empty.map((n) => n.name).join(", ")} first.` : "");

  const offer = (r: Row) => (
    <Offer key={r.line} row={r} went={is(r)} people={p.personal ? [] : ready?.board.people ?? []} me={p.me} busy={!!busy} dated={dated.has(r.line) || !!r.due}
      onDate={() => setDated((s) => new Set(s).add(r.line))} edit={(f) => edit(r.line, f)} onOpen={p.openBoard} />
  );

  return (
    <Sheet title={name} sub={from ? `From ${from}` : undefined} width={520} scrim onClose={close} footer={<>
      <p ref={status} class="nb-said" role="status" tabIndex={-1}>{line}</p>
      {(ready || problem) && <Button kind="ghost" onClick={() => p.openBoard()}>Open Board</Button>}
      {busy ? <Button onClick={once(halt)}>Stop</Button>
        : todo.length || (!ready && !problem) ? <Button kind="primary" disabled={!ready || empty.length > 0 || cannot.length > 0 || untitled} onClick={once(() => void add())}>{!ready ? "Add tasks" : failed ? `Try again, ${tasksWord(todo.length)}` : `Add ${tasksWord(todo.length)}`}</Button>
          : <Button onClick={once(close)}>Close</Button>}
    </>}>
      {!ready ? problem ? <div class="nb-stop"><ErrorNote error={`Board could not be read. ${problem}`} /><Button size="sm" onClick={() => void load()}>Try again</Button></div>
        : <Waiting class="nb-say" role="status"><Spinner color="currentColor" label="" /> Reading Board</Waiting> : <div ref={body} class="nb-body">
        {offered.length > 0 && <>
          <p class="nb-say">{where}{from && todos.length > 0 && ` Each ${decisions.length ? "to-do" : "task"} says which note it is from.`}{tells && " Board tells the people you give one to."}{ready.namesStay && " Names stay in the titles, because this board is only yours."}</p>
          {asks.length > 0 && <Needs asks={asks} cannot={cannot} values={needs} people={ready.board.people} me={p.me} disabled={!!busy} onChange={(id, v) => setNeeds((x) => ({ ...x, [id]: v }))} />}
          {todos.length > 0 && <ul class="nb-rows" aria-label="To-dos to add">{todos.map(offer)}</ul>}
          {ready.more > 0 && <p class="nb-hint">{ready.more} more {ready.more === 1 ? "to-do is" : "to-dos are"} offered once these are added.</p>}
          {decisions.length > 0 && <section class="nb-there" aria-labelledby="nb-decisions">
            <div><h3 id="nb-decisions">Decisions</h3>
              <p class="nb-hint">Tick the ones to keep on Board. Each is marked as a decision there{ready.decided && `, with “${ready.decided}” in its notes`}.</p></div>
            <ul class="nb-rows">{decisions.map(offer)}</ul>
          </section>}
        </>}
        {!rows.length && <p class="nb-say">This note has {name === boardWords(true, false) ? "no open to-dos" : "nothing to add"} now.</p>}
        {there.length > 0 && <section class="nb-there" aria-label="On Board already">
          <div class="nb-head"><h3>On Board already</h3>
            {!p.readOnly && finished.length > 0 && <Button size="sm" busy={ticking} disabled={ticking || !!busy} onClick={() => void tickAll(finished, true)}>Tick {finished.length} finished in this note</Button>}
            {ticked.size > 0 && !finished.length && <span class="nb-ticked"><span role="status">Ticked {ticked.size} in this note.</span><Button size="sm" kind="ghost" disabled={ticking} onClick={() => void tickAll(there.filter((r) => ticked.has(r.line)), false)}>Undo</Button></span>}
          </div>
          {p.readOnly && finished.length > 0 && <p class="nb-hint">You can view this note but not change it, so finished ones cannot be ticked here.</p>}
          {tickWhy && <ErrorNote error={tickWhy} />}
          <ul class="nb-rows">{there.map((r) => <There key={r.line} row={r} ticked={ticked.has(r.line)} personal={p.personal} onOpen={p.openBoard} />)}</ul>
        </section>}
        {problem && <p class="nb-hint" role="status">Board could not be read again. {problem}</p>}
      </div>}
    </Sheet>
  );
}

/** Rows read again keep what the person changed in them. */
const keepEdits = (was: Row[] | undefined, next: Row[]): Row[] => !was ? next : next.map((r) => {
  const old = was.find((o) => o.line === r.line && o.text === r.text);
  return old && old.is === "add" && r.is === "add" ? { ...r, on: old.on, title: old.title, who: old.who, due: old.due } : r;
});

function Offer({ row: r, went, people, me, busy, dated, onDate, edit, onOpen }: {
  row: Row; went: Went | undefined; people: BoardNow["people"]; me: string | null; busy: boolean; dated: boolean;
  onDate: () => void; edit: (change: (r: Row) => Row) => void; onOpen: (task: string) => void;
}) {
  const box = useRef<HTMLLIElement>(null), main = useRef<HTMLDivElement>(null);
  useMakesRoom(main, r.on ? "parts" : "", ":scope > .nb-parts");
  if (went?.is === "added") {
    return <li class="nb-row nb-is-added"><span class="nb-mark"><Icon name="check" size={14} /></span>
      <div class="nb-main"><span class="nb-t">{r.title}</span><span class="nb-hint">On Board</span></div>
      {went.id && <Button size="sm" kind="ghost" label={`Open “${r.title}” on Board`} onClick={() => onOpen(went.id ?? "")}>Open</Button>}</li>;
  }
  const unnamed = r.who === null && r.read.who === null && r.read.named !== r.read.bare && people.length > 0;
  return (
    <li ref={box} class="nb-row" data-off={r.on ? undefined : ""}>
      <Checkbox checked={r.on} disabled={busy} label={<span class="sr-only">Add “{r.title}”</span>} onChange={(on) => edit((x) => ({ ...x, on }))} />
      <div ref={main} class="nb-main">
        <input class="inp" aria-label="Task title" title={r.title.length > 50 ? r.title : undefined} value={r.title} maxLength={TITLE_MAX} readOnly={busy} aria-invalid={r.on && !r.title.trim() ? true : undefined}
          onInput={(e) => { const title = e.currentTarget.value; edit((x) => ({ ...x, title })); }} />
        {r.on && !r.decision && <div class="nb-parts">
          {people.length > 0 && <Select ariaLabel={`Who “${r.title}” is for`} width={wide(190)} value={r.who ?? ""} disabled={busy}
            options={[{ value: "", label: "No one yet" }, ...people.map((q) => ({ value: q.id, label: q.id === me ? `${q.name} (you)` : q.name }))]}
            onChange={(v) => edit((x) => ({ ...x, who: v || null, title: titleWith(x.read, x.title, x.who, v || null) }))} />}
          {!people.length && r.who && <span class="nb-hint">For you</span>}
          {dated ? <DateField ariaLabel={`Due date of “${r.title}”`} width={wide(170)} value={r.due ?? ""} disabled={busy} onInput={(v) => edit((x) => ({ ...x, due: /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null }))} />
            : <Button size="sm" kind="ghost" icon="cal" disabled={busy} onClick={() => { onDate(); setTimeout(() => box.current?.querySelector<HTMLElement>('input[type="date"]')?.focus(), 0); }}>Add a date</Button>}
        </div>}
        {went?.is === "failed" ? <p class="nb-hint nb-why" role="alert">Not added. {went.why}</p>
          : went?.is === "adding" ? <p class="nb-hint">{went.waiting ? "Waiting for your OK in Requests" : "Adding"}</p>
            : r.hint && (!r.on || unnamed || r.task) && <p class="nb-hint">{r.hint}{r.task && <> <button type="button" class="nb-link" aria-label={`Open “${r.task.title}” on Board`} onClick={() => onOpen(r.task?.id ?? "")}>Open it</button></>}</p>}
      </div>
    </li>
  );
}

function There({ row: r, ticked, personal, onOpen }: { row: Row; ticked: boolean; personal: boolean; onOpen: (task: string) => void }) {
  const id = r.task?.id ?? r.sent?.id;
  const state = ticked ? "Finished, and ticked in this note" : [r.decision && "Decision", r.task ? (r.task.done ? "Finished" : r.task.column) : "On Board", personal ? null : r.task?.who].filter(Boolean).join(" · ");
  return <li class="nb-row"><span class="nb-mark" data-done={r.task?.done ? "" : undefined}><Icon name={r.task?.done ? "check" : "kanban"} size={14} /></span>
    <div class="nb-main"><span class="nb-t">{r.title}</span><span class="nb-hint">{state}</span></div>
    {id && <Button size="sm" kind="ghost" label={`Open “${r.title}” on Board`} onClick={() => onOpen(id)}>Open</Button>}</li>;
}

/** What this board asks for on every new task: set once here for all of them. */
function Needs({ asks, cannot, values, people, me, disabled, onChange }: {
  asks: Need[]; cannot: Need[]; values: Record<string, string>; people: BoardNow["people"]; me: string | null; disabled: boolean; onChange: (id: string, value: string) => void;
}) {
  const names = (list: Need[]) => list.map((n) => n.name).join(", ");
  if (cannot.length) return <p class="nb-hint nb-why" role="note">This board asks for {names(cannot)} on every new task, which can only be filled in on Board. Add these there.</p>;
  return <fieldset class="nb-needs" disabled={disabled} aria-label="For every task">
    <p class="nb-hint" aria-hidden="true">This board asks for {asks.length === 1 ? "this" : "these"} on every new task.</p>
    {asks.map((n) => {
      const value = values[n.id] ?? "", set = (v: string) => onChange(n.id, v);
      if (n.type === "date") return <DateField key={n.id} label={n.name} value={value} onInput={set} />;
      if (n.type === "number") return <NumberField key={n.id} label={n.name} value={value ? Number(value) : null} onInput={(v) => set(v === null || Number.isNaN(v) ? "" : String(v))} />;
      if (n.type === "text") return <Field key={n.id} label={n.name} value={value} onInput={set} />;
      const options = n.type === "person" ? people.map((q) => ({ value: q.id, label: q.id === me ? `${q.name} (you)` : q.name })) : n.options.map((o) => ({ value: o.id, label: o.label }));
      return <Select key={n.id} label={n.name} value={value} options={[{ value: "", label: "Choose" }, ...options]} onChange={set} />;
    })}
  </fieldset>;
}
