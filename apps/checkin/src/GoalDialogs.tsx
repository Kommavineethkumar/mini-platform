// What is filled in for a goal: the goal itself, where it is now, and how it ends. Each says what went wrong beside its own button and
// keeps what was written until it is through. See goals.ts.
import { useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Radio, Segmented, Select, TextArea } from "@mini/kit";
import { writtenParts } from "./checkinBody";
import type { Update } from "./core";
import { amount, DONE_MAX, formOf, formProblems, newSaying, nextPeriod, NOTE_MAX, nowWords, periodChoices, periodWords, reachedBy, tiedIn, typedAmount, type Ending, type Goal, type GoalForm, type Measure } from "./goals";
import { onDay } from "./days";
import { SayFields } from "./GoalSays";
import type { Person } from "./round";
import type { Goals, Outcome } from "./useGoals";

const OTHER = "other", TYPES: { value: Measure["type"]; label: string }[] = [{ value: "number", label: "A number" }, { value: "percent", label: "A percent" }, { value: "done", label: "Done or not done" }];
type Finished = (out: Extract<Outcome, { undo: unknown }>) => void;

/** One press at a time, and its answer. */
function useSend(onDone: Finished): { busy: boolean; problem: string | null; send(go: () => Promise<Outcome>): Promise<void> } {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), on = useRef(false);
  return { busy, problem, send: async go => {
    if (on.current) return;
    on.current = true; setBusy(true); setProblem(null);
    const out = await go();
    on.current = false; setBusy(false);
    if ("why" in out) setProblem(out.why); else onDone(out);
  } };
}

export function GoalEdit({ goals, goal, people, now, onClose, onDone }: { goals: Goals; goal: Goal | null; /** Undefined while they are read. */ people: readonly Person[] | null | undefined; now: number; onClose(): void; onDone: Finished }) {
  const [form, setForm] = useState<GoalForm>(() => formOf(goal, now, goals.me)), [asked, setAsked] = useState(false), { busy, problem, send } = useSend(onDone);
  const choices = periodChoices(now), same = (p: { from: string; to: string }) => p.from === form.from && p.to === form.to;
  const [other, setOther] = useState(() => !choices.some(same)), wrong = formProblems(form), problems = asked ? wrong : {}, over = form.done.trim().length - DONE_MAX;
  const set = (more: Partial<GoalForm>) => setForm(f => ({ ...f, ...more }));
  const known = [...people ?? [], ...(goal?.who && !people?.some(p => p.id === goal.who?.id) ? [goal.who] : [])].filter((p, i, all) => all.findIndex(x => x.id === p.id) === i);
  const save = () => {
    if (Object.keys(wrong).length || over > 0) { setAsked(true); return; }
    void send(() => goals.save(form, goal, known));
  };
  const said = !!goal?.said.length, kind = goal?.measure.type;
  return <Dialog title={goal ? "Change this goal" : "Add a goal"} sub={goals.shared ? `Everyone in ${goals.place} sees it.` : "Only you see it."} width={560} typed={form} onClose={() => { if (!busy) onClose(); }} footer={<>
    <Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} onClick={save}>{goal ? "Save" : "Add goal"}</Button></>}>
    <div class="goal-form">
      <Field label="What do you want to reach?" placeholder="More people finish the sign-up" value={form.title} disabled={busy} required error={problems.title} onInput={title => set({ title })} onEnter={save} />
      <TextArea label="What does done look like?" rows={2} placeholder="Six in ten people who start get to their first project" value={form.done} disabled={busy} onInput={done => set({ done })} error={over > 0 ? `Shorten it by ${over}.` : undefined} />
      <div class="goal-field"><span class="lbl" aria-hidden="true">How can you tell?</span><Segmented<Measure["type"]> kind="choice" label="How can you tell?" value={form.type} items={TYPES} onChange={type => set({ type, ...(type === "percent" && !form.target ? { target: "100" } : {}) })} /></div>
      {form.type !== "done" && <div class="goal-row">
        <Field label={form.type === "percent" ? "From (percent)" : "From"} type="number" value={form.start} disabled={busy} error={problems.start} onInput={start => set({ start })} />
        <Field label={form.type === "percent" ? "To (percent)" : "To"} type="number" value={form.target} disabled={busy} error={problems.target} onInput={v => set({ target: v })} />
        {form.type === "number" && <Field label="Of what?" placeholder="signups" value={form.unit} disabled={busy} onInput={unit => set({ unit })} />}
      </div>}
      {said && kind !== form.type && <p class="muted lab-small">What was said of it so far stays, with the numbers it had then.</p>}
      <div class="goal-row">
        <Select label="When" value={other ? OTHER : `${form.from} ${form.to}`} disabled={busy} onChange={v => { if (v === OTHER) { setOther(true); return; } const [from = "", to = ""] = v.split(" "); setOther(false); set({ from, to }); }}
          options={[...choices.map(c => ({ value: `${c.from} ${c.to}`, label: c.label })), { value: OTHER, label: "Other days" }]} />
        {goals.shared && <Select label="Who looks after it?" value={form.who} disabled={busy} onChange={who => set({ who })} options={[{ value: "", label: people === undefined ? "Reading who is here…" : "Nobody yet" }, ...known.map(p => ({ value: p.id, label: p.id === goals.me ? `${p.name} (you)` : p.name }))]} />}
      </div>
      {other && <div class="goal-row"><Field label="First day" type="date" value={form.from} disabled={busy} onInput={from => set({ from })} /><Field label="Last day" type="date" value={form.to} disabled={busy} error={problems.to} onInput={to => set({ to })} /></div>}
      {goals.offline && <p class="muted lab-small" role="status">You are offline. It goes out when you are back online.</p>}
      <ErrorNote error={problem} />
    </div>
  </Dialog>;
}

/** Says where a goal is without writing a check-in. The lines of one's latest check-in can still be tied to it, and it goes with that one. */
export function GoalSay({ goals, goal, latest, now, onClose, onDone }: { goals: Goals; goal: Goal; latest: Update | null; now: number; onClose(): void; onDone: Finished }) {
  // The check-in it goes with has not said anything of this goal yet; a second word on the same day is one of its own.
  const free = latest && !goal.said.some(s => s.on === latest.id && s.mine) ? latest : null, parts = free && writtenParts(free.body);
  const [from] = useState(() => ({ done: tiedIn(parts?.done.join("\n") ?? ""), blockers: tiedIn(parts?.blockers.join("\n") ?? "") }));
  const [say, setSay] = useState(() => newSaying(goal)), { busy, problem, send } = useSend(onDone), bad = typedAmount(say.value) === null || say.note.trim().length > NOTE_MAX;
  const tied = say.lines.length + say.blockers.length > 0;
  return <Dialog title="Say where it is" sub={goal.title} width={520} typed={say} onClose={() => { if (!busy) onClose(); }} footer={<>
    <Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={bad} onClick={() => void send(() => goals.say(say, from, tied && free ? free : undefined))}>Save</Button></>}>
    <div class="goal-form">
      <SayFields g={goal} say={say} from={from} disabled={busy} onChange={setSay} />
      {free && from.done.length + from.blockers.length > 0 && <p class="muted lab-small">The lines are from your check-in {onDay(free.createdAt, now)}.</p>}
      {goals.shared && <p class="muted lab-small">{goals.offline ? "You are offline. It goes out when you are back online." : `Everyone in ${goals.place} can read it, with your name.`}</p>}
      <ErrorNote error={problem} />
    </div>
  </Dialog>;
}

export function GoalFinish({ goals, goal, now, onClose, onDone }: { goals: Goals; goal: Goal; now: number; onClose(): void; onDone: Finished }) {
  const [how, setHow] = useState<Ending>(reachedBy(goal.measure, goal.now) ? "reached" : "carried"), [note, setNote] = useState(""), { busy, problem, send } = useSend(onDone), over = note.trim().length - NOTE_MAX;
  const next = periodWords(nextPeriod(goal), now), numbers = goal.measure.type !== "done";
  const ways: { how: Ending; label: string; sub: string }[] = [
    { how: "reached", label: "It is reached", sub: `It is at ${nowWords(goal).toLowerCase()}.` },
    { how: "carried", label: `Carry it on into ${next}`, sub: numbers && goal.now !== (goal.measure as { target: number }).target ? `It goes on from ${amount(goal.measure, goal.now)}, as a goal of its own.` : "It goes on as a goal of its own." },
    { how: "stopped", label: "Stop it here", sub: "It stays to look back on." },
  ];
  return <Dialog title="Finish this goal" sub={goal.title} width={480} typed={[how, note]} first='input[type="radio"]:checked' onClose={() => { if (!busy) onClose(); }} footer={<>
    <Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={over > 0} onClick={() => void send(() => goals.finish(goal, how, note))}>{how === "reached" ? "Finish it" : how === "carried" ? "Carry it on" : "Stop it"}</Button></>}>
    <div class="goal-form">
      <fieldset class="goal-ways"><legend class="lbl">How does it end?</legend>{ways.map(w => <Radio key={w.how} name="goal-end" checked={how === w.how} label={w.label} sub={w.sub} disabled={busy} onChange={() => setHow(w.how)} />)}</fieldset>
      <TextArea label="A few words to close it, if you like" placeholder="What it brought, or what you would do differently" rows={2} value={note} disabled={busy} onInput={setNote} error={over > 0 ? `Shorten it by ${over}.` : undefined} />
      {goals.offline && <p class="muted lab-small" role="status">You are offline. It goes out when you are back online.</p>}
      <ErrorNote error={problem} />
    </div>
  </Dialog>;
}
