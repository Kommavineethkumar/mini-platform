// "Make a task" under a comment of a review, and "Task made" once there is one (Labs: the Reader's `labsReviewMarks`;
// docs/design/review-tasks.md). App holds this while such a review is open; the panel is given what goes under each comment.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Icon, LinkButton, Select } from "@mini/kit";
import { mini } from "@mini/sdk";
import { didReview } from "../live/useSharedReview";
import type { Note, ReviewView } from "../review";
import type { TaskLife } from "../reviewwork/seam";
import { commentLink, type Mark, NOT_THERE, type Person, TITLE_MAX, titleOf, whatTheBoardSees } from "./model";
import { type ReviewTasks as Tasks, useReviewTasks } from "./useReviewTasks";

export interface TasksApi {
  /** Under a comment, for the panel. */
  row(note: Note): ComponentChildren;
  /** Changes with what the rows say, which can arrive by itself. */
  stamp: string;
  /** What a comment says of its task; undefined while that cannot be told. */
  marks: ((comment: string) => Mark | null) | undefined;
}

/** Draws nothing: it keeps the room open, and gives App what the panel and an agent are told. */
export function ReviewTasks({ view, say, life = null, onApi }: { view: ReviewView; say(words: string): void; /** How each task stands now (Labs; reviewwork/). */ life?: TaskLife | null; onApi(api: TasksApi | null): void }) {
  const tasks = useReviewTasks(view);
  const stamp = tasks ? JSON.stringify([tasks.known, tasks.mayMake, tasks.where, life?.stamp, view.comments.map((n) => [n.id, tasks.mark(n.id), tasks.gone(n.id)])]) : "";
  useLayoutEffect(() => {
    onApi(tasks && { stamp, row: (note) => <TaskRow view={view} note={note} tasks={tasks} life={life} say={say} />, marks: tasks.known ? (id) => (tasks.gone(id) ? null : tasks.mark(id)) : undefined });
  }, [stamp, view]);
  useEffect(() => () => onApi(null), []);
  return null;
}

interface Draft { title: string; to: Person | null }

function TaskRow({ view, note, tasks, life, say }: { view: ReviewView; note: Note; tasks: Tasks; life: TaskLife | null; say(words: string): void }) {
  const [draft, setDraft] = useState<Draft | null>(null);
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
    if (!live.current) { if (done.is === "refused") mini.ui.toastError(done.why); return; }
    setBusy(false);
    if (done.is === "refused") { setWhy(done.why); return; }
    setDraft(null);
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
  if (!form && !mark && !gone && (!tasks.mayMake || !commentLink(view, note))) return null;
  return (
    <div class="note-task" ref={root}>
      {form && draft ? <TaskForm note={note} tasks={tasks} draft={draft} busy={busy} why={why} onDraft={setDraft} onGo={() => void go()} onCancel={() => { setDraft(null); setWhy(""); }} />
        : mark?.is === "made" ? <p class="note-task-made">{life?.of(mark.task) ?? <><Icon name="check" size={13} /><span>Task made</span></>}<Button size="sm" kind="ghost" busy={opening} label={`Open the task made from ${note.author.name}’s comment`} onClick={() => void open()}>Open</Button></p>
          : mark ? <p class="note-status">{by(mark.by)} making a task</p>
            : <>
              {gone && <p class="note-status">{NOT_THERE}</p>}
              {tasks.mayMake && <LinkButton size="inline" label={`Make a task from ${note.author.name}’s comment`} onClick={() => { setWhy(""); setDraft({ title: titleOf(note), to: null }); }}>Make a task…</LinkButton>}
            </>}
    </div>
  );
}

function TaskForm({ note, tasks, draft, busy, why, onDraft, onGo, onCancel }: { note: Note; tasks: Tasks; draft: Draft; busy: boolean; why: string; onDraft(d: Draft): void; onGo(): void; onCancel(): void }) {
  const id = useId(), box = useRef<HTMLFormElement>(null);
  const [people, setPeople] = useState<Person[] | "busy" | "failed" | "look">("busy");
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let live = true;
    setPeople("busy");
    tasks.people().then((b) => { if (live) setPeople(b.mayAdd ? b.people : "look"); }, () => { if (live) setPeople("failed"); });
    return () => { live = false; };
  }, [turn]);
  useEffect(() => { const field = box.current?.querySelector("input"); field?.focus(); field?.select(); }, []);
  // The whole form is in view, its button too: the panel is often short.
  useEffect(() => { box.current?.scrollIntoView?.({ block: "nearest" }); }, [people]);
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
