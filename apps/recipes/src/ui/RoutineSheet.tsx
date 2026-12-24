// A6 "Edit routine": name, when (days and time, an interval, or something that happens), when done, what it may do, next runs.
import { Button, Checkbox, Field, IconButton, LinkButton, Select, Sheet } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useMemo, useRef, useState } from "preact/hooks";
import { type BotRef, type Recipe, type Routine, type ScheduleForm, ROUTINE_EVENT, allowed, cleanBotRef, defaultCatchUp, deviceTzOffset, deviceZone, formatWhen, lastRan, midLine, newId, nextRuns, KNOWN_EVENTS, resolveInputs, runsFrom, setAllowedAction } from "../core";
import { isCalendarKind } from "../calendar";
import { keepOnce, sheetProblem } from "../once";
import { UNDO } from "../recentlyDeleted";
import type { Start } from "../ready/starts";
import { eventOf, waitsOn } from "../when";
import { type ActionInfo, type RoutineRow, api, explain } from "./api";
import { BotPicker } from "./BotPicker";
import { type AfterRef, chainProblem, followersOf, goneWords, intoCommand, mayOf, renamedWords } from "../chain";
import { type EventRef, FINISHED, RECORD, eventCooldown, fillFor, knownEvent, startsItself, suggestedFill } from "../events";
import { InputsForm, initialValues } from "./Detail";
import { AfterPick, firstRecipe, handsOn } from "./After";
import { useHeld } from "./drafts";
import { madeTables } from "../made";
import { type RecordStart, recordEvent, recordItself, recordLabel, recordProblem } from "../recordStart";
import { RecordFields, RecordRows, findsRecords, recordRowCount } from "./RecordWhen";
import { OnlyMe } from "./OnlyMe";
import { BurstLine, EventInputs, type WhenKind, WhenSwitch } from "./EventWhen";
import { useFocusBack } from "./focus";
import { AppTiles, type CatalogueStatus, EventTrigger, RunResult, StepsPreview } from "./parts";
import type { RoutineStart } from "../offer";
import { RunBeside } from "./Runners";
import type { Team } from "./useTeam";
import { WHEN_NEEDED, tellAtFirst, tellChoices } from "../tellWhen";
import { ScheduleFields, ScheduleMoreControls, tzName, useActiveSheet, useScheduleFields } from "./scheduleFields";
import { StartNote } from "./RoutineOffers";
import { scheduleWords, startWords } from "../routineWords";
import { useLab } from "./useLab";
import { type On, WhenDo, WhenFields, WhenMatch, useWhenFields, whenNote } from "./When";
import { useWhenTry } from "./WhenTry";

export { tzName };

const WHEN_LINE = "You hear from it only when it needs you. Change “When done” under More options.";
const NONE: readonly Recipe[] = [];
const NO_ROWS: readonly RoutineRow[] = [];

export function RoutineSheet({ recipe, routine, presetInputs, start, idea, ready, onKeep, team, recipes = NONE, routines = NO_ROWS, actions, installed, catalogue, onClose, onSaved, onDeleted, onHeld }: {
  recipe: Recipe; routine?: RoutineRow; presetInputs?: Record<string, string>; /** What a link filled in for a new routine: a name, and when. */ start?: RoutineStart; /** An idea of Recipes (../madeIdeas.ts): what it does is shown before it is kept. */ idea?: boolean; /** A ready-made one to begin from (../ready/starts.ts). */ ready?: Start; /** Before the routine is saved: keep its recipe, when it is not there yet. Answers how to take that back. */ onKeep?: () => Promise<() => Promise<unknown>>; /** Whose shared recipes say who already runs this one. */ team?: Team | null; /** Every recipe and routine there is: what it can run after, and what runs after it. */ recipes?: readonly Recipe[]; routines?: readonly RoutineRow[]; actions: ActionInfo[]; installed: Set<string>; catalogue?: CatalogueStatus; onClose: () => void; onSaved: () => void; /** Told before `onSaved` when the routine was deleted, for the toast's Undo. */ onDeleted?: (id: string) => void; onHeld?: (held: boolean) => void;
}) {
  const sug: ScheduleForm = routine?.schedule ?? start?.schedule ?? recipe.suggested ?? { kind: "weekdays", at: "08:30" };
  const [label, paintLabel] = useState(routine?.label ?? start?.label ?? ready?.title ?? recipe.title);
  const currentLabel = useRef(label);
  const composingName = useRef(false);
  const setLabel = (text: string) => { currentLabel.current = text; paintLabel(text); };
  const sched = useScheduleFields(sug, routine, { every: 30, at: "08:30" });
  const { kind, every, unit, at, days, cron, form, tz } = sched;
  // Labs: a file, an event on Schedule and a download can start it too. One made so stays changeable with the lab off.
  const canWait = useLab("labsWhen") || !!routine?.when || !!ready;
  const from = ready ?? routine;
  const wait = useWhenFields(from?.when, routine?.triggerOnEvent || start?.event ? "app" : "file");
  const [catchUp, setCatchUp] = useState<boolean | undefined>(routine?.catchUp);
  const [trigger, setTrigger] = useState(routine?.triggerOnEvent ?? start?.event ?? "");
  const [after, setAfter] = useState<AfterRef | undefined>(routine?.after ?? start?.after);
  /** What it waits for in an app the person made (../recordStart.ts), and the event that is. */
  const [record, setRecord] = useState<RecordStart | undefined>(routine?.record ?? start?.record);
  const made = useMemo(() => madeTables(actions), [actions]);
  const table = made.find((t) => t.list === record?.list);
  /** What the one it runs after hands on; anything an app's event carries. */
  const givesOfNow = (a = after) => (event === FINISHED || a !== after ? handsOn(firstRecipe(a, recipes, routines)) : undefined);
  const [cooldown, setCooldown] = useState(String(routine?.cooldownSec ?? (start?.event ? eventCooldown(start.event) : 30)));
  const [when, setWhen] = useState<WhenKind>(routine?.schedule.kind === "event" || ready || (!routine && start?.event) ? "event" : "schedule");
  // Until one is chosen it follows what starts the routine: one for an event speaks only when it needs the person.
  const [chosen, setNotify] = useState<Routine["notify"] | undefined>(routine?.notify);
  const setting = mini.isReady ? mini.settings.notify : undefined;
  const notify = chosen ?? tellAtFirst(setting, when === "event");
  const [fill, setFill] = useState<Record<string, string>>(() => (from || !start?.event ? fillFor(from && (routine ? waitsOn(routine) : eventOf(from)), recipe.inputs, from?.eventInputs) : start.record ? { ...suggestedFill(recordEvent(start.record, false), recipe.inputs, initialValues(recipe, presetInputs)), ...fillFor(recordEvent(start.record, false), recipe.inputs, start.eventInputs) } : start.after ? suggestedFill(start.event, recipe.inputs, initialValues(recipe, presetInputs), handsOn(firstRecipe(start.after, recipes, routines))) : fillFor(start.event, recipe.inputs, start.eventInputs)));
  const [respectFocus, setRespectFocus] = useState(routine?.respectFocus === true);
  const [bot, setBot] = useState<{ id: string; title: string }>({ id: routine?.botTrigger?.botId ?? "", title: routine?.botTrigger?.botTitle ?? "" });
  const [botEvent, setBotEvent] = useState(routine?.botTrigger?.event ?? ROUTINE_EVENT);
  const [botSend, setBotSend] = useState<string[]>(() => Object.keys(routine?.botTrigger?.payload ?? {}).filter((k) => routine?.botTrigger?.payload?.[k] === `{{${k}}}`));
  const [allow, paintAllow] = useState<string[]>(routine?.allow?.length ? routine.allow : recipe.actions);
  const currentAllow = useRef(allow);
  const [values, paintValues] = useState(() => initialValues(recipe, routine?.inputs ?? presetInputs));
  const currentValues = useRef(values);
  const composingInputs = useRef(new Set<string>());
  const setValues = (next: Record<string, string>) => { currentValues.current = next; paintValues(next); };
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const mutating = useRef(false);
  useFocusBack(busy !== null);
  const { active, close } = useActiveSheet(onClose);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Routine | undefined>(routine);
  const onEvent = when === "event";
  /** The event a kind stands for: the app's that is picked, or the one of a file, a meeting or a download. */
  const eventFor = (on: On, app: string): EventRef => (canWait && on !== "app" ? eventOf({ when: { on } }) ?? "" : app === RECORD && record ? recordEvent(record, false) : app);
  const event: EventRef = onEvent ? eventFor(wait.on, trigger) : trigger;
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
    if (next.list !== record?.list || trigger !== RECORD) setFill(suggestedFill(recordEvent(next, false), recipe.inputs, currentValues.current));
    setTrigger(RECORD);
    setRecord(next);
    setError(null);
  };
  const pickAfter = (next: AfterRef) => {
    if (next.recipeId !== after?.recipeId || next.routineId !== after?.routineId) setFill(suggestedFill(FINISHED, recipe.inputs, currentValues.current, handsOn(firstRecipe(next, recipes, routines))));
    setAfter(next);
    setError(null);
  };
  /** What runs after this one: said where its name changes and where it is deleted. */
  const followers = routine ? followersOf(routines, { routineId: routine.id }) : [];
  /** The event of the choice not shown, so going to and fro loses nothing and nothing stays on unseen. */
  const other = useRef("");
  const pickWhen = (next: WhenKind) => {
    if (next === when) return;
    const back = other.current || (next === "event" ? trigger : "");
    other.current = trigger;
    setWhen(next);
    setTrigger(back);
    setFill(next === "event" ? suggestedFill(eventFor(wait.on, back), recipe.inputs, currentValues.current, eventFor(wait.on, back) === FINISHED ? handsOn(firstRecipe(after, recipes, routines)) : undefined) : {});
    setError(null);
  };
  const pickKind = (on: On) => { setFill(suggestedFill(eventFor(on, trigger), recipe.inputs, currentValues.current)); setError(null); };
  const [ran, setRan] = useState<RoutineRow["history"][number] | null>(null);
  // Changed: differs from what opened or was saved last. Inputs typed in the recipe and brought here count as typed; what a link filled in does not.
  const wordsWith = (inputs: Record<string, string>) => JSON.stringify([label, kind, every, unit, at, days, cron, sched.cal.words, catchUp, trigger, cooldown, notify, respectFocus, bot, botEvent, botSend, allow, inputs, when, fill, trigger === FINISHED ? after : null, trigger === RECORD ? record : null, ...(canWait ? wait.all : [])]);
  const words = wordsWith(values);
  const [asSaved, setAsSaved] = useState(() => wordsWith(initialValues(recipe, routine?.inputs ?? (start ? presetInputs : undefined))));
  useHeld(busy !== null || words !== asSaved, onHeld);
  const [runNote, setRunNote] = useState<string>();
  const trying = useWhenTry();

  const formError = sheetProblem(routine, form, tz, Date.now());
  const preview = useMemo(() => nextRuns(form, tz, runsFrom({ skipUntil: routine?.skipUntil }, Date.now()), 3), [JSON.stringify(form), tz]);
  // "More options" opens by itself when something inside it already differs from its default.
  const [moreOpen, setMoreOpen] = useState(() => {
    const sameSet = (x: string[], y: string[]) => x.length === y.length && x.every((v) => y.includes(v));
    const usual = notify === tellAtFirst(setting, when === "event") || notify === tellAtFirst(setting, false);
    const otherZone = !!routine && (form.timeZone ? form.timeZone !== deviceZone() : sched.kind !== "interval" && tz !== deviceTzOffset());
    return (!!wait.match && !ready) || (catchUp !== undefined && catchUp !== defaultCatchUp(form)) || (!!trigger && when !== "event") || respectFocus || !!bot.id || !usual
      || !sameSet(allow, recipe.actions) || otherZone;
  });
  // A save error about a field inside "More options" opens it, so the person can see what to fix.
  const showError = (message: string) => {
    setError(message);
    if (/\b(event|cooldown|bot)\b/i.test(message) && !(onEvent && /\bevent\b/i.test(message))) setMoreOpen(true);
  };

  // The actions the recipe may use, as concrete installed actions (patterns expand), for "It may, without asking".
  const choices = useMemo(() => {
    const own = recipe.actions.filter((a) => a.startsWith("recipes."));
    const list = actions.filter((a) => allowed(recipe.actions, a.id)).map((a) => ({ id: a.id, title: a.title, side: a.sideEffect }));
    for (const o of own) if (!list.some((l) => l.id === o)) list.push({ id: o, title: "Summarise activity", side: "none" });
    for (const p of [...recipe.actions, ...recipe.steps.map((s) => s.action)]) if (!list.some((l) => l.id === p) && !p.endsWith(".*")) list.push({ id: p, title: p, side: "external" as const });
    return list;
  }, [actions, recipe]);

  /** The list to keep: none for all of them, "-" for nothing. */
  const keptAllow = (): string[] => { const a = currentAllow.current; return recipe.actions.every((x) => a.includes(x)) ? [] : a.length ? a : ["-"]; };

  const save = async (andRun = false) => {
    if (!active.current || mutating.current || composingName.current || composingInputs.current.size > 0) return;
    setError(null);
    const name = currentLabel.current.trim();
    if (!name) { setError("Give the routine a name."); return; }
    if (!onEvent && formError) { setError(formError); return; }
    if (own && typeof wait.when === "string") { setError(wait.when); return; }
    if (onEvent && !own && !trigger.trim()) { setError("Pick what the routine waits for."); return; }
    if (event === FINISHED && ((!after?.recipeId && !after?.routineId) || after.gone)) { setError("Choose which recipe or routine it runs after."); return; }
    const watch = !own && trigger === RECORD ? record : undefined;
    const unready = watch && actions.length ? recordProblem(watch, table) : null;
    if (unready) { setError(unready); return; }
    const may = (a: string) => allowed(recipe.actions, a);
    const itself = watch ? recordItself(watch, recipe, may) : startsItself(event, may);
    if (itself) { setError(itself); return; }
    const taken = fillFor(event, recipe.inputs, fill, givesOfNow());
    const command = event === FINISHED || watch ? intoCommand(recipe, taken, watch?.app) : null;
    if (command) { setError(command); return; }
    let inputs: Record<string, string>;
    // an answer that comes from what happened is not asked for here (a schedule beside the event still needs one)
    const asked = onEvent ? { ...recipe, inputs: recipe.inputs.map((i) => (taken[i.name] ? { ...i, required: false } : i)) } : recipe;
    try { inputs = resolveInputs(asked, currentValues.current); } catch (e) { setError((e as Error).message); return; }
    const now = Date.now();
    let botTrigger: BotRef | undefined;
    if (bot.id) {
      const payload = Object.fromEntries(botSend.filter((n) => recipe.inputs.some((i) => i.name === n)).map((n) => [n, `{{${n}}}`]));
      const ref = cleanBotRef({ botId: bot.id, botTitle: bot.title, event: botEvent, payload }, ROUTINE_EVENT);
      if (typeof ref === "string") { showError(`Bot: ${ref}`); return; }
      botTrigger = ref;
    }
    const r: Routine = keepOnce(routine, {
      id: saved?.id ?? newId("rt", now),
      recipeId: recipe.id,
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
        ...(watch ? { record: watch } : {}),
        cooldownSec: trigger ? Math.max(0, Number(cooldown) || 0) : undefined,
      }),
      tzOffsetMinutes: tz,
      ...(botTrigger ? { botTrigger } : {}),
      ...(Object.keys(taken).length ? { eventInputs: taken } : {}),
      notify,
      allow: keptAllow(),
      enabled: routine?.enabled ?? true,
      createdAt: saved?.createdAt ?? now,
      updatedAt: now,
    }, now);
    const circle = chainProblem(r, routines, mayOf(recipes));
    if (circle) { setError(circle); return; }
    mutating.current = true;
    setBusy("save");
    try {
      const unkeep = onKeep && await onKeep();
      try { await api.saveRoutine(r); } catch (e) { if (unkeep) await unkeep().catch(() => undefined); throw e; }
      setSaved(r);
      setAsSaved(words);
      if (andRun) {
        setRan(null);
        setRunNote(undefined);
        try {
          const outcome = await api.runNow(r.id);
          if (outcome.skipped) setRunNote("Routine saved. It is already running, so no second run was started.");
          else if (outcome.record) setRan(outcome.record);
          else setRunNote(outcome.started ? "Routine saved. Check its history for the run result."
            : "Routine saved. No immediate run was confirmed. Check its history before trying again.");
        } catch (e) {
          if (active.current) setError(`Routine saved. Could not confirm the immediate run: ${explain(e)} Check the run history before trying again.`);
        }
        if (active.current) onSaved();
        return;
      }
      mini.ui.toast(onEvent ? `Routine saved. It runs ${startWords(r).replace(/^[AW]/, (c) => c.toLowerCase())}` : `Routine saved · ${preview[0] ? `next ${midLine(formatWhen(preview[0], tz, Date.now(), form.timeZone))}` : "scheduled"}`);
      onSaved();
      close();
    } catch (e) { showError(explain(e)); } finally { mutating.current = false; setBusy(null); }
  };

  const remove = async () => {
    if (!active.current || !routine || mutating.current) return;
    mutating.current = true;
    setBusy("remove");
    setError(null);
    try {
      await api.removeRoutine(routine.id);
      onDeleted?.(routine.id);
      mini.ui.toast([`Deleted “${routine.label}”.`, goneWords(followers)].filter(Boolean).join(" "), UNDO);
      onSaved();
      close();
    } catch (e) { setError(explain(e)); } finally { mutating.current = false; setBusy(null); }
  };

  const lastRun = lastRan(routine?.history), last = routine?.host?.lastAt ?? lastRun?.at;
  const sub = routine ? (last ? `Last ran ${midLine(formatWhen(last, tz, Date.now(), form.timeZone))}${lastRun ? ` · finished in ${Math.max(1, Math.round(lastRun.durationMs / 1000))} s` : ""}` : "Not run yet") : `Runs “${recipe.title}” by itself while Mini is open`;
  /** Run now needs what only the event brings, so it is not offered. */
  const looks = onEvent && !own && trigger === RECORD, waits = looks || onEvent && recipe.inputs.some((i) => i.required && fillFor(event, recipe.inputs, fill, givesOfNow())[i.name] !== undefined && !values[i.name]?.trim());

  const composing = (name: string, on: boolean) => { if (on) composingInputs.current.add(name); else composingInputs.current.delete(name); };

  // After another recipe there is nothing to look at beforehand: what it hands on is only there once it ran.
  const canTry = canWait && onEvent && trigger !== RECORD && event !== FINISHED && (own ? typeof wait.when !== "string" : !!trigger.trim());
  const tryIt = () => trying.start({
    recipe, routine: { ...(own && typeof wait.when !== "string" ? { when: wait.when } : { triggerOnEvent: trigger.trim() }), inputs: currentValues.current, eventInputs: fillFor(event, recipe.inputs, fill) },
    allow: keptAllow(), id: saved?.id, tz, ...(bot.id ? { after: `After it, ${bot.title ? `“${bot.title}”` : "a bot"} would be started.` } : {}),
  });
  // Tried first: what would have started it takes the form's place, and gives it back as it was. Close goes back too, not away with what was typed.
  if (trying.open) return <Sheet title={trying.title} sub={trying.sub} width={440} onClose={trying.back} label="Routine" footer={<Button icon="left" onClick={trying.back}>Back</Button>}>{trying.body}</Sheet>;
  return (
    <Sheet title={routine ? "Edit routine" : "New routine"} sub={idea ? "Nothing runs until you save it. You can change its steps in Recipes afterwards." : sub} width={440} onClose={() => { if (!trying.left() && !mutating.current) close(); }} label="Routine"
      footer={<>
        {routine && <IconButton icon="trash" label={busy === "remove" ? "Deleting routine…" : "Delete routine"} onClick={remove} disabled={busy !== null} />}
        <span style={{ flex: 1 }} />
        {canTry && <Button icon="eye" class="wt-open" title="See what would have started it, and what it would do. It only reads, and changes nothing" disabled={busy !== null} onClick={tryIt}>Try it</Button>}
        {!waits && !idea && <Button icon="play" title="Saves, then runs once now" onClick={() => save(true)} disabled={busy !== null}>Run now</Button>}
        <Button kind="primary" onClick={() => save(false)} disabled={busy !== null}>{busy === "save" ? "Saving…" : "Save"}</Button>
      </>}>
      {canWait ? <WhenDo w={wait} event={trigger} time={onEvent ? undefined : formError ? "At a time you choose" : scheduleWords(form)} recipe={recipe} /> : <AppTiles recipe={recipe} installed={installed} catalogue={catalogue} size={28} />}
      {ready && <StartNote start={ready} />}
      <Field label="Name" value={label} onInput={setLabel}
        onCompositionStart={() => { composingName.current = true; }}
        onCompositionEnd={text => { setLabel(text); composingName.current = false; }} />
      {label.trim() !== routine?.label && label.trim() && followers.length > 0 && <div class="rc-sub" role="status">{renamedWords(followers)}</div>}
      {idea && <div class="rc-group"><div class="cap">What it does</div><StepsPreview recipe={recipe} /></div>}
      {!ready && <WhenSwitch value={when} onChange={pickWhen} />}
      {canWait && onEvent && <WhenFields w={wait} onKind={pickKind} start={ready} />}
      {!onEvent ? <ScheduleFields s={sched} /> : own ? (!routine && notify === WHEN_NEEDED && <div class="rc-sub">{WHEN_LINE}</div>) : <div class="rc-ev-in"><EventTrigger main events={events} value={trigger} onChange={pickEvent} made={made.length || record ? { count: recordRowCount(made), ...(trigger === RECORD && record ? { now: `${record.app} · ${table ? recordLabel(table, record.kind) : record.one}` } : {}), finds: (q) => findsRecords(made, q), rows: (q, done) => <RecordRows tables={made} q={q} value={trigger === RECORD ? record : undefined} onPick={(r) => { pickRecord(r); done(); }} /> } : undefined} />{trigger === RECORD && record && <RecordFields value={record} table={actions.length ? table : table ?? { ...record, fields: [] }} onChange={pickRecord} />}{trigger === FINISHED && <AfterPick value={after} onChange={pickAfter} recipes={recipes} routines={routines} self={{ recipeId: recipe.id, ...(routine ? { routineId: routine.id } : {}) }} />}{trigger !== RECORD && <BurstLine event={trigger} cooldown={cooldown} />}
        {!routine && !idea && notify === WHEN_NEEDED && <div class="rc-sub">{WHEN_LINE}</div>}</div>}
      {!routine && <RunBeside team={team} recipe={recipe} />}

      {recipe.inputs.length > 0 && <div class="rc-group"><div class="cap">Inputs</div>
        {onEvent ? <EventInputs recipe={recipe} event={event} fill={fill} gives={givesOfNow()} onFill={setFill} values={values} onChange={setValues} onComposition={composing} />
          : <InputsForm recipe={recipe} values={values} onChange={setValues} onComposition={composing} />}
      </div>}

      <OnlyMe recipe={recipe} event={typeof event === "string" ? event : ""} />

      {onEvent ? null : formError ? <div class="rc-err">{formError}</div> : isCalendarKind(form.kind) ? null : (
        <div class="rc-sub">{preview.length ? `Next runs: ${preview.map((p) => formatWhen(p, tz, Date.now(), form.timeZone)).join(", ")}` : routine?.host?.nextAt ? `Next run: ${formatWhen(routine.host.nextAt, tz, Date.now(), form.timeZone)}` : "Mini works out the next run when you save."}</div>
      )}

      <details class="rc-more" open={moreOpen} onToggle={(e) => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>More options</summary>
        <div class="rc-more-body">
          {own ? <WhenMatch w={wait} /> : <ScheduleMoreControls form={form} tz={tz} onEvent={onEvent} catchUp={catchUp} setCatchUp={setCatchUp} respectFocus={respectFocus} setRespectFocus={setRespectFocus} focusNoun="run" trigger={trigger === RECORD ? "" : trigger} setTrigger={pickEvent} cooldown={cooldown} setCooldown={setCooldown} />}
          <div class="rc-group">
            <div class="cap">Trigger a Bot after it runs (optional)</div>
            <BotPicker label="Bot to trigger" value={bot.id} savedTitle={bot.title} optional onChange={(id, title) => setBot({ id, title })} />
            {bot.id && <Field label="Event" value={botEvent} onInput={setBotEvent} placeholder={ROUTINE_EVENT} mono />}
            {bot.id && recipe.inputs.map((i) => <Checkbox key={i.name} checked={botSend.includes(i.name)} label={`Send ${i.label || i.name}`} sub={`{{${i.name}}}`} onChange={(v) => setBotSend((c) => (v ? [...new Set([...c, i.name])] : c.filter((x) => x !== i.name)))} />)}
          </div>
          <Select<Routine["notify"]> label="When done" value={notify} onChange={setNotify} options={tellChoices(notify, setting)} />

          {choices.length > 0 && (
            <div class="rc-group">
              <div class="cap">Recipe steps allowed to run</div>
              <div class="rc-sub">These choices restrict recipe steps, not the agent’s own actions. Deselecting an action narrows matching patterns to known actions. Agent permissions still apply.</div>
              {choices.map((c) => (
                <div key={c.id} title={c.id}>
                  <Checkbox checked={allow.includes(c.id) || allow.some((a) => a.endsWith(".*") && allowed([a], c.id))} label={c.title}
                    sub={c.side === "external" || c.side === "destructive" ? "Subject to recipe mode and approvals" : undefined}
                    onChange={(v) => {
                      currentAllow.current = setAllowedAction(currentAllow.current, c.id, v, [...choices.map((x) => x.id), ...recipe.steps.map((x) => x.action)]);
                      paintAllow(currentAllow.current);
                    }} />
                </div>
              ))}
            </div>
          )}
          {!onEvent && sched.kind !== "cron" && <LinkButton onClick={() => sched.setKind("cron")}>Use a custom schedule</LinkButton>}
          <div class="rc-sub">Routines run in the background, with no window, while Mini is open. Each run is recorded in Activity.</div>
        </div>
      </details>
      {own && wait.on !== "app" && <div class="rc-sub">{whenNote(wait.on, fillFor(event, recipe.inputs, fill))}</div>}
      {error && <div class="rc-err" role="alert">{error}</div>}
      {runNote && <p role="status">{runNote}</p>}
      {ran && <RunResult run={ran} actions={actions} />}
    </Sheet>
  );
}
