// When a recipe runs by itself: what is chosen, and the routine it makes, for a routine's own sheet (RoutineSheet.tsx) and for the
// line "When" at the end of the recipe editor (WhenRow.tsx). One form and one set of checks for both: what may start it, what it is
// given each time, the question about events only the person sees, and what a run by itself leaves out.
import { useMakesRoom } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useMemo, useRef, useState } from "preact/hooks";
import { type BotRef, type Recipe, type Routine, type ScheduleForm, KNOWN_EVENTS, allowed, askSteps, defaultCatchUp, deviceTzOffset, formatWhen, localParts, newId, nextRuns, resolveInputs, runsFrom, stepName } from "../core";
import { isCalendarKind } from "../calendar";
import { type AfterRef, chainProblem, commandProblem, mayOf } from "../chain";
import { perDayOf } from "../eventRest";
import { type EventRef, FINISHED, PAGE_EVENT, RECORD, eventCooldown, fillFor, knownEvent, startsItself, suggestedFill } from "../events";
import { madeTables } from "../made";
import type { RoutineStart } from "../offer";
import type { WatchRef } from "../pageChange";
import { isQuestion } from "../question";
import { type RecordStart, recordEvent, recordItself, recordProblem } from "../recordStart";
import { keepOnce, sheetProblem } from "../once";
import type { Start, StartWhen } from "../ready/starts";
import { WHEN_NEEDED, tellAtFirst } from "../tellWhen";
import { eventOf, waitsOn } from "../when";
import { yesSteps } from "../whenFire";
import { AfterPick, firstRecipe, handsOn } from "./After";
import type { ActionInfo, RoutineRow } from "./api";
import { InputsForm, initialValues } from "./Detail";
import { BurstLine, EventInputs, type WhenKind } from "./EventWhen";
import { AskToRead } from "./AskToRead";
import { OnlyMe } from "./OnlyMe";
import { PagePick } from "./PagePick";
import { EventTrigger } from "./parts";
import { PausedNote, usePaused } from "./PauseAll";
import { RecordFields, recordPicker } from "./RecordWhen";
import { ScheduleFields, useScheduleFields } from "./scheduleFields";
import { type On, WhenFields, useWhenFields, whenNote } from "./When";
import { useLab } from "./useLab";

/** What was chosen, as a draft of the recipe keeps it (drafts.ts): plain JSON. */
export interface KeptWhen { by: WhenKind; schedule: ScheduleForm; event?: string; after?: AfterRef; watch?: WatchRef; record?: RecordStart; when?: StartWhen; fill: Record<string, string>; values: Record<string, string> }

const NO_ACTIONS: readonly ActionInfo[] = [];

export function useRoutineForm({ recipe, routine, presetInputs, start, ready, kept, recipes, routines, installed, actions = NO_ACTIONS }: {
  recipe: Recipe; routine?: RoutineRow; presetInputs?: Record<string, string>; start?: RoutineStart; ready?: Start; kept?: KeptWhen | undefined;
  recipes: readonly Recipe[]; routines: readonly RoutineRow[]; installed: ReadonlySet<string>; /** Every action there is: the apps the person made are found among them. */ actions?: readonly ActionInfo[];
}) {
  const sug: ScheduleForm = routine?.schedule ?? kept?.schedule ?? start?.schedule ?? recipe.suggested ?? { kind: "weekdays", at: "08:30" };
  // The days of a new one begin with today alone: the five weekdays are a choice of their own.
  const [today] = useState(() => localParts(Date.now(), deviceTzOffset()).wd);
  const sched = useScheduleFields(sug, routine, { every: 30, at: "08:30", ...(routine ? {} : { days: [today] }) });
  const { form, tz } = sched;
  const from = ready ?? routine ?? (kept?.when ? { when: kept.when, eventInputs: kept.fill } : undefined);
  // Labs: a file, an event on Schedule and a download can start it too. One made so stays changeable with the lab off.
  const canWait = useLab("labsWhen") || !!from?.when;
  const wait = useWhenFields(from?.when, routine?.triggerOnEvent || start?.event || kept?.event ? "app" : "file");
  const [catchUp, setCatchUp] = useState<boolean | undefined>(routine?.catchUp);
  const [trigger, setTrigger] = useState(routine?.triggerOnEvent ?? kept?.event ?? start?.event ?? "");
  const [after, setAfter] = useState<AfterRef | undefined>(routine?.after ?? kept?.after ?? start?.after);
  /** With a page change: which of the pages the person watches. None: any of theirs. */
  const [watch, setWatch] = useState<WatchRef | undefined>(routine?.watch ?? kept?.watch ?? start?.watch);
  /** What it waits for in an app the person made. */
  const [record, setRecord] = useState<RecordStart | undefined>(routine?.record ?? kept?.record ?? start?.record);
  const tables = useMemo(() => madeTables(actions), [actions]);
  const [cooldown, setCooldown] = useState(String(routine?.cooldownSec ?? (kept?.event || start?.event ? eventCooldown(kept?.event ?? start?.event ?? "") : 30)));
  /** The most starts in a day; empty is the usual number (eventRest.ts). */
  const [perDay, setPerDay] = useState(routine?.perDay === undefined ? "" : String(routine.perDay));
  const [when, setWhen] = useState<WhenKind>(kept?.by ?? (routine?.schedule.kind === "event" || ready || (!routine && start?.event) ? "event" : "schedule"));
  // Until one is chosen it follows what starts the routine: one for an event speaks only when it needs the person.
  const [chosen, setNotify] = useState<Routine["notify"] | undefined>(routine?.notify);
  const setting = mini.isReady ? mini.settings.notify : undefined;
  const notify = chosen ?? tellAtFirst(setting, when === "event");
  const [fill, setFill] = useState<Record<string, string>>(() => (kept ? kept.fill : from || !start?.event ? fillFor(from && (routine ? waitsOn(routine) : eventOf(from)), recipe.inputs, from?.eventInputs) : start.record ? { ...suggestedFill(recordEvent(start.record), recipe.inputs, initialValues(recipe, presetInputs)), ...fillFor(recordEvent(start.record), recipe.inputs, start.eventInputs) } : start.after ? suggestedFill(start.event, recipe.inputs, initialValues(recipe, presetInputs), handsOn(firstRecipe(start.after, recipes, routines))) : fillFor(start.event, recipe.inputs, start.eventInputs)));
  const [respectFocus, setRespectFocus] = useState(routine?.respectFocus === true);
  const [given, paintValues] = useState(() => initialValues(recipe, routine?.inputs ?? kept?.values ?? presetInputs));
  const currentValues = useRef(given);
  // What is asked can change while this is open (in the editor): an input that came later starts with its own answer.
  const values = useMemo(() => initialValues(recipe, given), [recipe.inputs, given]);
  currentValues.current = values;
  const composing = useRef(new Set<string>());
  const setValues = (next: Record<string, string>) => { currentValues.current = next; paintValues(next); };
  const [error, setError] = useState<string | null>(null);
  const onEvent = when === "event";
  /** The event a kind stands for: the app's that is picked, or the one of a file, a meeting or a download. */
  const eventFor = (on: On, app: string) => (canWait && on !== "app" ? eventOf({ when: { on } }) ?? "" : app);
  const event = onEvent ? eventFor(wait.on, trigger) : trigger;
  /** What an answer can be taken from: a record has the fields of its own table. */
  const sourceOf = (name: string): EventRef => (name === RECORD && record ? recordEvent(record) : name);
  const source = sourceOf(event);
  /** What the one it runs after hands on; anything an app's event carries. */
  const givesOfNow = (a = after) => (event === FINISHED || a !== after ? handsOn(firstRecipe(a, recipes, routines)) : undefined);
  /** It waits for one of the lab's kinds, kept as the routine's `when`, not for an app's event. */
  const own = canWait && onEvent && wait.on !== "app";
  /** The events of the apps that are here; the one a saved routine waits for is always shown by its name. */
  const events = useMemo(() => [...KNOWN_EVENTS.filter((e) => !installed.size || installed.has(knownEvent(e)?.appId ?? "")), ...(recipes.length > 1 ? [FINISHED] : [])], [installed, recipes.length]);
  const pickEvent = (event: string) => {
    setTrigger(event);
    // beside a schedule the answers typed here stay, since the scheduled runs need them
    setFill(onEvent ? suggestedFill(event, recipe.inputs, currentValues.current, event === FINISHED ? handsOn(firstRecipe(after, recipes, routines)) : undefined) : {});
    setCooldown(String(eventCooldown(event)));
    setError(null);
  };
  const pickRecord = (next: RecordStart) => {
    // The same fields: what was chosen to come from them stays.
    if (next.list !== record?.list || trigger !== RECORD) setFill(onEvent ? suggestedFill(recordEvent(next), recipe.inputs, currentValues.current) : {});
    if (trigger !== RECORD) setCooldown(String(eventCooldown(RECORD)));
    setTrigger(RECORD);
    setRecord(next);
    setError(null);
  };
  const pickAfter = (next: AfterRef) => {
    if (next.recipeId !== after?.recipeId || next.routineId !== after?.routineId) setFill(suggestedFill(FINISHED, recipe.inputs, currentValues.current, handsOn(firstRecipe(next, recipes, routines))));
    setAfter(next);
    setError(null);
  };
  /** The event of the choice not shown, so going to and fro loses nothing and nothing stays on unseen. */
  const other = useRef("");
  const pickWhen = (next: WhenKind) => {
    if (next === when) return;
    const back = other.current || (next === "event" ? trigger : "");
    other.current = trigger;
    setWhen(next);
    setTrigger(back);
    setFill(next === "event" ? suggestedFill(sourceOf(eventFor(wait.on, back)), recipe.inputs, currentValues.current, eventFor(wait.on, back) === FINISHED ? handsOn(firstRecipe(after, recipes, routines)) : undefined) : {});
    setError(null);
  };
  const pickKind = (on: On) => { setFill(suggestedFill(sourceOf(eventFor(on, trigger)), recipe.inputs, currentValues.current)); setError(null); };
  const formError = sheetProblem(routine, form, tz, Date.now());
  const paused = usePaused(); // all of them: this one waits too
  const preview = useMemo(() => nextRuns(form, tz, runsFrom({ skipUntil: routine?.skipUntil, ...(paused ? { held: paused } : {}) }, Date.now()), 3), [JSON.stringify(form), tz, paused]);

  /**
   * The routine as it is chosen now, for `made` (the recipe as it is saved), or what is in the way, in words. Nothing is saved.
   * `id` and `createdAt` are those of the one saved before.
   */
  const routineFor = (made: Recipe, o: { label: string; allow: string[]; id?: string | undefined; createdAt?: number | undefined; botTrigger?: BotRef | undefined; enabled?: boolean }): Routine | string => {
    const name = o.label.trim();
    if (!name) return "Give the routine a name.";
    if (!onEvent && formError) return formError;
    if (own && typeof wait.when === "string") return wait.when;
    if (onEvent && !own && !trigger.trim()) return "Pick what the routine waits for.";
    if (event === FINISHED && ((!after?.recipeId && !after?.routineId) || after.gone)) return "Choose which recipe or routine it runs after.";
    const from = event === RECORD ? record : undefined, unready = from && actions.length ? recordProblem(from, tables.find((t) => t.list === from.list)) : null;
    if (unready || (event === RECORD && !from)) return unready ?? "Pick what the routine waits for.";
    const may = (a: string) => allowed(made.actions, a), itself = from ? recordItself(from, made, may) : startsItself(event, may);
    if (itself) return itself;
    const taken = fillFor(source, made.inputs, fill, givesOfNow());
    const command = commandProblem(event, made, taken);
    if (command) return command;
    // an answer that comes from what happened is not asked for here (a schedule beside the event still needs one)
    const asked = onEvent ? { ...made, inputs: made.inputs.map((i) => (taken[i.name] ? { ...i, required: false } : i)) } : made;
    let inputs: Record<string, string>;
    try { inputs = resolveInputs(asked, currentValues.current); } catch (e) { return (e as Error).message; }
    const now = Date.now();
    const r: Routine = keepOnce(routine, {
      id: o.id ?? newId("rt", now),
      recipeId: made.id,
      label: name.slice(0, 80),
      inputs,
      // What belongs to a time or to an app's event has no meaning for one that waits for a file, a meeting or a download.
      ...(own && typeof wait.when !== "string" ? { schedule: { kind: "event" as const }, when: wait.when } : {
        schedule: onEvent ? { kind: "event" as const } : form,
        catchUp: catchUp ?? defaultCatchUp(form),
        ...(respectFocus ? { respectFocus: true } : {}),
        ...(routine?.nextSlot !== undefined ? { nextSlot: routine.nextSlot } : {}),
        ...(routine?.skipUntil !== undefined ? { skipUntil: routine.skipUntil } : {}),
        ...(routine?.failures ? { failures: routine.failures } : {}),
        triggerOnEvent: trigger.trim() || undefined,
        ...(trigger === FINISHED && after ? { after } : {}),
        ...(trigger === PAGE_EVENT && watch ? { watch } : {}),
        ...(trigger === RECORD && record ? { record } : {}),
        cooldownSec: trigger ? Math.max(0, Number(cooldown) || 0) : undefined,
        ...(trigger && Number(perDay) > 0 ? { perDay: perDayOf({ perDay: Number(perDay) }) } : {}),
      }),
      tzOffsetMinutes: tz,
      ...(o.botTrigger ? { botTrigger: o.botTrigger } : {}),
      ...(Object.keys(taken).length ? { eventInputs: taken } : {}),
      notify,
      allow: o.allow,
      enabled: o.enabled ?? true,
      createdAt: o.createdAt ?? now,
      updatedAt: now,
    }, now);
    return chainProblem(r, routines, mayOf([...recipes.filter((x) => x.id !== made.id), made])) || r;
  };

  const keptNow = (): KeptWhen => ({
    by: when, schedule: form, fill, values, ...(trigger ? { event: trigger } : {}), ...(after ? { after } : {}), ...(watch ? { watch } : {}), ...(record ? { record } : {}),
    ...(own ? { when: typeof wait.when !== "string" ? wait.when : wait.on === "file" ? { on: "file" } : wait.on === "meeting" ? { on: "meeting", before: wait.before } : { on: "download" } } : {}),
  });

  return {
    recipe, routine, ready, recipes, routines, sched, form, tz, canWait, from, wait, own, events, event, source, onEvent, when, pickWhen, pickKind, trigger, pickEvent, after, pickAfter, watch, setWatch, record, pickRecord, tables, known: actions.length > 0, cooldown, setCooldown, perDay, setPerDay,
    catchUp, setCatchUp, respectFocus, setRespectFocus, notify, setNotify, setting, fill, setFill, givesOfNow, values, setValues, currentValues, composing, error, setError, formError, preview, paused, routineFor, keptNow,
  };
}
export type RoutineForm = ReturnType<typeof useRoutineForm>;

/** "At a time" or "When something happens", as it was picked: the few things each needs. `told`: said when it speaks only when it has to. */
export function WhenChoice({ f, told }: { f: RoutineForm; told: string }) {
  // A schedule and an event take each other's place; "Another recipe has finished" and a record of an app the person made ask which one.
  const whenBox = useRef<HTMLDivElement>(null), eventBox = useRef<HTMLDivElement>(null);
  useMakesRoom(whenBox, f.when, ":scope > .rc-ev-in, :scope > .rc-parts");
  const asks = f.trigger === FINISHED || f.trigger === RECORD;
  useMakesRoom(eventBox, asks ? f.trigger : f.trigger ? "event" : "", asks ? ":scope > :not(:first-child)" : ":not(*)");
  const quiet = !f.routine && f.notify === WHEN_NEEDED && <div class="rc-sub">{told}</div>;
  return (
    <div ref={whenBox} class="rc-parts">
      {f.canWait && f.onEvent && <WhenFields w={f.wait} onKind={f.pickKind} start={f.ready} />}
      {!f.onEvent ? <ScheduleFields s={f.sched} /> : f.own ? quiet : <div ref={eventBox} class="rc-ev-in"><EventTrigger main events={f.events} value={f.trigger} onChange={f.pickEvent} made={recordPicker(f.tables, f.trigger === RECORD ? f.record : undefined, f.pickRecord)} />{f.trigger === RECORD && f.record && <RecordFields value={f.record} table={f.tables.find((t) => t.list === f.record?.list) ?? (f.known ? undefined : { ...f.record, fields: [] })} onChange={f.pickRecord} />}{f.trigger === FINISHED && <AfterPick value={f.after} onChange={f.pickAfter} recipes={f.recipes} routines={f.routines} self={{ recipeId: f.recipe.id, ...(f.routine ? { routineId: f.routine.id } : {}) }} />}{f.trigger === PAGE_EVENT && <PagePick value={f.watch} onChange={f.setWatch} />}<BurstLine event={f.trigger} cooldown={f.cooldown} perDay={f.perDay} />
        {quiet}</div>}
    </div>
  );
}

/** What it is given at each run, the question about events only the person sees, what a run by itself leaves out, and when it runs next. */
export function WhenGiven({ f, title, actions = [], timed }: { f: RoutineForm; title: string; actions?: readonly ActionInfo[]; /** When it runs next is said elsewhere. */ timed?: boolean }) {
  const { recipe } = f;
  const composition = (name: string, on: boolean) => { if (on) f.composing.current.add(name); else f.composing.current.delete(name); };
  const waits = f.onEvent ? yesSteps(recipe, (id) => actions.find((a) => a.id === id)?.sideEffect) : [];
  // The dates of a monthly, few-weeks or one-time routine are said with its own fields.
  const next = (f.paused && !f.preview.length) || isCalendarKind(f.form.kind) ? "" : f.preview.length ? `Next runs: ${f.preview.map((p) => formatWhen(p, f.tz, Date.now(), f.form.timeZone)).join(", ")}`
    : f.routine?.host?.nextAt ? `Next run: ${formatWhen(f.routine.host.nextAt, f.tz, Date.now(), f.form.timeZone)}` : "Mini works out the next run when you save.";
  const asks = askSteps(recipe).flatMap((i) => (recipe.steps[i] ? [`“${stepName(recipe.steps[i])}”`] : []));
  return (
    <>
      {recipe.inputs.length > 0 && <div class="rc-group"><div class="cap">{title}</div>
        {f.onEvent ? <EventInputs recipe={recipe} event={f.source} fill={f.fill} gives={f.givesOfNow()} onFill={f.setFill} values={f.values} onChange={f.setValues} onComposition={composition} />
          : <InputsForm recipe={recipe} values={f.values} onChange={f.setValues} onComposition={composition} />}
      </div>}
      <OnlyMe recipe={recipe} event={f.onEvent ? f.event : f.trigger} />
      <AskToRead recipe={recipe} />
      {waits.length > 0 && <div class="rc-sub">It stops at {waits.map((n) => `“${n}”`).join(" and ")} and waits up to a day for your yes.</div>}
      {!f.onEvent && asks.length > 0 && <div class="rc-sub">Run by itself, it leaves out {asks.join(" and ")}, because {asks.length === 1 ? "that asks" : "those ask"} you first.</div>}
      {recipe.steps.some(isQuestion) && !waits.length && <div class="rc-sub">This recipe asks you a question. A run stops there and waits up to a day for your answer; other runs are skipped until then.</div>}
      <PausedNote />
      {/* One line that stays, so that a change in it is read out: what is wrong with the times, or when it runs next. */}
      {!f.onEvent && !timed && <div role="status" class={f.formError ? "rc-err" : next ? "rc-sub" : "sr-only"}>{f.formError || next}</div>}
    </>
  );
}

/** What it does not do, said before it is saved. */
export const WhenNote = ({ f }: { f: RoutineForm }) => (f.own && f.wait.on !== "app" ? <div class="rc-sub">{whenNote(f.wait.on, fillFor(f.event, f.recipe.inputs, f.fill))}</div> : null);
