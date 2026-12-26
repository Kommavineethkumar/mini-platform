// "Make a task…" on a note of a shared document, and the task on the note afterwards: where it stands, for whoever may see the
// project's board. What ties the two and how it is sent once is in ../docTasks.ts.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, DateField, LinkButton, Pill, Select, TextArea } from "@mini/kit";
import { TITLE_MAX } from "@mini/briefs";
import type { ReviewDetail, ReviewNote } from "../docReview";
import { readChoices, type ReviewTeam } from "../docRoundApi";
import { makeTask, taskState, titleOf, type NoteTask } from "../docTasks";
import { ErrorState, LoadingRows, toast, useResource } from "../kitx";
import { isoDay } from "../projects";
import { Under } from "./answerParts";
import { keyOf, NoteItem, Problem, useDraft, useEnter, useSend, type NoteProps } from "./DocumentRound";

export const TaskLines = ({ tasks, open }: { tasks: readonly NoteTask[]; open: (id: string) => void }) => <ul class="pt-doc-tasks" aria-label="Tasks">
  {tasks.map((t) => <li key={t.id}>
    <Pill kind={t.done ? "ok" : "progress"}>Task</Pill>
    <span><LinkButton size="inline" title={t.title} onClick={() => open(t.id)} label={`Open the task: ${t.title}`}>{t.title}</LinkButton> <span class="muted">{taskState(t)}</span></span>
  </li>)}
</ul>;

/** A note with what became of it. `tasks`: this note's; undefined while the board has not been read. */
export function NoteWithTask({ tasks, openTask, ...p }: NoteProps & { tasks: readonly NoteTask[] | undefined; openTask: (id: string) => void }) {
  const [making, setMaking] = useState(false);
  const { team, detail, n } = p, open = !!team && (making || (!!tasks && !tasks.length && p.state.open));
  return <NoteItem {...p}
    lines={!!tasks?.length && <TaskLines tasks={tasks} open={openTask} />}
    act={open && !making && <Button size="sm" kind="ghost" onClick={() => setMaking(true)} label={`Make a task of the note from ${n.author.id === team?.me.id ? "you" : n.author.name}: ${n.body.slice(0, 60)}`}>Make a task…</Button>}
    panel={making && team && <TaskForm team={team} detail={detail} n={n} tasks={tasks ?? []} refresh={p.refresh} openTask={openTask} onClose={() => setMaking(false)} />} />;
}

function TaskForm({ team, detail, n, tasks, refresh, openTask, onClose }: {
  team: ReviewTeam; detail: ReviewDetail; n: ReviewNote; tasks: readonly NoteTask[]; refresh: () => Promise<unknown>; openTask: (id: string) => void; onClose: () => void;
}) {
  const id = detail.review.id, start = useMemo(() => titleOf(n), [n.id]);
  const [title, setTitle] = useDraft(keyOf(team, id, n.id, "task"), start), [who, setWho] = useDraft(keyOf(team, id, n.id, "task who")), [due, setDue] = useDraft(keyOf(team, id, n.id, "task due"));
  // The note's tasks as this person knew them: another one that comes meanwhile is told of, not made twice.
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set(tasks.map((t) => t.id)));
  const people = useResource(() => readChoices(team), [team.project, team.me.id], false, ["members"]);
  const { busy, problem, send, clear } = useSend(refresh);
  const { at, enter } = useEnter();
  useEffect(() => { enter("textarea"); }, []);
  const change = (set: (v: string) => void) => (v: string) => { set(v); clear(); };
  const chosen = people.data?.find((p) => p.id === who), given = who && who === team.me.id ? "you" : chosen?.name, fresh = tasks.filter((t) => !seen.has(t.id));
  const add = () => {
    // Pressed with a teammate's new task in sight: both are wanted.
    const known = new Set([...seen, ...fresh.map((t) => t.id)]);
    let made = "";
    void send(async () => {
      // Somebody who may not have it any more is not named by the form either.
      made = (await makeTask(team, detail, n, { title, who: given ? who : "", due }, fresh.length ? known : seen)).id;
    }, () => {
      setTitle(start); setWho(""); setDue("");
      toast(given ? `Given to ${given}` : "Task added to the project’s board", "ok", made ? { label: "Open task", run: () => openTask(made) } : undefined);
      onClose();
    }).then(() => { if (fresh.length) setSeen(known); });
  };
  const label = !given ? "Add task" : given === "you" ? "Give it to yourself" : `Give ${given} the task`;
  return (
    <div ref={at}><Under label="Make a task of this note" onClose={onClose}>
      <TextArea label="What needs doing" rows={2} required value={title} maxLength={TITLE_MAX.task} disabled={busy} onInput={change(setTitle)} />
      {!people.data && people.error ? <ErrorState error={people.error} onRetry={() => void people.reload()} read /> : !people.data ? <LoadingRows rows={1} /> :
        <div class="pt-doc-task">
          <Select label="For" value={given ? who : ""} disabled={busy} onChange={change(setWho)}
            options={[{ value: "", label: "Nobody yet" }, { value: team.me.id, label: "You" }, ...people.data.map((p) => ({ value: p.id, label: p.sub ? `${p.name} (${p.sub})` : p.name }))]} />
          <DateField label="Due (optional)" value={due} min={isoDay()} onInput={change(setDue)} disabled={busy} />
        </div>}
      {fresh.length > 0 && <p class="pt-answer-notice" role="status">A task was just made of this note. Make another only if it is still needed.</p>}
      <Problem>{problem}</Problem>
      <div class="pt-answer-foot">
        <span class="muted">It takes along the note, {n.anchor.quote ? "the quote, " : ""}the page and a link back here. Everyone in the project can see it.</span>
        <Button size="sm" kind="ghost" onClick={onClose}>Close</Button>
        <Button size="sm" kind="primary" busy={busy} disabled={busy || !title.trim() || !people.data} onClick={add}>{busy ? "Adding…" : label}</Button>
      </div>
    </Under></div>
  );
}
