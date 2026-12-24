// "Add as a task": what another app sent to Board, as a task to check before it is made. Nothing is on the board until the
// person presses Add task. A task whose adding went unanswered is looked for on the board before it is sent again.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { AppIcon, Button, DateField, Dialog, ErrorNote, Field, Icon, LinkButton, Select, TextArea, modPressed } from "@mini/kit";
import { originWords, undated } from "./arrive";
import type { Arrival, Origin } from "./arrive";
import { explain, missingRequired } from "./core";
import type { Column, FieldDef, FieldValues, Person, Task } from "./core";
import { FieldControl } from "./fields";
import { LIST_NOTES_MAX, LIST_TITLE_MAX } from "./listTasks";
import { mayHaveSaved } from "./severalTasks";
import type { ListItem } from "./TasksFromList";

/** "From Notes: Launch plan" beside that app's icon, a press that opens it there when the app said how. */
export function OriginLine({ from }: { from: Origin }) {
  const words = originWords(from), back = from.back;
  if (!words) return null;
  const at = mini.hostUrl;
  return <span class="arr-from">{at ? <AppIcon src={`${at.replace(/\/+$/, "")}/api/v1/apps/${encodeURIComponent(from.app)}/icon`} size={14} fallback="link" /> : <Icon name="link" size={12} />}
    {back ? <LinkButton size="inline" tone="muted" underline="always" onClick={() => { mini.ui.openView({ app: from.app, view: back.view, params: back.params }); }}>{words}</LinkButton> : <span>{words}</span>}</span>;
}

/** The dialog's second line: none for the person's own words. */
const subOf = (from: Origin) => (originWords(from) ? <OriginLine from={from} /> : undefined);

/** The form could not be offered: why, in words, with the text still there to copy. */
export function ArrivedNowhere({ arrival, why, onRetry, onClose }: { arrival: Arrival; why: string; onRetry?: () => void; onClose: () => void }) {
  return (
    <Dialog title="Add as a task" sub={subOf(arrival.from)} width={480} onClose={onClose}
      footer={<><Button onClick={onClose}>Close</Button>{onRetry && <Button kind="primary" icon="refresh" onClick={onRetry}>Try again</Button>}</>}>
      <div class="arr">
        <p class="arr-say" role="status">{why}</p>
        <div><label class="lbl" for="arr-sent">What was sent</label><textarea id="arr-sent" class="inp notes" rows={5} readOnly value={[arrival.title, arrival.notes].filter(Boolean).join("\n\n")} /></div>
      </div>
    </Dialog>
  );
}

export interface AddArrivedProps {
  arrival: Arrival; more: number;
  /** The columns a new task may go into, the usual one in `column`. */
  columns: Column[]; column: string;
  required: FieldDef[]; people: Person[]; agents: string[]; meId: string;
  /** Who can read the board, for a team's: "Acme · Launch". Empty on a personal board. */
  shared: string;
  tasks: Task[];
  onTouch: () => void;
  /** Adds the task and shows it. Throws when the board did not confirm it. */
  onAdd: (item: ListItem) => Promise<Task>;
  /** The board as it is now, read again. */
  onRead: () => Promise<Task[]>;
  onMade: (t: Task) => void;
  /** The text holds a list: how many of its lines make a task, and the way to the form that makes them all (TasksFromList.tsx). */
  list: { count: number; open: () => void } | null;
  /** The way to a task that is there already, for a page or a thing its app can open again (AddWork.tsx): it goes on as a link. */
  onLink?: (() => void) | null;
  onClose: () => void;
}

export function AddArrived(p: AddArrivedProps) {
  const { arrival } = p;
  const [title, setTitle] = useState(arrival.title);
  const [notes, setNotes] = useState(arrival.notes);
  const [due, setDue] = useState(arrival.due?.day ?? "");
  const [column, setColumn] = useState(p.column);
  const [values, setValues] = useState<FieldValues>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sending = useRef(false);
  const live = useRef(true);
  /** Sent, and never answered: it may be on the board all the same. */
  const unsure = useRef<{ item: ListItem; before: ReadonlySet<string> } | null>(null);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const edit = (change: () => void) => { if (sending.current) return; p.onTouch(); change(); };
  const missing = missingRequired(p.required, values);
  const ready = !!title.trim() && !missing.length && !busy;

  const add = async () => {
    if (sending.current || !ready) return;
    sending.current = true; setBusy(true); setError(null);
    let made: Task | undefined, failed = "";
    const u = unsure.current;
    if (u) {
      // Look before anything is sent again.
      try {
        made = (await p.onRead()).find((t) => !u.before.has(t.id) && t.title === u.item.title && t.column === u.item.column && (!p.meId || t.createdBy?.id === p.meId));
        unsure.current = null;
      } catch { failed = "The board could not be read to see whether this task was added, so it was not sent again."; }
    }
    if (!made && !failed) {
      const item: ListItem = { title: title.trim(), column, person: null, due: due || null, notes: notes.trim() ? notes : null, fields: values };
      const before = new Set(p.tasks.map((t) => t.id));
      try { made = await p.onAdd(item); }
      catch (e) {
        failed = explain(e);
        if (mayHaveSaved(e)) { unsure.current = { item, before }; failed = `This task may not have been added. ${failed} If you try again, Mini looks for it on the board first.`; }
      }
    }
    sending.current = false;
    if (made) { p.onMade(made); return; }
    if (!live.current) return;
    setBusy(false); setError(failed);
  };
  // Mod+Enter adds it from any field, as it saves an open task.
  const body = useRef<HTMLDivElement>(null);
  const latest = useRef(add); latest.current = add;
  useEffect(() => {
    const el = body.current;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Enter" && modPressed(e) && !e.isComposing) { e.preventDefault(); e.stopPropagation(); void latest.current(); } };
    el?.addEventListener("keydown", onKey, true);
    return () => el?.removeEventListener("keydown", onKey, true);
  }, []);
  const close = () => { if (!sending.current) p.onClose(); };
  // The date's field is there once a date is wanted: an empty one looks filled in on some systems.
  const [dated, setDated] = useState(!!arrival.due);
  const dueBox = useRef<HTMLDivElement>(null);
  const focusDue = (what: string) => setTimeout(() => dueBox.current?.querySelector<HTMLElement>(what)?.focus(), 0);
  const addDue = () => { edit(() => setDated(true)); focusDue("input"); };
  const clearDue = () => {
    edit(() => { setDue(""); setDated(false); if (title === arrival.title) setTitle(undated(arrival)); }); // the words the date came from are the person's own
    focusDue("button");
  };

  return (
    <Dialog title="Add as a task" sub={subOf(arrival.from)} width={480} onClose={close} class="arr-dialog"
      footer={<>
        {p.list ? <Button icon="list" disabled={busy} onClick={p.list.open}>Make {p.list.count} tasks</Button>
          : p.onLink && <Button icon="link" disabled={busy} label="Add it as a link to a task on this board" onClick={p.onLink}>Add to a task</Button>}
        <span class="grow" />
        <Button disabled={busy} onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={!ready} busy={busy} onClick={() => void add()} label={missing.length ? `Fill in ${missing.map((m) => m.name).join(", ")} first` : undefined}>{busy ? "Adding…" : error ? "Try again" : "Add task"}</Button>
      </>}>
      <div class="arr" ref={body}>
        <ErrorNote error={error} />
        <Field label="Title" value={title} disabled={busy} onInput={(v) => edit(() => setTitle(v.slice(0, LIST_TITLE_MAX)))} onEnter={() => { void add(); }} />
        <TextArea label="Notes" value={notes} rows={arrival.notes ? 6 : 3} maxLength={LIST_NOTES_MAX} disabled={busy} resizable onInput={(v) => edit(() => setNotes(v))}
          hint={arrival.cut ? `The text is long, so only the first ${LIST_NOTES_MAX.toLocaleString("en-US")} characters are here.` : undefined} />
        <div class="arr-row">
          <Select label="Column" value={column} options={p.columns.map((c) => ({ value: c.id, label: c.name }))} disabled={busy} onChange={(v) => edit(() => setColumn(v))} />
          <div class="arr-due" ref={dueBox}>
            <span class="lbl" aria-hidden="true">Due date</span>
            {!dated ? <Button icon="cal" class="arr-add-date" label="Add a due date" disabled={busy} onClick={addDue}>Add a date</Button> : <div class="arr-date"><DateField ariaLabel="Due date" value={due} disabled={busy} min="1970-01-01" max="2200-12-31" onInput={(v) => edit(() => setDue(v))} />
              <Button size="sm" kind="ghost" disabled={busy} label="Clear the due date" onClick={clearDue}>Clear</Button></div>}
          </div>
        </div>
        {p.required.map((d) => { const id = `arr-${d.id}`; return (
          <div class="quick-f" key={d.id}>
            <label id={`${id}-l`} for={id} class="lbl">{d.name} <span class="req" aria-hidden="true">*</span><span class="sr-only"> required</span></label>
            <FieldControl def={d} value={values[d.id]} onChange={(v) => edit(() => setValues((x) => ({ ...x, [d.id]: v })))} people={p.people} agents={p.agents} meId={p.meId} id={id} disabled={busy} />
          </div>
        ); })}
        <p class="arr-say muted">{p.shared ? `Everyone on ${p.shared} can read this task.` : "This task stays on your personal board, on this device."}{p.more > 0 && ` ${p.more} more ${p.more === 1 ? "is" : "are"} waiting after this one.`}</p>
      </div>
    </Dialog>
  );
}
