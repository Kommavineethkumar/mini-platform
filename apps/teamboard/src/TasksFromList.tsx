// Tasks from a list: a box to paste lines into, then the lines as tasks to check, then adding them one after another
// through the board's own create. It stops at the first one that fails and keeps the rest. Before a task that failed is sent
// again, the board is read to see whether it got there after all, so trying again never adds it twice. The board's own menu
// opens it with Labs' Tasks from a list on; a list another app sent (AddArrived.tsx) opens it at its second step.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Chip, Dialog, ErrorNote, Icon, Select } from "@mini/kit";
import { explain, missingRequired } from "./core";
import type { Column, FieldDef, FieldValues, Person, Task } from "./core";
import { FieldControl } from "./fields";
import { LIST_MAX, LIST_TITLE_MAX, dayWords, parseList, putBack, rowLine } from "./listTasks";
import type { ListRow } from "./listTasks";
import { mayHaveSaved } from "./severalTasks";

export interface ListItem { title: string; column: string; person: string | null; due: string | null; notes: string | null; fields: FieldValues; labels?: string[]; /** Said to have been made by an app and not in the person's own words. */ via?: string }

/** The last task whose adding went unanswered: it may be on the board all the same. `key` is its line in the list. */
export interface UnsureItem { key: number; item: ListItem; before: ReadonlySet<string> }

export interface TasksFromListProps {
  /** The columns a new task may go into, the usual one first in `column`. */
  columns: Column[]; column: string;
  people: Person[]; meId: string; agents: string[]; today: string; personal: boolean; filtering: boolean;
  /** Fields every new task on this board needs. */
  required: FieldDef[];
  tasks: Task[];
  /** What is still in the box, kept while the board is open. */
  draft: { current: string };
  /** The list another app sent: it opens on the lines as tasks, says where they came from, and can go back to one task for all of it. */
  sent?: { from: ComponentChildren; one: (() => void) | undefined; onTouch: () => void };
  /** Kept as long as the draft, so closing the box and opening it again still never adds a task twice. */
  unsure: { current: UnsureItem | null };
  /** Adds one task and shows it on the board. Throws when the board did not confirm it. */
  onAdd: (item: ListItem) => Promise<Task>;
  /** The board as it is now, read again. */
  onRead: () => Promise<Task[]>;
  /** A task that turned out to be there after all. */
  onFound: (t: Task) => void;
  /** Some were added: `n` of them, and nothing is under way any more. */
  onAdded: (n: number, column: string) => void;
  onClose: () => void;
}

const tasksWord = (n: number): string => `${n} ${n === 1 ? "task" : "tasks"}`;
const lineCount = (text: string): number => text.split(/\r\n|\r|\n/).filter((l) => l.trim()).length;

export function TasksFromList(p: TasksFromListProps) {
  const [text, setText] = useState(p.draft.current);
  const [first] = useState(() => (p.sent ? parseList(p.draft.current, p) : null));
  const [rows, setRows] = useState<ListRow[] | null>(first?.rows.length ? first.rows : null);
  const [rest, setRest] = useState({ text: first?.rest ?? "", count: first?.restCount ?? 0 });
  const [column, setColumn] = useState(p.column);
  const [values, setValues] = useState<FieldValues>({});
  const [added, setAdded] = useState<ReadonlySet<number>>(new Set());
  const [current, setCurrent] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const parsed = useRef<ReadonlyMap<number, ListRow>>(new Map(first?.rows.map((r) => [r.key, r])));
  const running = useRef(false);
  const stop = useRef(false);
  const { unsure } = p;
  const live = useRef(true);
  const status = useRef<HTMLParagraphElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { live.current = true; return () => { live.current = false; stop.current = true; }; }, []);
  // Each step starts where its words are.
  const step = rows ? "check" : "write";
  const firstStep = useRef(true);
  useEffect(() => {
    if (firstStep.current) { firstStep.current = false; return; }
    (rows ? status.current : box.current)?.focus();
  }, [step]);

  const busy = current !== null;
  const waiting = rows?.filter((r) => r.include && !added.has(r.key)) ?? [];
  const missing = missingRequired(p.required, values);
  const untitled = waiting.some((r) => !r.title.trim());
  /** The line that may be on the board already: it stays as it was sent until that is known. */
  const unsureKey = rows && !busy ? unsure.current?.key ?? null : null;
  const columnName = p.columns.find((c) => c.id === column)?.name ?? "this column";
  const taken = new Set(p.tasks.map((t) => t.title.trim().toLowerCase()));

  const write = (value: string) => { setText(value); p.draft.current = value; };
  const check = () => {
    const list = parseList(text, p);
    if (!list.rows.length) { setNote("There is no line with words in it yet."); box.current?.focus(); return; }
    parsed.current = new Map(list.rows.map((r) => [r.key, r]));
    // A task that may be there already is still looked for when its line comes back.
    const u = unsure.current, again = u && list.rows.find((r) => r.title === u.item.title.replace(/\s+/g, " "));
    unsure.current = u && again ? { ...u, key: again.key } : null;
    if (u && again && p.columns.some((c) => c.id === u.item.column)) setColumn(u.item.column);
    setNote(""); setError(null); setAdded(new Set()); setRest({ text: list.rest, count: list.restCount }); setRows(list.rows);
  };
  /** What is not on the board yet, as text. */
  const left = (done: ReadonlySet<number>) => [...(rows ?? []).filter((r) => !done.has(r.key)).map((r) => rowLine(r, parsed.current.get(r.key))), ...(rest.text ? [rest.text] : [])].join("\n");
  const back = () => { write(left(added)); setRows(null); setError(null); };
  const close = () => {
    if (running.current) { stop.current = true; return; } // the one under way is finished first
    if (rows) p.draft.current = left(added);
    p.onClose();
  };
  const edit = (key: number, change: (r: ListRow) => ListRow) => { if (running.current) return; p.sent?.onTouch(); setRows((list) => list?.map((r) => (r.key === key ? change(r) : r)) ?? null); };

  /** Whether the task that failed is on the board after all, in any column: someone may have moved it on. Null: the board could not be read. */
  const arrived = async (u: UnsureItem): Promise<Task | null | undefined> => {
    let now: Task[];
    try { now = await p.onRead(); } catch { return null; }
    return now.find((t) => !u.before.has(t.id) && t.title === u.item.title && (!p.meId || t.createdBy?.id === p.meId));
  };

  const add = async () => {
    if (running.current || !rows || !waiting.length || missing.length || untitled) return;
    running.current = true; stop.current = false; p.sent?.onTouch();
    setError(null); setNote("");
    const done = new Set(added);
    const known = new Set(p.tasks.map((t) => t.id));
    // The box is kept in step, so a list that is cut off half-way does not come back with what was added.
    const mark = (r: ListRow, title: string) => { done.add(r.key); p.draft.current = left(done); setAdded(new Set(done)); setRows((list) => list?.map((x) => (x.key === r.key ? { ...x, title } : x)) ?? null); };
    const start = done.size;
    let failed: string | null = null;
    for (const r of waiting) {
      if (stop.current || !live.current) break;
      setCurrent(r.key);
      let u = unsure.current?.key === r.key ? unsure.current : null;
      let why = "";
      // It failed the last time: look before it is sent again.
      let there = u ? await arrived(u) : undefined;
      if (there === undefined) u = null;
      if (!u) {
        u = { key: r.key, item: { title: r.title.trim(), column, person: r.who?.id ?? null, due: r.due?.day ?? null, notes: r.notes, fields: values }, before: new Set(known) };
        try { known.add((await p.onAdd(u.item)).id); unsure.current = null; mark(r, u.item.title); continue; }
        catch (e) {
          why = explain(e);
          if (!mayHaveSaved(e)) { unsure.current = null; failed = `“${u.item.title}” was not added. ${why}`; break; }
        }
        there = await arrived(u);
      }
      if (there) { unsure.current = null; known.add(there.id); if (live.current) p.onFound(there); mark(r, u.item.title); continue; }
      unsure.current = u;
      failed = there === null ? `${why ? `${why} ` : ""}The board could not be read to see whether “${u.item.title}” was added, so it was not sent again.` : `“${u.item.title}” may not have been added. ${why} Mini looks for it on the board first.`;
      break;
    }
    running.current = false;
    if (done.size > start) p.onAdded(done.size - start, column);
    if (!live.current) return;
    setCurrent(null);
    setError(failed);
    const over = (rows ?? []).some((r) => r.include && !done.has(r.key));
    if (over) { if (!failed) setNote(`Stopped. ${tasksWord(done.size)} added, the rest are still here.`); return; }
    if (rest.count) {
      write(rest.text);
      setNote(`${tasksWord(done.size)} added to ${columnName}. ${rest.count === 1 ? "This line is" : `These ${rest.count} lines are`} left from your list.`);
      setRows(null);
      return;
    }
    p.draft.current = ""; unsure.current = null;
    p.onClose();
  };

  if (!rows) {
    const n = lineCount(text);
    return (
      <Dialog title="Add from a list" width={560} onClose={close}
        footer={<><Button onClick={close}>Cancel</Button><Button kind="primary" disabled={!n} onClick={check}>Check the list</Button></>}>
        <div class="lst">
          <p class="lst-note" role="status">{note}</p>
          <label class="lbl" for="lst-text">One task per line</label>
          <textarea id="lst-text" ref={box} class="inp notes" rows={10} value={text} aria-describedby="lst-hint" placeholder={p.personal ? "Send the slides, due Fri" : "Send the slides @name, due Fri"} onInput={(e) => write(e.currentTarget.value)} />
          <p id="lst-hint" class="lst-hint muted">Paste lines from a note or a spreadsheet column. Bullets, numbers and checkboxes are taken off.
            {p.personal ? " End a line with “due Fri” or a date to set when." : " End a line with @name to give it to someone here, and with “due Fri” or a date to set when."} You see every task before it is added.</p>
          {n > LIST_MAX && <p class="lst-hint" role="status">{n} lines. The first {LIST_MAX} go first, and the rest wait here.</p>}
        </div>
      </Dialog>
    );
  }

  const total = added.size + waiting.length;
  const give = !p.personal && waiting.some((r) => r.who && r.who.id !== p.meId);
  return (
    <Dialog title={p.sent ? "Add as tasks" : "Add from a list"} sub={p.sent?.from} first={p.sent && ".df .btn.primary:not([disabled])" /* a list that was sent is ready to add */} width={600} onClose={close}
      footer={busy
        ? <><span class="lst-prog" role="status">Adding {Math.min(added.size + 1, total)} of {total}</span><Button onClick={() => { stop.current = true; setNote("Stopping after this one."); }}>Stop</Button></>
        : <>{!p.sent ? <Button onClick={back}>Back to the text</Button> : <>{p.sent.one && added.size === 0 && unsureKey === null && <Button onClick={p.sent.one}>Make one task</Button>}<span class="grow" /><Button onClick={close}>Cancel</Button></>}<Button kind="primary" disabled={!waiting.length || missing.length > 0 || untitled} onClick={() => void add()}
            label={missing.length ? `Fill in ${missing.map((m) => m.name).join(", ")} first` : undefined}>{error ? `Try again, ${tasksWord(waiting.length)}` : added.size ? `Add the other ${waiting.length}` : `Add ${tasksWord(waiting.length)}`}</Button></>}>
      <div class="lst">
        <p ref={status} class="lst-note" tabIndex={-1} role="status">{note || (added.size ? `${added.size} of ${total} added.` : `${tasksWord(p.sent ? waiting.length : rows.length)} from ${p.sent ? "the" : "your"} list. Change or leave out any of them.`)}
          {!added.size && rest.count > 0 && ` ${rest.count} more ${rest.count === 1 ? "line waits" : "lines wait"} until these are added.`}</p>
        {error && <ErrorNote error={error} />}
        <Select label="Add them to" value={column} options={p.columns.map((c) => ({ value: c.id, label: c.name }))} onChange={setColumn} disabled={busy || added.size > 0 || unsureKey !== null} />
        {p.required.length > 0 && <fieldset class="lst-req" disabled={busy}>
          <legend>For every task in this list</legend>
          <p class="lst-hint muted">This board asks for {p.required.length === 1 ? "this" : "these"} on each new task. Set it once here, and change single tasks later on their own page.</p>
          {p.required.map((d) => { const id = `lst-${d.id}`; return (
            <div class="quick-f" key={d.id}>
              <label id={`${id}-l`} for={id} class="lbl">{d.name} <span class="req" aria-hidden="true">*</span><span class="sr-only"> required</span></label>
              <FieldControl def={d} value={values[d.id]} onChange={(v) => { if (!running.current) setValues((x) => ({ ...x, [d.id]: v })); }} people={p.people} agents={p.agents} meId={p.meId} id={id} disabled={busy} />
            </div>
          ); })}
        </fieldset>}
        <ul class="lst-rows" aria-label="Tasks from your list">{rows.map((r) => {
          const there = added.has(r.key), held = r.key === unsureKey;
          const hint = held ? "This one may be on the board already." : r.done && !r.include ? "Ticked off in your list, so it is left out." : r.include && !there && taken.has(r.title.trim().toLowerCase()) ? "A task with this title is already on the board." : r.hint;
          return (
            <li key={r.key} class="lst-row" data-off={r.include ? undefined : ""} data-added={there ? "" : undefined}>
              {there ? <span class="lst-ok"><Icon name="check" size={14} /></span>
                : <Checkbox checked={r.include} disabled={busy} label={<span class="sr-only">Include “{r.title}”</span>} onChange={(v) => edit(r.key, (x) => ({ ...x, include: v }))} />}
              <div class="lst-main">
                {there ? <span class="lst-t">{r.title}<span class="sr-only"> added</span></span>
                  : <input class="inp" aria-label={`Title of task ${r.key}`} value={r.title} maxLength={LIST_TITLE_MAX} readOnly={busy || held} aria-invalid={r.include && !r.title.trim() ? true : undefined}
                      onInput={(e) => { const title = e.currentTarget.value; edit(r.key, (x) => ({ ...x, title })); }} />}
                {(r.who || r.due || hint || current === r.key) && <div class="lst-more">
                  {r.who && <Chip size="sm" icon="user" {...(there || busy || held ? {} : { onRemove: () => edit(r.key, (x) => putBack(x, "who")), removeLabel: `Do not give it to ${r.who.name}` })}>{r.who.name}</Chip>}
                  {r.due && <Chip size="sm" icon="cal" {...(there || busy || held ? {} : { onRemove: () => edit(r.key, (x) => putBack(x, "due")), removeLabel: "No due date" })}>Due {dayWords(r.due.day, p.today)}</Chip>}
                  {hint && <span class="lst-hint muted">{hint}</span>}
                  {current === r.key && <span class="lst-hint">Adding</span>}
                </div>}
              </div>
            </li>
          );
        })}</ul>
        <p class="lst-hint muted">{p.sent && p.personal ? "They stay on your personal board, on this device. " : ""}{give ? "People you give a task to get the board’s usual notice. " : ""}{p.filtering ? "The board is filtered, so some of these may not show there. " : ""}There is no undo for a whole list: a task you do not want is deleted on its own page.</p>
      </div>
    </Dialog>
  );
}
