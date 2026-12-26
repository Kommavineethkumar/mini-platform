// "Hand over my work" in My tasks: several of my open tasks given to teammates in one go, for time off or a new role. First
// what goes to whom, with who will be told; then the same dialog says what happened to each task. The work is handSeveral.ts's.
//
// The list is the one there was when the dialog opened. Each task is read again right before it goes, so nothing a teammate did
// meanwhile is undone, and a task that could not go says why.
import { useAway } from "./useAway";
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Checkbox, Dialog, LinkButton, Listbox, Skeleton, TextArea } from "@mini/kit";
import { byName, namesById } from "./boardPeople";
import { dueInfo } from "./core";
import type { Ctx, MyTask } from "./core";
import { endWords, firstChoices, giveAll, LINE, MOST, NO_CHOICE, noteAgain, noteFor, passOne, SOON_DAYS, takers, tasksWord, toldOf, toldWords, workOf } from "./handSeveral";
import type { Choice, Choices, Pass, Work, WorkRow } from "./handSeveral";
import { readBoards } from "./handReads";
import { keepBack } from "./backStore";
import { withGiven } from "./cameBack";
import type { BoardApi } from "./portal";
import { StepList, stepFooter, useStepRun } from "./stepRun";
import "./handOver.css";
import "./handMany.css";

interface Job { id: string; row: WorkRow; pass: Pass }

export function HandMany({ api, ctx, meId, tasks, today, onChanged, onClose }: {
  api: BoardApi; ctx: Ctx; meId: string; tasks: readonly MyTask[]; today: string;
  /** Tasks went to somebody else: read the lists again. */
  onChanged: () => void; onClose: () => void;
}) {
  const [shown] = useState(tasks);
  const [work, setWork] = useState<Work | null>(null);
  const [choices, setChoices] = useState<Choices>({});
  const [all, setAll] = useState("");
  const [know, setKnow] = useState("");
  const run = useStepRun<Job>({
    one: async ({ pass }, again) => {
      const r = await passOne(api, pass, nameOf, again);
      // Kept on this device, so that "Back to work" knows them afterwards.
      if (r.step.at === "done" || r.step.at === "unsent") void keepBack(ctx, meId, (was) => withGiven(was, pass.id, Date.now()));
      return r;
    },
    note: ({ pass }, was) => noteAgain(api, pass, was),
    onChanged, onClose,
    onLate: (left) => mini.ui.toastError(left.length === 1 ? `${nameOf(left[0]?.pass.to ?? "")} did not get your note.` : `${tasksWord(left.length)} went over, but not with your note.`),
  });
  const { jobs, live } = run;

  const read = useCallback(async () => {
    setWork(null);
    const w = workOf(shown, await readBoards(ctx, shown, () => live.current), meId, today);
    if (!live.current) return;
    setWork(w);
    setChoices((was) => ({ ...firstChoices(w.rows), ...was }));
  }, [shown, meId]);
  useEffect(() => { void read(); }, [read]);

  const rows = work?.rows ?? [];
  const people = useMemo(() => takers(rows), [work]);
  const names = useMemo(() => namesById(people, meId), [people, meId]);
  const nameOf = (id: string) => names.get(id) ?? "A teammate";
  const away = useAway(people, meId, today);
  /** `due`: whose day away is the one that matters. All of them at once have no one day. */
  const options = (of: WorkRow["people"], due: string | null = null) => of.map((p) => ({ value: p.id, label: nameOf(p.id), name: nameOf(p.id) })).sort(byName).map(({ value, label }) => { const sub = away.beside(value, due); return { value, label, ...(sub ? { sub } : {}) }; });
  const told = toldOf(rows, choices);
  const missed = all ? rows.filter((r) => choices[r.task.id]?.on && !r.people.some((p) => p.id === all)).length : 0;
  const canTick = Math.min(MOST, rows.filter((r) => r.people.length).length);

  const change = (id: string, part: Partial<Choice>) => setChoices((was) => ({ ...was, [id]: { ...NO_CHOICE, ...was[id], ...part } }));
  const tickAll = (on: boolean) => setChoices((was) => {
    let n = 0;
    return Object.fromEntries(rows.map((r) => [r.task.id, { ...NO_CHOICE, ...was[r.task.id], on: on && r.people.length > 0 && ++n <= MOST }]));
  });

  const start = () => {
    if (jobs || !told.ticked || told.open || told.ticked > MOST) return;
    const since = Date.now();
    const list = rows.flatMap((row): Job[] => {
      const c = choices[row.task.id];
      return c?.on ? [{ id: row.task.id, row, pass: { id: row.task.id, from: meId, to: c.to, me: meId, body: noteFor(c, know), since, doneColumn: row.doneColumn } }] : [];
    });
    run.start(list);
  };
  const written = !!know.trim() || Object.values(choices).some((c) => c.to || c.stands.trim());
  const leave = () => run.leave(written);

  const footer = stepFooter(run, { left: (n) => `${tasksWord(n)} not handed over yet.`, onClose }) ?? <>
      {rows.length > 0 && <p class="hm-told" role="status">{told.ticked > MOST ? `${told.ticked} are ticked. Hand over ${MOST} at most in one go.` : <>
        {toldWords(told, nameOf)}{told.open > 0 && ` Choose a person for ${told.people.length ? `${told.open} more` : tasksWord(told.open)}.`}{!told.ticked && "Tick the tasks to hand over."}</>}</p>}
      <Button onClick={leave}>Cancel</Button>
      <Button kind="primary" disabled={!told.ticked || told.open > 0 || told.ticked > MOST} onClick={start}>{told.ticked ? `Hand over ${tasksWord(told.ticked)}` : "Hand over"}</Button>
    </>;

  return (
    <Dialog title="Hand over my work" sub={jobs ? undefined : "For time off or a new role. Your teammates get the tasks you tick."} width={620} onClose={leave} footer={footer} class="hm">
      {jobs ? <StepList run={run} doing="Handing over" end={endWords(run.count)} title={(j) => j.row.task.title} words={(j) => wordsFor(nameOf(j.pass.to))} />
      : !work ? <div class="hm-form" role="status" aria-busy="true" aria-label="Looking up who can take your tasks">{[80, 60, 70].map((w) => <Skeleton key={w} width={`${w}%`} height={14} />)}</div>
      : <div class="hm-form">
        {people.length > 0 && <>
          <Listbox label="Give all to" placeholder="Choose a person" value={all} options={options(people)} onChange={(to) => { setAll(to); setChoices(giveAll(rows, choices, to)); }}
            hint={missed ? `${nameOf(all)} is not on the board of ${tasksWord(missed)}. Choose somebody else for ${missed === 1 ? "it" : "them"}.` : undefined} />
          <TextArea label="What everyone should know (optional)" rows={2} maxLength={LINE} placeholder="I am away until 5 January" value={know} onInput={setKnow}
            hint="Part of each note. Everyone on a task's board can read it." />
        </>}
        {canTick > 0 && <div class="hm-head"><b>{told.ticked} of {tasksWord(rows.length)} ticked</b>
          <LinkButton tone="muted" onClick={() => tickAll(told.ticked < canTick)}>{told.ticked < canTick ? "Tick all" : "Untick all"}</LinkButton>
          <span class="ho-note">Ticked for you: under way, or due in the next {SOON_DAYS} days.</span></div>}
        <ul class="hm-rows" aria-label="My open tasks">{rows.map((r) => <Offer key={r.task.id} row={r} choice={choices[r.task.id]} today={today} options={options(r.people, r.task.due)} onChange={(c) => change(r.task.id, c)} />)}</ul>
        {!rows.length && !work.unread && <p class="ho-note">There is nothing here that you can hand over. You can look at the boards your tasks are on, but not change them.</p>}
        {rows.length > 0 && work.lookOnly > 0 && <p class="ho-note">{tasksWord(work.lookOnly)} left out: you can look at the board but not change it.</p>}
        {work.unread > 0 && <p class="ho-note" role="alert">{tasksWord(work.unread)} left out, because {work.unread === 1 ? "its board" : "their boards"} could not be read. <LinkButton onClick={() => void read()}>Try again</LinkButton></p>}
      </div>}
    </Dialog>
  );
}

const placeName = (t: MyTask) => t.scope.project?.name ?? t.scope.workspace.name;

function Offer({ row: { task, people }, choice, today, options, onChange }: { row: WorkRow; choice: Choice | undefined; today: string; options: { value: string; label: string; sub?: string }[]; onChange: (c: Partial<Choice>) => void }) {
  const due = dueInfo(task.due, today), on = choice?.on === true;
  return (
    <li class="hm-row">
      <Checkbox checked={on} disabled={!people.length} onChange={(v) => onChange({ on: v })} label={task.title}
        sub={<>{[placeName(task), task.columnName].filter(Boolean).join(" · ")}{due && <> · <span class={`due ${due.tone}`}>{due.label}</span></>}{!people.length && <> · Nobody else works on this board</>}</>} />
      {on && <div class="hm-pick">
        <Listbox ariaLabel={`Who gets ${task.title}`} placeholder="Choose a person" value={choice.to} options={options} onChange={(to) => onChange({ to })} />
        <input class="inp" aria-label={`Where it stands: ${task.title}`} placeholder="Where it stands (optional)" maxLength={LINE} value={choice.stands} onInput={(e) => onChange({ stands: e.currentTarget.value })} />
      </div>}
    </li>
  );
}

const wordsFor = (name: string) => ({
  waiting: `Waiting to go to ${name}`, working: `Handing over to ${name}…`, done: `Handed over to ${name}`, kept: "Not changed.",
  unsent: `${name} has this task now, but your note was not sent.`, gone: <><b>Your note was not sent.</b> Somebody else has this task now.</>,
});
