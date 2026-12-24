// Adding a goal for the team, or changing one: a few words, and if wanted a number to reach, what is counted, and a day. What is
// "Counts itself from tasks" puts the choice of tasks in place of the number (TaskChoice.tsx); the number stays for when it is
// taken away again. What is typed for a new goal and left stays for the next time in the same workspace, and never follows the person to another one.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, useMakesRoom } from "@mini/kit";
import { parseAmount, typedAs } from "../core/amounts";
import { DAYS_MAX, dayProblem, dayShown, daysLeft, leftWords, mayBe } from "../core/dates";
import { ruleOf, sameRule } from "../core/goalTasks";
import { TITLE_MAX, UNIT_MAX, ofWords, whoDid, type Goal, type GoalFields } from "../core/goals";
import { plain } from "../core/teamToday";
import { teamGoals, type GoalDraft } from "../goalsState";
import { modal, useStore } from "./ctx";
import { TaskChoice } from "./TaskChoice";
import { useSameTeam } from "./teamSheet";

const formOf = (g: Goal): GoalDraft => ({ title: g.title, target: g.target === null ? "" : typedAs(g.target), unit: g.unit, at: "", day: g.day ?? "", ...(g.tasks ? { tasks: g.tasks } : {}) });
/** What was typed, on the goal as it is now: a field the person left alone takes what somebody else made of it. */
const onto = (typed: GoalDraft, was: GoalDraft, now: GoalDraft): GoalDraft => {
  const words = Object.fromEntries((["title", "target", "unit", "at", "day"] as const).map((k) => [k, typed[k] === was[k] ? now[k] : typed[k]])) as unknown as GoalDraft;
  const tasks = sameRule(typed.tasks, was.tasks) ? now.tasks : typed.tasks;
  return tasks ? { ...words, tasks } : words;
};

type Bad = "title" | "target" | "unit" | "at" | "day";

export function GoalDialog({ id }: { /** The goal to change (its key). */ id?: string }) {
  const store = useStore();
  const team = useMemo(() => teamGoals(store), [store]);
  useEffect(() => team.hold(), [team]);
  const now = store.minute.value;
  // The goal as it was when this opened: what is saved is decided against it.
  const [was, setWas] = useState(() => { const g = id ? team.find(id) : undefined; return g?.hand ?? g; });
  const [form, setForm] = useState<GoalDraft>(() => (was ? formOf(was) : (id ? null : team.draft.peek()) ?? { title: "", target: "", unit: "", at: "", day: "" }));
  const [problem, setProblem] = useState<{ what: Bad | null; why: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // A number to reach, or the tasks to count: one takes the other's place.
  useMakesRoom(box, form.tasks ? "tasks" : "number", `:scope > :has([name="goal-target"]), :scope > .gd-pair, :scope > .gd-pair + .nd-say`);
  const saved = useRef(false), opened = useRef(!id || !!was);
  useSameTeam(team, saved, "The workspace changed, so your goal was not saved.", opened.current);
  useEffect(() => { if (!opened.current) store.say("Someone just removed this goal.", "warn"); }, []);

  const set = (v: Partial<GoalDraft>) => { setForm({ ...form, ...v }); setProblem(null); };
  const refuse = (what: Bad, why: string) => { setProblem({ what, why }); box.current?.querySelector<HTMLElement>(`[name="goal-${what}"]`)?.focus(); };
  const close = (keep: boolean) => {
    if (!id && !saved.current) team.draft.value = keep && (form.tasks || [form.title, form.target, form.unit, form.at, form.day].some((v) => v.trim())) ? form : null;
    modal.value = null;
  };
  useEffect(() => { void team.tasks.findBoard(); }, [team]);
  // Where it is now is asked for with a goal's first number. Later it moves by its steps.
  const rule = form.tasks, counts = !rule && !!form.target.trim(), starts = !was || (was.target === null && was.off === undefined);
  const save = async () => {
    if (busy) return;
    const title = plain(form.title, TITLE_MAX);
    if (!title) return refuse("title", "Say what the goal is first.");
    if ([...form.title.trim()].length > TITLE_MAX) return refuse("title", `Keep the goal to ${TITLE_MAX} characters.`);
    const v: GoalFields = { title };
    if (rule) {
      // The same tasks as before may be kept by somebody who cannot see them; new ones are chosen by somebody who can.
      const state = team.tasks.look(rule).state;
      if (!ruleOf(rule)) return setProblem({ what: null, why: "Choose the tasks again." });
      if (!sameRule(rule, was?.tasks) && (state === "closed" || state === "none")) return setProblem({ what: null, why: state === "none" ? "Board is not on this Mini, so there are no tasks to count." : "You can't see the tasks of that project. Choose another one." });
      v.tasks = rule;
      // The number somebody moved by hand waits, with what is counted.
      if (was && was.target !== null) { v.target = was.target; if (was.unit) v.unit = was.unit; }
    } else if (counts) {
      const target = parseAmount(form.target), at = starts && form.at.trim() ? parseAmount(form.at) : { value: 0 };
      if ("why" in target) return refuse("target", target.why);
      if ([...form.unit.trim()].length > UNIT_MAX) return refuse("unit", `Keep it to ${UNIT_MAX} characters.`);
      if ("why" in at) return refuse("at", at.why);
      if (starts && at.value === target.value) return refuse(form.at.trim() ? "at" : "target", "It is there already. Choose another number to reach.");
      v.target = target.value;
      const unit = plain(form.unit, UNIT_MAX);
      if (unit) v.unit = unit;
      if (starts) v.at = at.value;
    }
    if (form.day) {
      // A goal that keeps its day may be past it.
      if (form.day !== was?.day && !mayBe(form.day, team.time())) return refuse("day", dayProblem(team.time()));
      v.day = form.day;
    }
    setBusy(true); setProblem(null);
    const why = await (was ? team.edit(was, v) : team.put(v));
    setBusy(false);
    if (why) { setProblem({ what: null, why }); if (was) { const g = team.find(was.key), cur = g?.hand ?? g ?? was; setWas(cur); setForm(onto(form, formOf(was), formOf(cur))); } return; }
    saved.current = true;
    close(false);
  };

  const title = was ? "Change this goal" : "Add a goal for the team", full = was || saved.current || busy ? null : team.noRoom();
  if (full) return (
    <Dialog title={title} width={440} onClose={() => close(true)} footer={<Button kind="primary" onClick={() => close(true)}>Close</Button>}><p class="nd-say">{full}</p></Dialog>
  );
  const err = (what: Bad) => (problem?.what === what ? problem.why : undefined), left = daysLeft(form.day, now);
  const target = counts ? parseAmount(form.target) : null, unit = plain(form.unit, UNIT_MAX);
  // The hint reads as the card will: from where it is now, and the other way round when that is above the number to reach.
  const typed = starts && form.at.trim() ? parseAmount(form.at) : null, from = starts ? (typed && "value" in typed ? typed.value : 0) : was.total;
  return (
    <Dialog title={title} width={440} onClose={() => close(true)}
      sub={`${was ? `${whoDid(was, team.me(), now)}. ` : ""}Everyone in ${team.place()} sees it on their Dashboard, ${rule ? "and it moves when tasks are finished on Board" : "and members can move it on and change it"}.`}
      footer={<><Button kind="ghost" onClick={() => close(false)}>Cancel</Button><Button kind="primary" busy={busy} disabled={busy} onClick={() => void save()}>{was ? "Save" : "Add"}</Button></>}>
      <div class="nd" ref={box}>
        <Field label="Goal" name="goal-title" value={form.title} placeholder="Customers interviewed" error={err("title")} onInput={(v) => set({ title: v })} onEnter={() => void save()} />
        {(rule || team.tasks.here.value !== false) && (
          <Checkbox checked={!!rule} label="Counts itself from tasks" sub="It shows how many are done, and moves when one is finished on Board." onChange={(on) => set({ tasks: on ? was?.tasks ?? {} : undefined })} />
        )}
        {rule ? <TaskChoice team={team} rule={rule} was={was?.tasks} onChange={(tasks) => set({ tasks })} /> : <Field label="Number to reach (optional)" name="goal-target" value={form.target} error={err("target")} onInput={(v) => set({ target: v })} onEnter={() => void save()}
          hint={target ? ("value" in target ? `Reads “${typedAs(from)} ${ofWords({ target: target.value, unit, down: target.value < (starts ? from : was.start) })}”.` : undefined) : "Without one, the goal is simply done or not done."} />}
        {counts && (
          <div class="nd-until gd-pair">
            <Field label="What is counted (optional)" name="goal-unit" value={form.unit} placeholder="interviews" error={err("unit")} onInput={(v) => set({ unit: v })} onEnter={() => void save()} />
            {starts && <Field label="Where it is now" name="goal-at" value={form.at} placeholder={typedAs(0)} error={err("at")} onInput={(v) => set({ at: v })} onEnter={() => void save()} />}
          </div>
        )}
        <Field label="By (optional)" name="goal-day" type="date" value={form.day} error={err("day")} hint={left !== null && left >= 0 && left <= DAYS_MAX ? `${dayShown(form.day, now, true)}, ${leftWords(left)}` : undefined} onInput={(day) => set({ day })} onEnter={() => void save()} />
        {problem && problem.what === null && <p class="nd-problem" role="alert">{problem.why}</p>}
        {team.offline.value && <p class="nd-say" role="status">{`You are offline. ${was ? "Your change" : "The goal"} is sent when Mini is back online.`}</p>}
      </div>
    </Dialog>
  );
}
