// "Make a task" under a comment of a review, and "Task made" once there is one (Labs: the Reader's `labsReviewMarks`;
// docs/design/review-tasks.md). App holds this while such a review is open; the panel is given what goes under each comment.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Icon, IconButton, LinkButton, Select } from "@mini/kit";
import { mini } from "@mini/sdk";
import { shownKeys } from "../keys";
import { didReview } from "../live/useSharedReview";
import { nextOpen, openComments } from "../looks/model";
import type { Note, ReviewView } from "../review";
import type { TaskLife } from "../reviewwork/seam";
import { commentLink, type Known, type Mark, NOT_THERE, type Person, TITLE_MAX, titleOf, whatTheBoardSees } from "./model";
import { openWords, resolvedWords, type Show } from "./resolve";
import { type ReviewTasks as Tasks, useReviewTasks } from "./useReviewTasks";

/** What is open and what is resolved, and which of them the panel lists. It lasts while the review is open. */
export interface Progress {
  open: number;
  show: Show;
  setShow(show: Show): void;
  /** The line of resolved comments is open. */
  unfolded: boolean;
  setUnfolded(on: boolean): void;
  resolved(comment: string): boolean;
  tasked(comment: string): boolean;
  /** The comment gone to last. */
  at: string | undefined;
  setAt(comment: string): void;
  /** The open comment after that one, or before it. */
  step(revision: number, back: boolean): Note | undefined;
  /** This person has just resolved it: it leaves its place, and the keyboard goes on to `next`. */
  leaving: { current: { id: string; next?: string } | undefined };
}
export interface TasksApi {
  /** Under a comment, for the panel. */
  row(note: Note): ComponentChildren;
  /** Above the comments: how many are open, and the way from one to the next. */
  bar(revision: number, onNote: (note: Note) => void): ComponentChildren;
  /** Changes with what the rows say, which can arrive by itself. */
  stamp: string;
  /** What the team says of the comments; undefined, like the two below, while that cannot be told. */
  known: Known | undefined;
  /** What a comment says of its task; undefined while that cannot be told. */
  marks: ((comment: string) => Mark | null) | undefined;
  progress: Progress | undefined;
}

/** Draws nothing: it keeps the room open, and gives App what the panel and an agent are told. */
export function ReviewTasks({ view, drafts, say, resolves = true, life = null, onApi }: { view: ReviewView; /** What was typed for a task, by comment. Kept by App: the rows and this go while another revision opens. */ drafts: Map<string, TaskDraft>; /** Comments can be resolved: `labsReviewMarks` is on. With `labsReviewWork` alone there are only the tasks. */ resolves?: boolean; say(words: string): void; /** How each task stands now (Labs; reviewwork/). */ life?: TaskLife | null; onApi(api: TasksApi | null): void }) {
  const tasks = useReviewTasks(view);
  const [show, setShow] = useState<Show>("open");
  const [unfolded, setUnfolded] = useState(false);
  const [at, setAt] = useState<string>();
  const [trouble, setTrouble] = useState<{ id: string; why: string }>();
  const leaving = useRef<{ id: string; next?: string }>(), busy = useRef(new Set<string>()), live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);

  const resolvedOf = (id: string) => { const s = tasks?.state(id); return s?.is === "resolved" ? s : null; };
  const markOf = (id: string) => (!tasks || tasks.gone(id) ? null : tasks.mark(id));
  const resolved = (id: string) => !!resolvedOf(id), tasked = (id: string) => markOf(id)?.is === "made";
  const open = tasks?.known ? view.comments.filter((n) => !resolved(n.id)).length : 0;

  // Why a press was refused is over once the comment stands otherwise, whoever did it, or the team can be reached again.
  const stands = trouble && JSON.stringify(tasks?.state(trouble.id) ?? null), refusedAt = useRef<{ trouble: typeof trouble; stands: typeof stands }>();
  useEffect(() => {
    if (refusedAt.current?.trouble !== trouble) refusedAt.current = { trouble, stands };
    else if (refusedAt.current?.stands !== stands) setTrouble(undefined);
  }, [trouble, stands]);
  useEffect(() => { if (tasks?.online) setTrouble(undefined); }, [tasks?.online]);

  const settle = async (note: Note, resolve: boolean, row: HTMLElement | null) => {
    if (!tasks || busy.current.has(note.id)) return;
    busy.current.add(note.id);
    setTrouble(undefined);
    if (resolve) {
      const rows = [...row?.closest(".side-body")?.querySelectorAll<HTMLElement>("li[data-note]") ?? []].filter((el) => !el.closest("details")), i = row ? rows.indexOf(row) : -1;
      leaving.current = { id: note.id, next: (rows[i + 1] ?? rows[i - 1])?.dataset.note };
    }
    const done = await tasks.settle(note, resolve);
    busy.current.delete(note.id);
    if (leaving.current?.id === note.id) leaving.current = undefined;
    if (!live.current) return;
    if (done.is === "refused") { setTrouble({ id: note.id, why: done.why }); return; }
    if (!done.first) didReview(resolve ? "resolved a comment" : "reopened a comment");
    say(`${done.first ? `${done.first.name} resolved it a moment before.` : resolve ? "Resolved." : "Reopened."} ${openWords(latest.current.view.comments.filter((n) => (n.id === note.id ? !resolve : !latest.current.resolved(n.id))).length).replace(/\.?$/, ".")}`);
  };
  const latest = useRef({ view, resolved });
  latest.current = { view, resolved };

  const progress: Progress | undefined = resolves && tasks?.known ? {
    open, show, setShow, unfolded, setUnfolded, resolved, tasked, at, setAt, leaving,
    step: (revision, back) => nextOpen(listed(revision), view.comments.find((n) => n.id === at), revision, back),
  } : undefined;
  const listed = (revision: number) => openComments(view.comments, (id) => resolved(id) || (show === "untasked" && tasked(id)), revision);
  const stamp = tasks ? JSON.stringify([resolves, tasks.known, tasks.mayMake, tasks.where, life?.stamp, show, unfolded, at, trouble, view.comments.map((n) => [n.id, tasks.mark(n.id), tasks.gone(n.id), tasks.done(n.id), tasks.state(n.id)])]) : "";
  useLayoutEffect(() => {
    onApi(tasks && {
      stamp, progress,
      known: tasks.known ? { mark: markOf, done: tasks.done, resolved: resolvedOf } : undefined,
      marks: tasks.known ? markOf : undefined,
      row: (note) => !resolves ? <TaskRow view={view} note={note} tasks={tasks} life={life} drafts={drafts} say={say} /> : <div class="note-foot">
        {tasks.known && <StateLine note={note} tasks={tasks} />}
        <TaskRow view={view} note={note} tasks={tasks} life={life} drafts={drafts} say={say} />
        {tasks.mayMake && <Settle note={note} resolved={resolved(note.id)} why={trouble?.id === note.id ? trouble.why : ""} onPress={(row) => void settle(note, !resolved(note.id), row)} />}
      </div>,
      bar: (revision, onNote) => progress && view.comments.length > 0 && <OpenBar progress={progress} notes={view.comments} listed={listed(revision)} revision={revision} onNote={onNote} />,
    });
  }, [stamp, view]);
  useEffect(() => () => onApi(null), []);
  return null;
}

/** Who resolved it and when, or why it is open again. */
function StateLine({ note, tasks }: { note: Note; tasks: Tasks }) {
  const s = tasks.state(note.id);
  if (!s) return null;
  return <p class="note-state">{s.is === "resolved" ? <><Icon name="check" size={13} /><span>{resolvedWords(s, tasks.me.id, Date.now())}</span></> : `Open again: ${s.reply} replied after it was resolved.`}</p>;
}

function Settle({ note, resolved, why, onPress }: { note: Note; resolved: boolean; why: string; onPress(row: HTMLElement | null): void }) {
  const root = useRef<HTMLDivElement>(null);
  return (
    <div class="note-settle" ref={root}>
      <LinkButton size="inline" label={`${resolved ? "Reopen" : "Resolve"} ${note.author.name}’s comment`} onClick={() => onPress(root.current?.closest("li") ?? null)}>{resolved ? "Reopen" : "Resolve"}</LinkButton>
      {why && <p class="err-line" role="alert">{why}</p>}
    </div>
  );
}

const SHOWS: { value: Show; label: string }[] = [{ value: "open", label: "Open" }, { value: "all", label: "All" }, { value: "untasked", label: "Without a task" }];

function OpenBar({ progress: p, notes, listed, revision, onNote }: { progress: Progress; notes: readonly Note[]; listed: readonly Note[]; revision: number; onNote(note: Note): void }) {
  const at = listed.findIndex((n) => n.id === p.at), note = listed[at];
  const go = (back: boolean) => { const n = p.step(revision, back); if (n) onNote(n); };
  // A choice appears once there is one to make.
  const choice = p.show !== "open" || notes.some((n) => p.resolved(n.id) || p.tasked(n.id));
  return (
    <div class="open-bar">
      <b class="open-count">{openWords(p.open)}</b>
      {listed.length > 0 && <span class="open-steps">
        <IconButton icon="up" size={15} label="Previous open comment" shortcut={shownKeys("prevComment")[0]} onClick={() => go(true)} />
        <IconButton icon="down" size={15} label="Next open comment" shortcut={shownKeys("nextComment")[0]} onClick={() => go(false)} />
      </span>}
      {choice && <span class="open-show"><Select ariaLabel="Comments to show" value={p.show} options={SHOWS} onChange={p.setShow} /></span>}
      <p class="note-status" role="status">{note ? `${at + 1} of ${listed.length}: ${note.author.name}, ${note.revision === revision ? "" : `revision ${note.revision}, `}page ${note.anchor.page}` : ""}</p>
    </div>
  );
}

export interface TaskDraft { title: string; to: Person | null }

function TaskRow({ view, note, tasks, life, drafts, say }: { view: ReviewView; note: Note; tasks: Tasks; life: TaskLife | null; drafts: Map<string, TaskDraft>; say(words: string): void }) {
  const [draft, showDraft] = useState<TaskDraft | null>(() => drafts.get(note.id) ?? null);
  const setDraft = (d: TaskDraft | null) => { if (d) drafts.set(note.id, d); else drafts.delete(note.id); showDraft(d); };
  /** The form was asked for just now: only then does it take the keyboard. */
  const asked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState("");
  const [opening, setOpening] = useState(false);
  const live = useRef(true), root = useRef<HTMLDivElement>(null), held = useRef(false);
  useEffect(() => () => { live.current = false; }, []);
  const gone = tasks.gone(note.id), mark = gone ? null : tasks.mark(note.id);
  const form = !!draft && tasks.mayMake && (busy || !mark);
  const made = mark?.is === "made";
  // There is a task: what was being written for another one has no use.
  useEffect(() => { if (made && !busy) setDraft(null); }, [made, busy]);
  // The keyboard was in the form, or on a button that is gone: it stays with this comment.
  useLayoutEffect(() => {
    const was = held.current, doc = root.current?.ownerDocument;
    held.current = form;
    if (!was || form || !doc || (doc.activeElement && doc.activeElement !== doc.body)) return;
    (root.current?.querySelector<HTMLElement>("button") ?? root.current?.closest("li")?.querySelector<HTMLElement>(".note-go"))?.focus({ preventScroll: true });
  }, [form]);

  const go = async () => {
    const title = draft?.title.trim();
    if (!draft || !title || busy) return;
    setBusy(true);
    setWhy("");
    const done = await tasks.make(note, title, draft.to);
    // The panel was closed, or another revision opened: that there is no task still has to be said.
    if (!live.current) { if (done.is === "refused") mini.ui.toastError(done.why); else if (done.is === "made") drafts.delete(note.id); return; }
    setBusy(false);
    if (done.is === "refused") { setWhy(done.why); return; }
    // A teammate who got there first may still fail: what was typed goes once there is a task.
    if (done.is === "made") setDraft(null);
    if (done.is === "made" && !done.found) didReview("made a task from a comment");
    say(done.is === "taken" ? "A teammate got there first. See the comment for the task."
      : done.found ? "This comment already had a task on the board. It is linked here now." : draft.to ? `Task made for ${draft.to.name}.` : "Task made.");
  };
  const open = async () => {
    if (mark?.is !== "made" || opening) return;
    setOpening(true);
    const no = await tasks.open(mark.task);
    if (!live.current) return;
    setOpening(false);
    if (no) { held.current = true; say(no); }
  };

  const by = (p: Person) => (p.id === tasks.me.id ? "You are" : `${p.name} is`);
  const mayMake = tasks.mayMake && tasks.state(note.id)?.is !== "resolved";
  if (!form && !mark && !gone && (!mayMake || !commentLink(view, note))) return null;
  return (
    <div class="note-task" ref={root}>
      {form && draft ? <TaskForm asked={asked} note={note} tasks={tasks} draft={draft} busy={busy} why={why} onDraft={setDraft} onGo={() => void go()} onCancel={() => { setDraft(null); setWhy(""); }} />
        : mark?.is === "made" ? <p class="note-task-made">{life?.of(mark.task) ?? <><Icon name="check" size={13} /><span>{tasks.done(note.id) ? "Task done" : "Task made"}</span></>}<Button size="sm" kind="ghost" busy={opening} label={`Open the task made from ${note.author.name}’s comment`} onClick={() => void open()}>Open</Button></p>
          : mark ? <p class="note-status">{by(mark.by)} making a task</p>
            : <>
              {gone && <p class="note-status">{NOT_THERE}</p>}
              {mayMake && <LinkButton size="inline" label={`Make a task from ${note.author.name}’s comment`} onClick={() => { asked.current = true; setWhy(""); setDraft({ title: titleOf(note), to: null }); }}>Make a task…</LinkButton>}
            </>}
    </div>
  );
}

function TaskForm({ asked, note, tasks, draft, busy, why, onDraft, onGo, onCancel }: { asked: { current: boolean }; note: Note; tasks: Tasks; draft: TaskDraft; busy: boolean; why: string; onDraft(d: TaskDraft): void; onGo(): void; onCancel(): void }) {
  const id = useId(), box = useRef<HTMLFormElement>(null);
  const [people, setPeople] = useState<Person[] | "busy" | "failed" | "look">("busy");
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let live = true;
    setPeople("busy");
    tasks.people().then((b) => { if (live) setPeople(b.mayAdd ? b.people : "look"); }, () => { if (live) setPeople("failed"); });
    return () => { live = false; };
  }, [turn]);
  const [mine] = useState(() => asked.current);
  useEffect(() => { asked.current = false; if (!mine) return; const field = box.current?.querySelector("input"); field?.focus(); field?.select(); }, []);
  // The whole form is in view, its button too: the panel is often short.
  useEffect(() => { if (mine) box.current?.scrollIntoView?.({ block: "nearest" }); }, [people]);
  // Two people with one name are told apart by a number, as the list shows names alone.
  const list = Array.isArray(people) ? people : [];
  const nameIn = (p: Person, i: number) => { const same = list.slice(0, i).filter((o) => o.name === p.name).length; return `${p.name}${same ? ` (${same + 1})` : ""}${p.id === tasks.me.id ? " (you)" : ""}`; };
  return (
    <form ref={box} class="note-task-form" aria-labelledby={`${id}-t`} onSubmit={(e) => { e.preventDefault(); if (people !== "look") onGo(); }}
      onKeyDown={(e) => { if (e.key !== "Escape" || e.isComposing) return; e.preventDefault(); e.stopPropagation(); if (!busy) onCancel(); }}>
      <h4 id={`${id}-t`} class="note-task-h">Make a task</h4>
      <input class="inp" aria-label="Task" placeholder="What is to be done" value={draft.title} maxLength={TITLE_MAX} readOnly={busy} onInput={(e) => onDraft({ ...draft, title: e.currentTarget.value })} />
      {people === "busy" ? <p class="note-status" role="status">Looking for people…</p>
        : people === "failed" ? <p class="note-status" role="alert">Reader cannot say who could do it right now. You can make the task without a person. <LinkButton size="inline" onClick={() => setTurn((n) => n + 1)}>Try again</LinkButton></p>
          : people === "look" ? <p class="note-status" role="alert">You can look at the tasks here, but not add one.</p>
            : <Select label="For" value={draft.to?.id ?? ""} disabled={busy} options={[{ value: "", label: "No one yet" }, ...list.map((p, i) => ({ value: p.id, label: nameIn(p, i) }))]}
              onChange={(to) => onDraft({ ...draft, to: list.find((p) => p.id === to) ?? null })} />}
      <p class="note-status">{whatTheBoardSees(tasks.where, note)}</p>
      {why && <ErrorNote error={why} />}
      <div class="look-acts">
        <Button size="sm" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button size="sm" kind="primary" type="submit" busy={busy} disabled={busy || people === "look" || !draft.title.trim()}>Make task</Button>
      </div>
    </form>
  );
}
