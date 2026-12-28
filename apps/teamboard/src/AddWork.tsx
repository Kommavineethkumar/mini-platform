// "Add to a task": what another app sent (linkedWork.ts), and the task it goes on: one that is there, or a new one. Nothing is
// kept until a task is pressed or the new one is made.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, EmptyPanel, ErrorNote, Icon } from "@mini/kit";
import { assigneeName, missingRequired } from "./core";
import type { Column, FieldDef, FieldValues, Person, Task } from "./core";
import { FieldControl } from "./fields";
import { ALREADY, WORK_PER_TASK } from "./linkedWork";
import { ONLY_YOU, TEAM_SEES, TEAM_SEES_EVENT, eventOf, faceOf, isPrivate, keyOf } from "./privateWork";
import type { AnyLinksByTask, AnyWork, AppNames } from "./privateWork";
import { searchTasks } from "./triage";
import { WorkIcon } from "./WorkLinks";

const SHOWN = 8;
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export interface AddWorkProps {
  work: AnyWork; names: AppNames;
  /** The links of the same kind that are there: what the board shares, or what only this person has. */
  links: AnyLinksByTask;
  /** Someone who can only view the board can still put a link of their own on a task, but not make one. */
  canMake: boolean;
  tasks: Task[]; columns: Column[]; doneColumn: string | undefined;
  /** The task whose sheet is open: it is offered first. */
  openTask: string | null;
  /** The column a new task starts in, and what this board asks for on each one. */
  column: string; required: FieldDef[]; people: Person[]; agents: string[]; meId: string; personal: boolean;
  onAdd: (task: string) => Promise<"added" | "already">;
  /** Makes the task. Throws an Error in words when it was not made, or when that could not be confirmed. */
  onMake: (title: string, fields: FieldValues) => Promise<Task>;
  /** It is on the task. `shown` is false once the person has closed this. */
  onDone: (task: Task, shown: boolean) => void;
  /** It failed after the person closed this. */
  onLate: (why: string) => void;
  /** Goes to the task a teammate put it on while this was open. */
  onOpen: (task: Task) => void;
  onClose: () => void;
}

export function AddWork(p: AddWorkProps) {
  const { work } = p, face = faceOf(work, p.names);
  // Who will see it, where that is not plain. A personal board is all on this device, so there is nothing to say.
  const seen = p.personal ? "" : isPrivate(work) ? ONLY_YOU : face.site ? TEAM_SEES : eventOf(work) ? TEAM_SEES_EVENT : "";
  const [query, setQuery] = useState("");
  const [making, setMaking] = useState(false);
  // The team reads a task's title, so the name of a thing only this person has is not put there for them.
  const mineOnTeam = isPrivate(work) && !p.personal;
  const [title, setTitle] = useState(mineOnTeam ? "" : work.title);
  const [values, setValues] = useState<FieldValues>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  // A new task that was made but could not be linked yet: another try links it and does not make a second one.
  const made = useRef<Task | null>(null);
  const running = useRef(false), live = useRef(true);
  const find = useRef<HTMLInputElement>(null), name = useRef<HTMLInputElement>(null);
  useEffect(() => () => { live.current = false; }, []);
  const steps = useRef(0);
  useEffect(() => { if (steps.current) (making ? name : find).current?.focus(); }, [making]);
  const step = (to: boolean) => { steps.current++; setError(null); setNote(""); setMaking(to); };

  const open = useMemo(() => p.tasks.filter((t) => t.column !== p.doneColumn && p.columns.some((c) => c.id === t.column))
    .sort((a, b) => Number(b.id === p.openTask) - Number(a.id === p.openTask) || b.updatedAt - a.updatedAt), [p.tasks, p.columns, p.doneColumn, p.openTask]);
  const found = useMemo(() => searchTasks(open, query), [open, query]);
  const rows = found.slice(0, SHOWN), more = found.length - rows.length;
  const has = (t: Task) => !!p.links.get(t.id)?.some((l) => l.key === keyOf(t.id, work));
  const missing = missingRequired(p.required, values);
  // A teammate can put the same thing on a task while this is open: then that task is what is offered, not a second one.
  const [before] = useState(() => new Set(p.tasks.filter(has).map((t) => t.id)));
  const since = busy === null && !made.current && !isPrivate(work) ? p.tasks.find((t) => has(t) && !before.has(t.id)) : undefined;
  const said = since ? `It was put on a task here just now: “${since.title}”.` : "";

  const run = async (id: string, go: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(id); setError(null); setNote("");
    try { await go(); }
    catch (e) { if (live.current) setError(messageOf(e)); else p.onLate(messageOf(e)); }
    finally { running.current = false; if (live.current) setBusy(null); }
  };
  const add = (t: Task) => run(t.id, async () => {
    if (has(t) || await p.onAdd(t.id) === "already") { if (live.current) setNote(`${ALREADY}: ${t.title}`); return; }
    p.onDone(t, live.current);
  });
  /** `anyway`: a second task, although a teammate made one while this was open. */
  const make = (anyway = false) => {
    if (since && !anyway) { p.onOpen(since); return; }
    if (!title.trim() || missing.length) return;
    void run("new", async () => {
      const t = made.current ?? await p.onMake(title.trim(), values);
      made.current = t;
      try { await p.onAdd(t.id); }
      catch (e) { throw new Error(`The task “${t.title}” was made, but this is not on it yet. ${messageOf(e)}`); }
      p.onDone(t, live.current);
    });
  };
  const thing = <>
    <div class="work-thing"><WorkIcon face={face} /><span class="work-t"><b title={work.title}>{work.title}</b> <span class="work-meta">{face.site ?? `From ${face.name}`}</span></span></div>
    {seen && <p class="work-hint work-seen muted"><Icon name={isPrivate(work) ? "lock" : "users"} size={12} />{seen}</p>}
  </>;

  if (making) {
    const column = p.columns.find((c) => c.id === p.column)?.name ?? "the first column";
    return (
      <Dialog title="Add to a new task" width={480} onClose={p.onClose}
        footer={<><Button disabled={busy !== null || !!made.current} onClick={() => step(false)}>Back</Button><span class="grow" />
          <Button kind={since ? undefined : "primary"} disabled={busy !== null || !title.trim() || missing.length > 0} label={missing.length ? `Fill in ${missing.map((m) => m.name).join(", ")} first` : undefined} onClick={() => make(true)}>
            {busy ? "Adding…" : made.current ? "Try again" : since ? "Make another task" : "Make task and add"}</Button>
          {since && <Button kind="primary" onClick={() => p.onOpen(since)}>Open the task</Button>}</>}>
        <form class="work-add" noValidate onSubmit={(e) => { e.preventDefault(); make(); }}>
          {thing}
          <p class="work-hint" role="status">{said}</p>
          <div class="quick-f">
            <label class="lbl" for="aw-title">Task title</label>
            <input ref={name} id="aw-title" class="inp" value={title} maxLength={200} aria-required="true" readOnly={busy !== null || !!made.current} onInput={(e) => setTitle(e.currentTarget.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (!e.isComposing && e.keyCode !== 229 && !e.repeat) make(); } }} />
          </div>
          {p.required.map((d) => { const id = `aw-${d.id}`; return (
            <div class="quick-f" key={d.id}>
              <label id={`${id}-l`} for={id} class="lbl">{d.name} <span class="req" aria-hidden="true">*</span><span class="sr-only"> required</span></label>
              <FieldControl def={d} value={values[d.id]} onChange={(v) => { if (!running.current) setValues((x) => ({ ...x, [d.id]: v })); }} people={p.people} agents={p.agents} meId={p.meId} id={id} disabled={busy !== null || !!made.current} />
            </div>
          ); })}
          <p class="work-hint muted">The task starts in {column}{p.personal ? "" : ", with nobody assigned"}. {mineOnTeam ? "Everyone on this board will see the task, but not the link." : "You can change the rest on the task."}</p>
          <ErrorNote error={error} />
        </form>
      </Dialog>
    );
  }
  /** Up and Down walk the tasks; Up from the first goes back to the search. */
  const walk = (e: KeyboardEvent & { currentTarget: HTMLElement }) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>(".dep-opt")], at = all.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    const to = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : at + (e.key === "ArrowDown" ? 1 : -1);
    (to < 0 ? find.current : all[Math.min(to, all.length - 1)])?.focus();
  };
  // Beside a list to pick from it is the other way, on the left; with nothing to pick from it is what the dialog is for.
  const other = p.canMake && <Button kind={open.length || since ? undefined : "primary"} icon="plus" disabled={busy !== null} onClick={() => step(true)}>Make a new task</Button>;
  return (
    <Dialog title="Add to a task" width={480} onClose={p.onClose}
      footer={open.length ? <>{other}<span class="grow" /><Button onClick={p.onClose}>Cancel</Button>{since && <Button kind="primary" onClick={() => p.onOpen(since)}>Open the task</Button>}</> : <><Button onClick={p.onClose}>Cancel</Button>{other}</>}>
      <div class="work-add">
        {thing}
        {open.length > 0 && <span class="tb-ctl dep-find">
          <Icon name="search" size={14} />
          <input ref={find} class="inp sm" type="search" aria-label="Find an open task" placeholder="Find an open task" value={query} maxLength={80} onInput={(e) => { setQuery(e.currentTarget.value); setNote(""); }}
            onKeyDown={(e) => {
              // Down goes into the list, and so does Enter: nothing is added by a press that names no task.
              if (e.isComposing || (e.key !== "Enter" && e.key !== "ArrowDown")) return;
              e.preventDefault();
              e.currentTarget.closest(".work-add")?.querySelector<HTMLElement>(".dep-opt")?.focus();
            }} />
        </span>}
        {rows.length > 0
          ? <ul class="dep-pick" aria-label={query.trim() ? "Tasks found" : "Open tasks"} aria-busy={busy !== null} onKeyDown={walk}>{rows.map((t) => {
              const there = has(t), full = !there && (p.links.get(t.id)?.length ?? 0) >= WORK_PER_TASK;
              const who = assigneeName(t);
              const about = there ? ALREADY : full ? `${WORK_PER_TASK} links already, the most a task holds` : [p.columns.find((c) => c.id === t.column)?.name, !p.personal && who !== "Unassigned" ? who : ""].filter(Boolean).join(" · ");
              return (
                <li key={t.id}><button type="button" class="dep-opt" aria-disabled={there || full || undefined} onClick={() => void add(t)}>
                  <Icon name={there ? "check" : "plus"} size={12} /><span class="work-t"><span>{t.title}</span> <span class="muted">{busy === t.id ? "Adding…" : about}</span></span>
                </button></li>
              );
            })}</ul>
          : <EmptyPanel size="inline" icon={null} class="tb-flush" title={open.length ? "No open task matches." : "There are no open tasks on this board yet."} />}
        {more > 0 && <p class="work-hint muted">{more} more. Search to find one of them.</p>}
        <p class="work-hint" role="status">{note || said || (query.trim() ? `${found.length} ${found.length === 1 ? "task" : "tasks"} found` : "")}</p>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
