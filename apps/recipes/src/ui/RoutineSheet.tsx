// A6 "Edit routine": name, days and time (or an interval), time zone, when done, what it may do, next runs.
import { Button, Checkbox, Field, IconButton, LinkButton, NumberField, Select, Sheet } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useMemo, useRef, useState } from "preact/hooks";
import { type BotRef, type Recipe, type Routine, type ScheduleForm, ROUTINE_EVENT, allowed, cleanBotRef, defaultCatchUp, describeSchedule, deviceTzOffset, deviceZone, formatWhen, lastRan, newId, nextRuns, eventLabel, resolveInputs, runsFrom, setAllowedAction, validateSchedule } from "../core";
import { UNDO } from "../recentlyDeleted";
import type { Start } from "../ready/starts";
import { whenWords } from "../when";
import { keepInputs, usesEvent } from "../whenFire";
import { type ActionInfo, type RoutineRow, api, explain } from "./api";
import { BotPicker } from "./BotPicker";
import { InputsForm, initialValues } from "./Detail";
import { useHeld } from "./drafts";
import { AppTiles, type CatalogueStatus, RunResult } from "./parts";
import { ScheduleFields, ScheduleMoreControls, tzName, useActiveSheet, useScheduleFields } from "./scheduleFields";
import { StartNote } from "./Starts";
import { useLab } from "./useLab";
import { EventInputs, StartsChoice, WhenDo, WhenFields, WhenMatch, refill, useWhenFields, whenNote } from "./When";
import { useWhenTry } from "./WhenTry";

export { tzName };

export function RoutineSheet({ recipe, routine, start, onKeep, presetInputs, actions, installed, catalogue, onClose, onSaved, onDeleted, onHeld }: {
  recipe: Recipe; routine?: RoutineRow; /** A ready-made one to begin from (../ready/starts.ts). */ start?: Start; /** Before the routine is saved: keep its recipe, when it is not there yet. Answers how to take that back. */ onKeep?: () => Promise<() => Promise<unknown>>; presetInputs?: Record<string, string>; actions: ActionInfo[]; installed: Set<string>; catalogue?: CatalogueStatus; onClose: () => void; onSaved: () => void; /** Told before `onSaved` when the routine was deleted, for the toast's Undo. */ onDeleted?: (id: string) => void; onHeld?: (held: boolean) => void;
}) {
  const sug: ScheduleForm = (routine?.when ? undefined : routine?.schedule) ?? recipe.suggested ?? { kind: "weekdays", at: "08:30" };
  const [label, paintLabel] = useState(routine?.label ?? start?.title ?? recipe.title);
  const currentLabel = useRef(label);
  const composingName = useRef(false);
  const setLabel = (text: string) => { currentLabel.current = text; paintLabel(text); };
  const sched = useScheduleFields(sug, routine, { every: 30, at: "08:30" });
  const { kind, every, unit, at, days, cron, form, tz } = sched;
  // Labs, "Start a recipe when something happens": a time, or something that happens. One made so stays changeable with the lab off.
  const canWait = useLab("labsWhen") || !!routine?.when || !!start;
  const wait = useWhenFields(routine?.when ?? start?.when);
  const byEvent = canWait && wait.byEvent;
  const [catchUp, setCatchUp] = useState<boolean | undefined>(routine?.when ? undefined : routine?.catchUp);
  const [trigger, setTrigger] = useState(routine?.triggerOnEvent ?? "");
  const [cooldown, setCooldown] = useState(String(routine?.cooldownSec ?? 30));
  const [notify, setNotify] = useState<Routine["notify"]>(routine?.notify ?? ((mini.settings.notify as Routine["notify"]) || "toast"));
  const [respectFocus, setRespectFocus] = useState(routine?.respectFocus === true);
  const [bot, setBot] = useState<{ id: string; title: string }>({ id: routine?.botTrigger?.botId ?? "", title: routine?.botTrigger?.botTitle ?? "" });
  const [botEvent, setBotEvent] = useState(routine?.botTrigger?.event ?? ROUTINE_EVENT);
  const [botSend, setBotSend] = useState<string[]>(() => Object.keys(routine?.botTrigger?.payload ?? {}).filter((k) => routine?.botTrigger?.payload?.[k] === `{{${k}}}`));
  const [allow, paintAllow] = useState<string[]>(routine?.allow?.length ? routine.allow : recipe.actions);
  const currentAllow = useRef(allow);
  const [values, paintValues] = useState(() => initialValues(recipe, routine?.inputs ?? start?.inputs ?? presetInputs));
  const currentValues = useRef(values);
  const composingInputs = useRef(new Set<string>());
  const setValues = (next: Record<string, string>) => { currentValues.current = next; paintValues(next); };
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const mutating = useRef(false);
  const { active, close } = useActiveSheet(onClose);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Routine | undefined>(routine);
  const [ran, setRan] = useState<RoutineRow["history"][number] | null>(null);
  // Changed: differs from what opened or was saved last. Inputs typed in the recipe and brought here count as typed.
  const wordsWith = (inputs: Record<string, string>) => JSON.stringify([label, kind, every, unit, at, days, cron, catchUp, trigger, cooldown, notify, respectFocus, bot, botEvent, botSend, allow, inputs, ...(canWait ? wait.all : [])]);
  const words = wordsWith(values);
  const [asSaved, setAsSaved] = useState(() => wordsWith(initialValues(recipe, routine?.inputs ?? start?.inputs)));
  useHeld(busy !== null || words !== asSaved, onHeld);
  const [runNote, setRunNote] = useState<string>();
  const trying = useWhenTry();

  const formError = validateSchedule(form);
  const preview = useMemo(() => byEvent ? [] : nextRuns(form, tz, runsFrom({ skipUntil: routine?.skipUntil }, Date.now()), 3), [JSON.stringify(form), tz, byEvent]);
  const starts = (on: Parameters<typeof refill>[2]) => { setError(null); setValues(refill(recipe, currentValues.current, on)); };
  /** Run now would have nothing to work on: an input takes its value from what happened. */
  const needsEvent = byEvent && usesEvent(values);
  // "More options" opens by itself when something inside it already differs from its default.
  const [moreOpen, setMoreOpen] = useState(() => {
    const sameSet = (x: string[], y: string[]) => x.length === y.length && x.every((v) => y.includes(v));
    const appNotify = ((mini.isReady ? mini.settings.notify : undefined) as Routine["notify"] | undefined) || "toast";
    const otherZone = !!routine && (form.timeZone ? form.timeZone !== deviceZone() : sched.kind !== "interval" && tz !== deviceTzOffset());
    return (!!wait.match && !start) || (catchUp !== undefined && catchUp !== defaultCatchUp(form)) || !!trigger || respectFocus || !!bot.id || notify !== appNotify
      || !sameSet(allow, recipe.actions) || otherZone;
  });
  // A save error about a field inside "More options" opens it, so the person can see what to fix.
  const showError = (message: string) => {
    setError(message);
    if (/\b(event|cooldown|bot)\b/i.test(message)) setMoreOpen(true);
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
    if (byEvent ? typeof wait.when === "string" : formError) { setError(byEvent ? wait.when as string : formError); return; }
    const when = byEvent && typeof wait.when !== "string" ? wait.when : undefined;
    let inputs: Record<string, string>;
    try { inputs = when ? keepInputs(recipe, currentValues.current) : resolveInputs(recipe, currentValues.current); } catch (e) { setError((e as Error).message); return; }
    const now = Date.now();
    let botTrigger: BotRef | undefined;
    if (bot.id) {
      const payload = Object.fromEntries(botSend.filter((n) => recipe.inputs.some((i) => i.name === n)).map((n) => [n, `{{${n}}}`]));
      const ref = cleanBotRef({ botId: bot.id, botTitle: bot.title, event: botEvent, payload }, ROUTINE_EVENT);
      if (typeof ref === "string") { showError(`Bot: ${ref}`); return; }
      botTrigger = ref;
    }
    const r: Routine = {
      id: saved?.id ?? newId("rt", now),
      recipeId: recipe.id,
      label: name.slice(0, 80),
      inputs,
      // What belongs to a time (catching up, Focus, a skip) has no meaning for one that waits, so it is not kept with it.
      ...(when ? { schedule: { kind: "event" as const }, when } : {
        schedule: form,
        catchUp: catchUp ?? defaultCatchUp(form),
        ...(respectFocus ? { respectFocus: true } : {}),
        ...(routine?.nextSlot !== undefined ? { nextSlot: routine.nextSlot } : {}),
        ...(routine?.skipUntil !== undefined ? { skipUntil: routine.skipUntil } : {}),
        ...(routine?.failures ? { failures: routine.failures } : {}),
        triggerOnEvent: trigger || undefined,
      }),
      tzOffsetMinutes: tz,
      ...(botTrigger ? { botTrigger } : {}),
      cooldownSec: (when ? when.on === "app" : trigger) ? Math.max(0, Number(cooldown) || 0) : undefined,
      notify,
      allow: keptAllow(),
      enabled: routine?.enabled ?? true,
      createdAt: saved?.createdAt ?? now,
      updatedAt: now,
    };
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
      mini.ui.toast(`Routine saved · ${when ? whenWords(when, eventLabel) : preview[0] ? "next " + formatWhen(preview[0], tz, Date.now(), form.timeZone) : "scheduled"}`);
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
      mini.ui.toast(`Deleted “${routine.label}”`, UNDO);
      onSaved();
      close();
    } catch (e) { setError(explain(e)); } finally { mutating.current = false; setBusy(null); }
  };

  const lastRun = lastRan(routine?.history), last = routine?.host?.lastAt ?? lastRun?.at;
  const sub = routine ? (last ? `Last ran ${formatWhen(last, tz, Date.now(), form.timeZone)}${lastRun ? ` · finished in ${Math.max(1, Math.round(lastRun.durationMs / 1000))} s` : ""}` : "Not run yet") : `Runs “${recipe.title}” ${byEvent ? "when something happens," : "on a schedule"} while Mini is open`;

  const composing = (name: string, now: boolean) => { if (now) composingInputs.current.add(name); else composingInputs.current.delete(name); };
  // Tried first: what would have started it takes the form's place, and gives it back as it was. Close goes back too, not away with what was typed.
  if (trying.open) return <Sheet title={trying.title} sub={trying.sub} width={440} onClose={trying.back} label="Routine" footer={<Button icon="left" onClick={trying.back}>Back</Button>}>{trying.body}</Sheet>;
  const tryIt = byEvent && typeof wait.when !== "string" ? wait.when : undefined;
  return (
    <Sheet title={routine ? "Edit routine" : "New routine"} sub={sub} width={440} onClose={() => { if (!trying.left() && !mutating.current) close(); }} label="Routine"
      footer={<>
        {routine && <IconButton icon="trash" label={busy === "remove" ? "Deleting routine…" : "Delete routine"} onClick={remove} disabled={busy !== null} />}
        <span style={{ flex: 1 }} />
        {tryIt && <Button icon="eye" class="wt-open" title="See what would have started it, and what it would do. It only reads, and changes nothing" disabled={busy !== null}
          onClick={() => trying.start({ recipe, when: tryIt, inputs: currentValues.current, allow: keptAllow(), id: saved?.id, tz, ...(bot.id ? { after: `After it, ${bot.title ? `“${bot.title}”` : "a bot"} would be started.` } : {}) })}>Try it</Button>}
        {!needsEvent && <Button icon="play" title="Saves, then runs once now" onClick={() => save(true)} disabled={busy !== null}>Run now</Button>}
        <Button kind="primary" onClick={() => save(false)} disabled={busy !== null}>{busy === "save" ? "Saving…" : "Save"}</Button>
      </>}>
      {canWait ? <WhenDo w={wait} time={formError ? "at a time you choose" : describeSchedule(form)} recipe={recipe} /> : <AppTiles recipe={recipe} installed={installed} catalogue={catalogue} size={28} />}
      {start && <StartNote start={start} />}
      <Field label="Name" value={label} onInput={setLabel}
        onCompositionStart={() => { composingName.current = true; }}
        onCompositionEnd={text => { setLabel(text); composingName.current = false; }} />
      {canWait && !start && <StartsChoice w={wait} onStart={starts} />}
      {byEvent ? <WhenFields w={wait} onStart={starts} start={start} /> : <ScheduleFields s={sched} />}

      {recipe.inputs.length > 0 && <div class="rc-group"><div class="cap">Inputs</div>{byEvent
        ? <EventInputs on={wait.on} recipe={recipe} values={values} onChange={setValues} onComposition={composing} />
        : <InputsForm recipe={recipe} values={values} onChange={setValues} onComposition={composing} />}</div>}

      {byEvent ? null : formError ? <div class="rc-err">{formError}</div> : (
        <div class="rc-sub">{preview.length ? `Next runs: ${preview.map((p) => formatWhen(p, tz, Date.now(), form.timeZone)).join(", ")}` : routine?.host?.nextAt ? `Next run: ${formatWhen(routine.host.nextAt, tz, Date.now(), form.timeZone)}` : "Mini works out the next run when you save."}</div>
      )}

      <details class="rc-more" open={moreOpen} onToggle={(e) => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>More options</summary>
        <div class="rc-more-body">
          {byEvent ? <>
            <WhenMatch w={wait} />
            {wait.on === "app" && <NumberField label="Wait between runs (seconds)" value={cooldown === "" ? null : Number(cooldown)} onInput={(v) => setCooldown(v == null ? "" : String(v))} steppers />}
          </> : <ScheduleMoreControls form={form} tz={tz} catchUp={catchUp} setCatchUp={setCatchUp} respectFocus={respectFocus} setRespectFocus={setRespectFocus} focusNoun="run" trigger={trigger} setTrigger={setTrigger} cooldown={cooldown} setCooldown={setCooldown} />}
          <div class="rc-group">
            <div class="cap">Trigger a Bot after it runs (optional)</div>
            <BotPicker label="Bot to trigger" value={bot.id} savedTitle={bot.title} optional onChange={(id, title) => setBot({ id, title })} />
            {bot.id && <Field label="Event" value={botEvent} onInput={setBotEvent} placeholder={ROUTINE_EVENT} mono />}
            {bot.id && recipe.inputs.map((i) => <Checkbox key={i.name} checked={botSend.includes(i.name)} label={`Send ${i.label || i.name}`} sub={`{{${i.name}}}`} onChange={(v) => setBotSend((c) => (v ? [...new Set([...c, i.name])] : c.filter((x) => x !== i.name)))} />)}
          </div>
          <Select<Routine["notify"]> label="When done" value={notify} onChange={setNotify} options={[{ value: "island", label: "Notify me and add to the island" }, { value: "toast", label: "Notify me" }, { value: "none", label: "Keep it in the history only" }]} />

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
          {!byEvent && sched.kind !== "cron" && <LinkButton onClick={() => sched.setKind("cron")}>Use a custom schedule</LinkButton>}
          <div class="rc-sub">Routines run in the background, with no window, while Mini is open. Each run is recorded in Activity.</div>
        </div>
      </details>
      {byEvent && <div class="rc-sub">{whenNote(wait.on, values)}</div>}
      {error && <div class="rc-err" role="alert">{error}</div>}
      {runNote && <p role="status">{runNote}</p>}
      {ran && <RunResult run={ran} actions={actions} />}
    </Sheet>
  );
}
