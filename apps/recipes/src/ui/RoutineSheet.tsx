// A6 "Edit routine": name, when (days and time, an interval, or something that happens), when done, what it may do, next runs.
import { Button, Checkbox, Field, IconButton, LinkButton, Select, Sheet } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useMemo, useRef, useState } from "preact/hooks";
import { followersOf, goneWords, renamedWords } from "../chain";
import { type BotRef, type Recipe, type Routine, ROUTINE_EVENT, allowed, cleanBotRef, defaultCatchUp, deviceTzOffset, deviceZone, formatWhen, lastRan, midLine, setAllowedAction } from "../core";
import { FINISHED, PAGE_EVENT, RECORD, fillFor } from "../events";
import type { RoutineStart } from "../offer";
import { QUESTION } from "../question";
import type { Start } from "../ready/starts";
import { UNDO } from "../recentlyDeleted";
import { scheduleWords, startWords } from "../routineWords";
import { type Cover, dayWords } from "../teamCover";
import { pausedByFailing } from "../whyStopped";
import { tellAtFirst, tellChoices } from "../tellWhen";
import { type ActionInfo, type RoutineRow, api, explain } from "./api";
import { BotPicker } from "./BotPicker";
import { initialValues } from "./Detail";
import { useHeld } from "./drafts";
import { WhenSwitch } from "./EventWhen";
import { useFocusBack } from "./focus";
import { type Fixing, FixingField } from "./FixIt";
import { AppTiles, type CatalogueStatus, RunResult } from "./parts";
import { RunQuestion } from "./RunQuestion";
import { StartNote } from "./RoutineOffers";
import { MayDo } from "./MayDo";
import { pausedToast, usePaused } from "./PauseAll";
import { RunBeside } from "./Runners";
import { WhenChoice, WhenGiven, WhenNote, useRoutineForm } from "./routineForm";
import { ScheduleMoreControls, tzName, useActiveSheet } from "./scheduleFields";
import type { Team } from "./useTeam";
import { WhenDo, WhenMatch } from "./When";
import { useWhenTry } from "./WhenTry";
import { CoverDoes, CoverWhen, coverRoutine, coveringOf, runsLeft } from "./CoverSheet";
import { showHere } from "./showHere";

export { tzName };

const WHEN_LINE = "You hear from it only when it needs you. Change “When done” under More options.";
const NONE: readonly Recipe[] = [];
const NO_ROWS: readonly RoutineRow[] = [];
const copyName = (label: string): string => `${label.slice(0, 73).trimEnd()} (copy)`;

export function RoutineSheet({ recipe, routine, like, fixing: opened, presetInputs, start, idea, ready, onKeep, cover, team, recipes = NONE, routines = NO_ROWS, actions, installed, catalogue, onClose, onSaved, onDeleted, onHeld }: {
  recipe: Recipe; routine?: RoutineRow; /** "Make a copy": a new one that begins as this one is. */ like?: RoutineRow | undefined; /** Opened to change the answer its last run stopped at (FixIt.tsx). */ fixing?: Fixing | undefined; presetInputs?: Record<string, string>; /** What a link filled in for a new routine: a name, and when. */ start?: RoutineStart; /** An idea of Recipes (../madeIdeas.ts), not kept yet. */ idea?: boolean; /** A ready-made one to begin from (../ready/starts.ts). */ ready?: Start; /** Before the routine is saved: keep its recipe, when it is not there yet. Answers how to take that back. */ onKeep?: (r: Routine) => Promise<() => Promise<unknown>>; /** A teammate's ask for cover that this one answers: its times and its end are theirs. */ cover?: Cover; /** Whose shared recipes say who already runs this one. */ team?: Team | null; /** Every recipe and routine there is: what it can run after, and what runs after it. */ recipes?: readonly Recipe[]; routines?: readonly RoutineRow[]; actions: ActionInfo[]; installed: Set<string>; catalogue?: CatalogueStatus; onClose: () => void; /** `made`: the id of one that is new. */ onSaved: (made?: string) => void; /** Told before `onSaved` when the routine was deleted, for the toast's Undo. */ onDeleted?: (id: string) => void; onHeld?: (held: boolean) => void;
}) {
  const covering = useMemo(() => coveringOf(cover, routine), [cover, routine]);
  /** What the form begins as. A copy has none of the other one's runs, pauses or skipped days. */
  const [begin] = useState((): RoutineRow | undefined => routine ?? (like && { ...like, label: copyName(like.label), enabled: true, history: [], host: undefined, nextSlot: undefined, skipUntil: undefined, failures: undefined, pausedReason: undefined, cover: undefined, held: undefined }));
  const [label, paintLabel] = useState(begin?.label ?? (cover ? `${recipe.title}, for ${cover.by}`.slice(0, 80) : start?.label) ?? ready?.title ?? recipe.title);
  const currentLabel = useRef(label);
  const composingName = useRef(false);
  const setLabel = (text: string) => { currentLabel.current = text; paintLabel(text); };
  const f = useRoutineForm({ recipe, routine: begin, presetInputs, start: cover ? { schedule: cover.schedule } : start, ready, recipes, routines, installed, actions });
  const { sched, form, tz, canWait, wait, own, event, source, onEvent, when, trigger, after, watch, record, cooldown, catchUp, respectFocus, notify, setting, fill, values, givesOfNow, error, setError, formError, preview } = f;
  const [bot, setBot] = useState<{ id: string; title: string }>({ id: begin?.botTrigger?.botId ?? "", title: begin?.botTrigger?.botTitle ?? "" });
  const [botEvent, setBotEvent] = useState(begin?.botTrigger?.event ?? ROUTINE_EVENT);
  const [botSend, setBotSend] = useState<string[]>(() => Object.keys(begin?.botTrigger?.payload ?? {}).filter((k) => begin?.botTrigger?.payload?.[k] === `{{${k}}}`));
  const [allow, paintAllow] = useState<string[]>(begin?.allow?.length ? begin.allow : recipe.actions);
  const currentAllow = useRef(allow);
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const mutating = useRef(false);
  useFocusBack(busy !== null);
  const { active, close } = useActiveSheet(onClose);
  const [saved, setSaved] = useState<Routine | undefined>(routine);
  /** What runs after this one: said where its name changes and where it is deleted. */
  const followers = routine ? followersOf(routines, { routineId: routine.id }) : [];
  const [fixing, setFixing] = useState<Fixing | null>(opened ?? null);
  const stopped = lastRan(routine?.history)?.fail;
  /** It was off only because it kept failing at an answer, and that one is another now: saving turns it back on. */
  const mends = !!routine && pausedByFailing(routine) && stopped?.input !== undefined && (values[stopped.input] ?? "") !== (stopped.value ?? "");
  const [ran, setRan] = useState<RoutineRow["history"][number] | null>(null);
  // Changed: differs from what opened or was saved last. Inputs typed in the recipe and brought here count as typed; what a link filled in does not.
  const { kind, every, unit, at, days, cron } = sched;
  const wordsWith = (inputs: Record<string, string>) => JSON.stringify([label, kind, every, unit, at, days, cron, sched.cal.words, catchUp, trigger, cooldown, f.perDay, notify, respectFocus, bot, botEvent, botSend, allow, inputs, when, fill, trigger === FINISHED ? after : null, trigger === PAGE_EVENT ? watch?.id : null, trigger === RECORD ? record : null, ...(canWait ? wait.all : [])]);
  const words = wordsWith(values);
  const [asSaved, setAsSaved] = useState(() => wordsWith(initialValues(recipe, begin?.inputs ?? (start ? presetInputs : undefined))));
  useHeld(busy !== null || words !== asSaved, onHeld);
  const [runNote, setRunNote] = useState<string>();
  const trying = useWhenTry();

  // "More options" opens by itself when something inside it already differs from its default.
  const [moreOpen, setMoreOpen] = useState(() => {
    const sameSet = (x: string[], y: string[]) => x.length === y.length && x.every((v) => y.includes(v));
    const usual = notify === tellAtFirst(setting, when === "event") || notify === tellAtFirst(setting, false);
    const otherZone = !!routine && (form.timeZone ? form.timeZone !== deviceZone() : sched.kind !== "interval" && tz !== deviceTzOffset());
    return !!cover || (!!wait.match && !ready) || (catchUp !== undefined && catchUp !== defaultCatchUp(form)) || (!!trigger && when !== "event") || respectFocus || !!bot.id || !usual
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
    for (const p of [...recipe.actions, ...recipe.steps.map((s) => s.action)].filter((p) => p !== QUESTION)) if (!list.some((l) => l.id === p) && !p.endsWith(".*")) list.push({ id: p, title: p, side: "external" as const });
    return list;
  }, [actions, recipe]);

  /** The list to keep: none for all of them, "-" for nothing. */
  const keptAllow = (): string[] => { const a = currentAllow.current; return recipe.actions.every((x) => a.includes(x)) ? [] : a.length ? a : ["-"]; };

  const save = async (andRun = false) => {
    if (!active.current || mutating.current || composingName.current || f.composing.current.size > 0) return;
    setError(null);
    let botTrigger: BotRef | undefined;
    if (bot.id) {
      const payload = Object.fromEntries(botSend.filter((n) => recipe.inputs.some((i) => i.name === n)).map((n) => [n, `{{${n}}}`]));
      const ref = cleanBotRef({ botId: bot.id, botTitle: bot.title, event: botEvent, payload }, ROUTINE_EVENT);
      if (typeof ref === "string") { showError(`Bot: ${ref}`); return; }
      botTrigger = ref;
    }
    const made = f.routineFor(recipe, { label: currentLabel.current, allow: keptAllow(), id: saved?.id, createdAt: saved?.createdAt, botTrigger, enabled: mends || (routine?.enabled ?? true) });
    if (typeof made === "string") { setError(made); return; }
    const r = covering ? coverRoutine(made, covering) : made;
    if (mends) delete r.failures;
    mutating.current = true;
    setBusy("save");
    try {
      const unkeep = onKeep && await onKeep(r);
      try { await api.saveRoutine(r); } catch (e) { if (unkeep) await unkeep().catch(() => undefined); throw e; }
      setSaved(r);
      setAsSaved(words);
      if (andRun) {
        setRan(null);
        setRunNote(undefined);
        try {
          const outcome = await showHere(r.id, () => api.runNow(r.id));
          if (outcome.skipped) setRunNote("Routine saved. It is already running, so no second run was started.");
          else if (outcome.record) setRan(outcome.record);
          else setRunNote(outcome.started ? "Routine saved. Check its history for the run result."
            : "Routine saved. No immediate run was confirmed. Check its history before trying again.");
        } catch (e) {
          if (active.current) setError(`Routine saved. Could not confirm the immediate run: ${explain(e)} Check the run history before trying again.`);
        }
        if (active.current) onSaved(routine ? undefined : r.id);
        return;
      }
      mini.ui.toast(cover ? `You cover for ${cover.by} until ${dayWords(cover.day)}` : pausedToast() || (mends ? `Saved “${r.label}” and turned it back on` : onEvent ? `Routine saved. It runs ${startWords(r).replace(/^[AW]/, (c) => c.toLowerCase())}` : `Routine saved · ${preview[0] ? `next ${midLine(formatWhen(preview[0], tz, Date.now(), form.timeZone))}` : "scheduled"}`));
      onSaved(routine ? undefined : r.id);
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
  const left = covering ? runsLeft(covering) : [], paused = usePaused();
  /** Said yes to while all routines are paused, nobody would run it. */
  const lost = !!cover && !!paused && left.some((t) => paused.until === undefined || t < paused.until);
  const sub = cover ? `Until ${dayWords(cover.day)}. Then it goes off by itself` : routine ? (last ? `Last ran ${midLine(formatWhen(last, tz, Date.now(), form.timeZone))}${lastRun ? ` · finished in ${Math.max(1, Math.round(lastRun.durationMs / 1000))} s` : ""}` : "Not run yet") : `Runs “${recipe.title}” by itself while Mini is open`;
  /** Run now needs what only the event brings, so it is not offered. */
  const waits = onEvent && recipe.inputs.some((i) => i.required && fillFor(source, recipe.inputs, fill, givesOfNow())[i.name] !== undefined && !values[i.name]?.trim());

  // After another recipe there is nothing to look at beforehand: what it hands on is only there once it ran.
  // A page change can be tried without the lab: it runs with nobody there, on words from outside.
  // What an app the person made holds is not looked back at: only what comes next counts.
  const canTry = (canWait || event === PAGE_EVENT) && onEvent && event !== FINISHED && event !== RECORD && (own ? typeof wait.when !== "string" : !!trigger.trim());
  const tryIt = () => trying.start({
    recipe, routine: { ...(own && typeof wait.when !== "string" ? { when: wait.when } : { triggerOnEvent: trigger.trim(), ...(trigger === PAGE_EVENT && watch ? { watch } : {}) }), inputs: f.currentValues.current, eventInputs: fillFor(event, recipe.inputs, fill) },
    allow: keptAllow(), id: saved?.id, tz, ...(bot.id ? { after: `After it, ${bot.title ? `“${bot.title}”` : "a bot"} would be started.` } : {}),
  });
  // Tried first: what would have started it takes the form's place, and gives it back as it was. Close goes back too, not away with what was typed.
  if (trying.open) return <Sheet title={trying.title} sub={trying.sub} width={440} onClose={trying.back} label="Routine" footer={<Button icon="left" onClick={trying.back}>Back</Button>}>{trying.body}</Sheet>;
  return (<FixingField.Provider value={fixing}>
      <Sheet title={cover ? `Cover for ${cover.by}` : routine ? "Edit routine" : "New routine"} sub={idea ? "Nothing runs until you save it. You can change its steps in Recipes afterwards." : sub} width={440} onClose={() => { if (!trying.left() && !mutating.current) close(); }} label="Routine"
      footer={<>
        {routine && <IconButton icon="trash" label={busy === "remove" ? "Deleting routine…" : "Delete routine"} onClick={remove} disabled={busy !== null} />}
        <span style={{ flex: 1 }} />
        {canTry && <Button icon="eye" class="wt-open" title="See what would have started it, and what it would do. It only reads, and changes nothing" disabled={busy !== null} onClick={tryIt}>Try it</Button>}
        {cover && <Button onClick={() => { if (!mutating.current) close(); }} disabled={busy !== null}>Cancel</Button>}
        {!waits && !cover && !idea && <Button icon="play" title="Saves, then runs once now" onClick={() => save(true)} disabled={busy !== null}>Run now</Button>}
        <Button kind="primary" onClick={() => save(false)} disabled={busy !== null || (!!cover && (left.length === 0 || lost))}>{busy === "save" ? "Saving…" : cover ? "Say yes and turn it on" : "Save"}</Button>
      </>}>
      {canWait ? <WhenDo w={wait} event={trigger} time={onEvent ? undefined : formError ? "At a time you choose" : scheduleWords(form)} recipe={recipe} /> : <AppTiles recipe={recipe} installed={installed} catalogue={catalogue} size={28} />}
      {ready && <StartNote start={ready} />}
      {idea && <div class="st-note rc-sub"><p>{recipe.description}</p></div>}
      <Field label="Name" value={label} onInput={setLabel}
        onCompositionStart={() => { composingName.current = true; }}
        onCompositionEnd={text => { setLabel(text); composingName.current = false; }} />
      {label.trim() !== routine?.label && label.trim() && followers.length > 0 && <div class="rc-sub" role="status">{renamedWords(followers)}</div>}
      {covering ? <CoverWhen covering={covering} runs={left} /> : <>
        {!ready && <WhenSwitch value={when} onChange={f.pickWhen} />}
        <WhenChoice f={f} told={WHEN_LINE} />
        {!routine && <RunBeside team={team} recipe={recipe} />}
      </>}
      {cover && <div class="rc-sub">Your copy of the recipe runs, on this Mini, with your answers and permissions. The answers of <bdi>{cover.by}</bdi> are not shared: fill in yours, or ask for them.</div>}
      {cover && <div class="rc-sub">Until the cover ends, the team sees that it is on, that its last run did not go as it should, that it is paused, or that it stopped and when. Recipes tells them when it is open here. What you answer and what a run makes stay here.</div>}
      <WhenGiven f={f} title={cover ? "Your answers" : "Inputs"} actions={actions} timed={!!covering} />
      {lost && cover && <div class="rc-err" role="status">Turn your routines back on before you say yes, or nobody runs this for <bdi>{cover.by}</bdi>.</div>}
      {cover && <CoverDoes recipe={recipe} />}
      {mends && <div class="rc-sub" role="status">It was paused because it kept failing. Saving turns it back on.</div>}
      {!cover && <MayDo recipe={recipe} actions={actions} values={values} allow={keptAllow()} waits={onEvent} />}

      <details class="rc-more" open={moreOpen} onToggle={(e) => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>More options</summary>
        <div class="rc-more-body">
          {own ? <WhenMatch w={wait} /> : covering ? null : <ScheduleMoreControls form={form} tz={tz} onEvent={onEvent} catchUp={catchUp} setCatchUp={f.setCatchUp} respectFocus={respectFocus} setRespectFocus={f.setRespectFocus} focusNoun="run" trigger={trigger} setTrigger={f.pickEvent} cooldown={cooldown} setCooldown={f.setCooldown} perDay={f.perDay} setPerDay={f.setPerDay} />}
          <div class="rc-group">
            <div class="cap">Trigger a Bot after it runs (optional)</div>
            <BotPicker label="Bot to trigger" value={bot.id} savedTitle={bot.title} optional onChange={(id, title) => setBot({ id, title })} />
            {bot.id && <Field label="Event" value={botEvent} onInput={setBotEvent} placeholder={ROUTINE_EVENT} mono />}
            {bot.id && recipe.inputs.map((i) => <Checkbox key={i.name} checked={botSend.includes(i.name)} label={`Send ${i.label || i.name}`} sub={`{{${i.name}}}`} onChange={(v) => setBotSend((c) => (v ? [...new Set([...c, i.name])] : c.filter((x) => x !== i.name)))} />)}
          </div>
          <Select<Routine["notify"]> label="When done" value={notify} onChange={f.setNotify} options={tellChoices(notify, setting)} />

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
          {!onEvent && !covering && sched.kind !== "cron" && <LinkButton onClick={() => sched.setKind("cron")}>Use a custom schedule</LinkButton>}
          <div class="rc-sub">Routines run in the background, with no window, while Mini is open. Each run is recorded in Activity.</div>
        </div>
      </details>
      <WhenNote f={f} />
      {error && <div class="rc-err" role="alert">{error}</div>}
      {runNote && <p role="status">{runNote}</p>}
      {ran && (ran.status === "waiting" ? <RunQuestion key={`${ran.id} ${ran.waiting?.step}`} run={ran} onRun={setRan} /> : <RunResult run={ran} actions={actions} fix={{ recipe, inputs: values, installed, edit: (input, was) => setFixing({ input, was, at: Date.now() }) }} />)}
    </Sheet>
  </FixingField.Provider>);
}
