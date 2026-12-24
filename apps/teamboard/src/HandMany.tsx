// "Hand over my work" in My tasks: several of my open tasks given to teammates in one go, for time off or a new role. First
// what goes to whom, with who will be told; then the same dialog says what happened to each task. The work is handSeveral.ts's.
//
// The list is the one there was when the dialog opened. Each task is read again right before it goes, so nothing a teammate did
// meanwhile is undone, and a task that could not go says why.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Checkbox, Dialog, Icon, LinkButton, Listbox, Skeleton, Spinner, TextArea, useWhoAway } from "@mini/kit";
import { awayDays, awaySub } from "./awayWords";
import { byName, namesById } from "./boardPeople";
import { dueInfo } from "./core";
import type { Ctx, MyTask } from "./core";
import { countOf, endWords, firstChoices, giveAll, inTurn, LINE, MOST, NO_CHOICE, noteAgain, noteFor, passOne, SOON_DAYS, takers, tasksWord, toldOf, toldWords, workOf } from "./handSeveral";
import type { Choice, Choices, Pass, Step, Steps, Work, WorkRow } from "./handSeveral";
import { readBoards } from "./handReads";
import type { BoardApi } from "./portal";
import "./handOver.css";
import "./handMany.css";

interface Job { row: WorkRow; pass: Pass }
/** What the footer asks before the dialog closes. */
type Asking = "" | "discard" | "stop" | "unsent";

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
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [steps, paintSteps] = useState<Steps>({});
  const [running, setRunning] = useState(false);
  const [asking, paintAsking] = useState<Asking>("");
  const live = useRef(true), busy = useRef(false), stepsNow = useRef<Steps>({}), retried = useRef(new Set<string>());
  /** The run waits here while the person is asked whether to stop. */
  const gate = useRef<{ asking: boolean; stop: boolean; go?: () => void }>({ asking: false, stop: false });
  const head = useRef<HTMLDivElement>(null);

  const read = useCallback(async () => {
    setWork(null);
    const w = workOf(shown, await readBoards(ctx, shown, () => live.current), meId, today);
    if (!live.current) return;
    setWork(w);
    setChoices((was) => ({ ...firstChoices(w.rows), ...was }));
  }, [shown, meId]);
  useEffect(() => {
    live.current = true;
    void read();
    // The task that is on its way still gets its note; the ones after it are not begun.
    return () => { live.current = false; gate.current.go?.(); };
  }, [read]);

  const rows = work?.rows ?? [];
  const people = useMemo(() => takers(rows), [work]);
  const names = useMemo(() => namesById(people, meId), [people, meId]);
  const nameOf = (id: string) => names.get(id) ?? "A teammate";
  const away = useWhoAway(mini, awayDays(today));
  const options = (of: WorkRow["people"], due?: string | null) => of.map((p) => ({ value: p.id, label: nameOf(p.id), name: nameOf(p.id), sub: awaySub(away, p.id, today, due ?? "") })).sort(byName).map(({ value, label, sub }) => ({ value, label, ...(sub ? { sub } : {}) }));
  const told = toldOf(rows, choices);
  const missed = all ? rows.filter((r) => choices[r.task.id]?.on && !r.people.some((p) => p.id === all)).length : 0;
  const canTick = Math.min(MOST, rows.filter((r) => r.people.length).length);
  const count = countOf(steps);

  const ask = (next: Asking) => { gate.current.asking = next === "stop"; paintAsking(next); if (!gate.current.asking) { gate.current.go?.(); delete gate.current.go; } };
  const change = (id: string, part: Partial<Choice>) => setChoices((was) => ({ ...was, [id]: { ...NO_CHOICE, ...was[id], ...part } }));
  const tickAll = (on: boolean) => setChoices((was) => {
    let n = 0;
    return Object.fromEntries(rows.map((r) => [r.task.id, { ...NO_CHOICE, ...was[r.task.id], on: on && r.people.length > 0 && ++n <= MOST }]));
  });

  const run = async (list: Job[]) => {
    if (busy.current || !list.length) return;
    busy.current = true;
    gate.current = { asking: false, stop: false };
    const by = new Map(list.map((j) => [j.pass.id, j.pass]));
    const say = (id: string, step: Step) => { stepsNow.current = { ...stepsNow.current, [id]: step }; if (live.current) paintSteps(stepsNow.current); };
    for (const id of by.keys()) say(id, { at: "waiting" });
    setRunning(true);
    requestAnimationFrame(() => { if (live.current) head.current?.focus({ preventScroll: true }); });
    const may = async () => {
      if (gate.current.asking && live.current) await new Promise<void>((go) => { gate.current.go = go; });
      return live.current && !gate.current.stop;
    };
    await inTurn([...by.keys()], async (id) => {
      const again = retried.current.has(id);
      retried.current.add(id);
      return passOne(api, by.get(id) as Pass, nameOf, again);
    }, say, may);
    busy.current = false;
    const end = countOf(stepsNow.current);
    if (!live.current) { if (end.unsent) mini.ui.toastError(`${tasksWord(end.unsent)} went over, but not with your note.`); return; }
    setRunning(false);
    ask("");
    if (end.done || end.unsent) onChanged();
  };
  const start = () => {
    if (busy.current || jobs || !told.ticked || told.open || told.ticked > MOST) return;
    const since = Date.now();
    const list = rows.flatMap((row): Job[] => {
      const c = choices[row.task.id];
      return c?.on ? [{ row, pass: { id: row.task.id, from: meId, to: c.to, me: meId, body: noteFor(c, know), since, doneColumn: row.doneColumn } }] : [];
    });
    setJobs(list);
    void run(list);
  };
  const rest = () => (jobs ?? []).filter((j) => { const s = steps[j.pass.id]; return s?.at === "kept" && s.retry; });
  const sendNote = async (j: Job) => {
    const was = stepsNow.current[j.pass.id];
    if (busy.current || was?.at !== "unsent") return;
    busy.current = true;
    const put = (step: Step) => { stepsNow.current = { ...stepsNow.current, [j.pass.id]: step }; if (live.current) paintSteps(stepsNow.current); };
    put({ at: "working" });
    const now = await noteAgain(api, j.pass, was);
    put(now);
    busy.current = false;
    if (live.current) head.current?.focus({ preventScroll: true });
    else if (now.at === "unsent") mini.ui.toastError(`${nameOf(j.pass.to)} did not get your note.`);
  };

  const written = !!know.trim() || Object.values(choices).some((c) => c.to || c.stands.trim());
  const leave = () => {
    if (asking) { ask(""); return; }
    if (running) { ask("stop"); return; }
    if (jobs ? count.unsent > 0 : written) { ask(jobs ? "unsent" : "discard"); return; }
    if (!busy.current) onClose();
  };

  const footer = asking === "discard" ? <><span class="hm-told" role="alert">Discard what you chose?</span><Button onClick={() => ask("")}>Keep choosing</Button><Button kind="danger" onClick={onClose}>Discard</Button></>
    : asking === "stop" ? <><span class="hm-told" role="alert">{count.left ? `${tasksWord(count.left)} not handed over yet. Stop here?` : "Stop here?"}</span><Button onClick={() => ask("")}>Keep going</Button><Button kind="danger" onClick={() => { gate.current.stop = true; ask(""); }}>Stop</Button></>
    : asking === "unsent" ? <><span class="hm-told" role="alert">{count.unsent === 1 ? "One note was not sent." : `${count.unsent} notes were not sent.`} Close all the same?</span><Button onClick={() => ask("")}>Go back</Button><Button kind="danger" onClick={onClose}>Close without sending</Button></>
    : running ? <Button onClick={leave}>Stop</Button>
    : jobs ? <>{count.retry > 0 && <Button onClick={() => void run(rest())}>Try {tasksWord(count.retry)} again</Button>}<Button kind="primary" onClick={leave}>Done</Button></>
    : <>
      {rows.length > 0 && <p class="hm-told" role="status">{told.ticked > MOST ? `${told.ticked} are ticked. Hand over ${MOST} at most in one go.` : <>
        {toldWords(told, nameOf)}{told.open > 0 && ` Choose a person for ${told.people.length ? `${told.open} more` : tasksWord(told.open)}.`}{!told.ticked && "Tick the tasks to hand over."}</>}</p>}
      <Button onClick={leave}>Cancel</Button>
      <Button kind="primary" disabled={!told.ticked || told.open > 0 || told.ticked > MOST} onClick={start}>{told.ticked ? `Hand over ${tasksWord(told.ticked)}` : "Hand over"}</Button>
    </>;

  return (
    <Dialog title="Hand over my work" sub={jobs ? undefined : "For time off or a new role. Your teammates get the tasks you tick."} width={620} onClose={leave} footer={footer} class="hm">
      {jobs ? <div class="hm-form">
        <div ref={head} tabIndex={-1} class="hm-head" role="status">{running ? `Handing over ${Math.min(jobs.length, jobs.length - count.left + 1)} of ${jobs.length}` : endWords(count)}</div>
        <ul class="hm-rows" aria-label="Tasks">{jobs.map((j) => <Went key={j.pass.id} job={j} step={steps[j.pass.id] ?? { at: "waiting" }} name={nameOf(j.pass.to)} busy={running} onNote={() => void sendNote(j)} />)}</ul>
      </div>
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

function Went({ job, step, name, busy, onNote }: { job: Job; step: Step; name: string; busy: boolean; onNote: () => void }) {
  return (
    <li class="hm-row">
      <span class="hm-title">{job.row.task.title}</span>
      <div class="hm-state" data-at={step.at}>
        {step.at === "done" ? <Icon name="check" size={14} /> : step.at === "working" ? <Spinner label="" /> : step.at === "waiting" ? null : <Icon name="warn" size={14} />}
        <span class="hm-why">{step.at === "waiting" ? `Waiting to go to ${name}` : step.at === "working" ? `Handing over to ${name}…` : step.at === "done" ? `Handed over to ${name}`
          : step.at === "kept" ? <><b>Not changed.</b> {step.why}</>
          : step.gone ? <><b>Your note was not sent.</b> Somebody else has this task now.</>
          : <><b>{name} has this task now, but your note was not sent.</b> {step.error}</>}</span>
      </div>
      {step.at === "unsent" && !step.gone && <div class="hm-pick"><Button size="sm" disabled={busy} label={`Send the note again: ${job.row.task.title}`} onClick={onNote}>Send the note again</Button></div>}
    </li>
  );
}
