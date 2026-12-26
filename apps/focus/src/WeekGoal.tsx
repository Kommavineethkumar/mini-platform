// A goal for the week (Labs): one line that says how the week is going and what it takes from here. Pressed, it opens the week by
// day against an even pace, up to three things with their share, and the form that sets or changes the goal.
import { Chip, ChipGroup, Disclosure, Icon, IconButton, LinkButton, NumberField } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { WeekGoalLab } from "./useWeekGoal";
import { averageOf, averageSaid, blockLength, goalFrom, goalSaid, goalWeek, HOURS_MAX, HOURS_MIN, overSaid, pickable, startHours, THING_MIN, THINGS_MAX, type Goal, type GoalDraft, type GoalWeek } from "./focusGoal";

type Say = (minutes: number) => string;
const dayName = (at: number): string => new Date(at).toLocaleDateString([], { weekday: "long" });
const draftOf = (g: Goal): GoalDraft => ({ hours: g.minutes / 60, things: g.things.map((t) => ({ key: t.key, title: t.title, hours: t.minutes / 60 })) });

/** `usual` is the length Start would use, for a person with no blocks yet. */
export function WeekGoal({ lab, usual, say }: { lab: WeekGoalLab; usual: number; say: Say }) {
  const [draft, setDraft] = useState<GoalDraft>();
  const box = useRef<HTMLElement>(null), goTo = useRef<"head" | "field">();
  // What was pressed goes with what it did, so the keyboard goes to what took its place.
  useLayoutEffect(() => {
    const to = goTo.current;
    if (!to || !box.current) return;
    const el = to === "field" ? box.current.querySelector<HTMLElement>(".goal-form input") : box.current.querySelector<HTMLElement>(".mini-disc-head");
    if (el) { goTo.current = undefined; el.focus(); }
  });
  if (!lab.ready) return null;
  const { goal, before } = lab, spent = lab.spent ?? [], now = Date.now(), average = averageOf(spent, now);
  const week = goal && lab.spent ? goalWeek(spent, goal, lab.work, now) : undefined;
  const line = goal && week ? goalSaid(week, goal, blockLength(spent, usual), say, dayName) : undefined;
  const form = draft ?? (goal ? undefined : { hours: startHours(average, lab.work, now), things: [] });
  const toggle = (open: boolean) => { setDraft(undefined); lab.setOpen(open); };
  const save = async (g: Goal) => { if (await lab.save(g)) { goTo.current = "head"; setDraft(undefined); } };
  const undo = <p class="goal-said"><span role="status">{before?.said}</span>{before && <LinkButton size="inline" onClick={() => { goTo.current = "head"; setDraft(undefined); void lab.undo(); }}>Undo</LinkButton>}</p>;
  return <section ref={box} class="week-goal" aria-label="Goal for the week" data-mini-region="week-goal" data-mini-region-label="Goal for the week">
    <Disclosure class="goal-fold" open={lab.open} onToggle={toggle}
      title={<span class="goal-line" data-none={goal ? undefined : ""}>{line?.reached && <Icon name="check" size={14} />}<span>{line?.done ?? (goal ? `Your goal is ${say(goal.minutes)} this week` : "Set a goal for the week")}</span></span>} sub={line?.pace}>
      {lab.open && <div class="goal-body">
        {undo}
        {lab.problem && <p role="alert" class="goal-problem">{lab.problem}</p>}
        {goal && !week && <p>Your finished blocks could not be read. <LinkButton size="inline" onClick={lab.reload}>Try again</LinkButton></p>}
        {goal && week && !draft && <Week goal={goal} week={week} say={say} onEdit={() => { goTo.current = "field"; setDraft(draftOf(goal)); }} />}
        {form && <GoalForm draft={form} spent={lab.spent ? pickable(spent, form.things) : []} hint={averageSaid(average, say)} say={say} had={!!goal} onChange={setDraft} onSave={(g) => void save(g)}
          onCancel={() => { goTo.current = "head"; setDraft(undefined); if (!goal) lab.setOpen(false); }}
          onRemove={() => { goTo.current = "head"; setDraft(undefined); void lab.remove(); }} />}
      </div>}
    </Disclosure>
  </section>;
}

function Week({ goal, week, say, onEdit }: { goal: Goal; week: GoalWeek; say: Say; onEdit: () => void }) {
  // The pace line keeps its room, and the tallest day fills the rest.
  const top = Math.max(week.pace * 1.25, ...week.days.map((d) => d.minutes));
  const pace = say(Math.round(week.pace));
  return <>
    <figure class="goal-days">
      <div class="goal-chart">
        <span class="goal-pace" aria-hidden="true" style={{ bottom: `${(week.pace / top) * 100}%` }} />
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
        <ul role="list" aria-label="This week by day">
          {week.days.map((d) => {
            const name = d.when === "today" ? "Today" : dayName(d.at), said = `${name}: ${d.minutes ? say(d.minutes) : d.when === "ahead" ? "still to come" : "no focus"}`;
            return <li key={d.date} data-when={d.when} data-off={d.works ? undefined : ""} title={said}>
              <span class="sr-only">{said}</span>
              <i aria-hidden="true" style={{ height: `${(d.minutes / top) * 100}%` }} />
            </li>;
          })}
        </ul>
      </div>
      <div class="goal-names" aria-hidden="true">{week.days.map((d) => <span key={d.date} data-when={d.when}>{new Date(d.at).toLocaleDateString([], { weekday: "narrow" })}</span>)}</div>
      <figcaption><span class="goal-dash" aria-hidden="true" />{pace} a working day makes {say(goal.minutes)}</figcaption>
    </figure>
    {week.things.length > 0 && <ul class="spent goal-things">
      {week.things.map((t) => <li key={t.key} class="spent-row">
        <span class="spent-t" title={t.title}>{t.title}</span>
        <span class="spent-m">{t.done >= t.minutes ? <><Icon name="check" size={12} /> {say(t.done)}, reached</> : `${say(t.done)} of ${say(t.minutes)}`}</span>
        <span class="spent-bar" aria-hidden="true"><i class="spent-fill" data-none={t.done ? undefined : ""} style={{ width: `${Math.min(100, (t.done / t.minutes) * 100)}%` }} /></span>
      </li>)}
    </ul>}
    <p><LinkButton onClick={onEdit}>Edit goal</LinkButton></p>
  </>;
}

function GoalForm(props: { draft: GoalDraft; spent: { key: string; title: string }[]; hint: string; had: boolean; say: Say; onChange: (d: GoalDraft) => void; onSave: (g: Goal) => void; onCancel: () => void; onRemove: () => void }) {
  const { draft, onChange } = props;
  const [wrong, setWrong] = useState<{ field: string; problem: string }>();
  const things = useRef<HTMLFieldSetElement>(null), added = useRef<string>();
  useLayoutEffect(() => {
    if (added.current === undefined) return;
    added.current = undefined;
    [...(things.current?.querySelectorAll<HTMLInputElement>(".goal-thing input") ?? [])].pop()?.focus();
  }, [draft.things.length]);
  const change = (d: GoalDraft) => { setWrong(undefined); onChange(d); };
  const save = () => {
    const r = goalFrom(draft);
    if ("goal" in r) props.onSave(r.goal); else setWrong(r);
  };
  const over = overSaid(draft, props.say), full = draft.things.length >= THINGS_MAX;
  return <form class="goal-form" noValidate onSubmit={(e) => { e.preventDefault(); save(); }}>
    <NumberField label="Hours a week" value={draft.hours} min={HOURS_MIN} max={HOURS_MAX} step={0.5} steppers onInput={(hours) => change({ ...draft, hours })} hint={props.hint} {...(wrong?.field === "hours" ? { error: wrong.problem } : {})} />
    {(draft.things.length > 0 || props.spent.length > 0) && <fieldset ref={things} class="goal-pick">
      <legend>Hours for up to three things (optional)</legend>
      {draft.things.map((t) => <div key={t.key} class="goal-thing">
        <span class="goal-thing-t" title={t.title}>{t.title}</span>
        <NumberField ariaLabel={`Hours for ${t.title}`} value={t.hours} min={THING_MIN} max={HOURS_MAX} step={0.5} steppers onInput={(hours) => change({ ...draft, things: draft.things.map((x) => (x.key === t.key ? { ...x, hours } : x)) })} {...(wrong?.field === t.key ? { invalid: true, describedBy: "goal-wrong" } : {})} />
        <IconButton icon="x" label={`Take ${t.title} off`} size={14} onClick={() => { change({ ...draft, things: draft.things.filter((x) => x.key !== t.key) }); things.current?.closest("form")?.querySelector<HTMLElement>("input")?.focus(); }} />
      </div>)}
      {wrong && wrong.field !== "hours" && <p id="goal-wrong" role="alert" class="goal-problem">{wrong.problem}</p>}
      {over && <p>{over}</p>}
      {!full && props.spent.length > 0 && <ChipGroup label="What you did lately">
        {props.spent.map((s) => <Chip key={s.key} size="sm" icon="plus" title={s.title} label={`Add ${s.title}`} onClick={() => { added.current = s.key; change({ ...draft, things: [...draft.things, { ...s, hours: 1 }] }); }}>{s.title}</Chip>)}
      </ChipGroup>}
    </fieldset>}
    <div class="goal-acts">
      <button type="submit" class="sec-btn">Save goal</button>
      <LinkButton tone="muted" onClick={props.onCancel}>Cancel</LinkButton>
      {props.had && <LinkButton tone="muted" class="goal-off" onClick={props.onRemove}>Remove goal</LinkButton>}
    </div>
  </form>;
}
