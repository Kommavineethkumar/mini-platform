// A6 "Edit routine": name, days and time (or an interval), time zone, when done, what it may do, next runs.
import { Button, Checkbox, Field, IconButton, LinkButton, Select, Sheet } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useMemo, useRef, useState } from "preact/hooks";
import { type BotRef, type Recipe, type Routine, type ScheduleForm, ROUTINE_EVENT, allowed, cleanBotRef, defaultCatchUp, deviceTzOffset, deviceZone, formatWhen, newId, nextRuns, resolveInputs, runsFrom, setAllowedAction, validateSchedule } from "../core";
import { isCalendarKind } from "../calendar";
import { onAfterSave, overProblem } from "../once";
import { UNDO } from "../recentlyDeleted";
import { type ActionInfo, type RoutineRow, api, explain } from "./api";
import { BotPicker } from "./BotPicker";
import { InputsForm, initialValues } from "./Detail";
import { useHeld } from "./drafts";
import { AppTiles, type CatalogueStatus, RunResult } from "./parts";
import { ScheduleFields, ScheduleMoreControls, tzName, useActiveSheet, useScheduleFields } from "./scheduleFields";

export { tzName };

export function RoutineSheet({ recipe, routine, presetInputs, actions, installed, catalogue, onClose, onSaved, onDeleted, onHeld }: {
  recipe: Recipe; routine?: RoutineRow; presetInputs?: Record<string, string>; actions: ActionInfo[]; installed: Set<string>; catalogue?: CatalogueStatus; onClose: () => void; onSaved: () => void; /** Told before `onSaved` when the routine was deleted, for the toast's Undo. */ onDeleted?: (id: string) => void; onHeld?: (held: boolean) => void;
}) {
  const sug: ScheduleForm = routine?.schedule ?? recipe.suggested ?? { kind: "weekdays", at: "08:30" };
  const [label, paintLabel] = useState(routine?.label ?? recipe.title);
  const currentLabel = useRef(label);
  const composingName = useRef(false);
  const setLabel = (text: string) => { currentLabel.current = text; paintLabel(text); };
  const sched = useScheduleFields(sug, routine, { every: 30, at: "08:30" });
  const { kind, every, unit, at, days, cron, form, tz } = sched;
  const [catchUp, setCatchUp] = useState<boolean | undefined>(routine?.catchUp);
  const [trigger, setTrigger] = useState(routine?.triggerOnEvent ?? "");
  const [cooldown, setCooldown] = useState(String(routine?.cooldownSec ?? 30));
  const [notify, setNotify] = useState<Routine["notify"]>(routine?.notify ?? ((mini.settings.notify as Routine["notify"]) || "toast"));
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
  const { active, close } = useActiveSheet(onClose);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Routine | undefined>(routine);
  const [ran, setRan] = useState<RoutineRow["history"][number] | null>(null);
  // Changed: differs from what opened or was saved last. Inputs typed in the recipe and brought here count as typed.
  const wordsWith = (inputs: Record<string, string>) => JSON.stringify([label, kind, every, unit, at, days, cron, sched.cal.words, catchUp, trigger, cooldown, notify, respectFocus, bot, botEvent, botSend, allow, inputs]);
  const words = wordsWith(values);
  const [asSaved, setAsSaved] = useState(() => wordsWith(initialValues(recipe, routine?.inputs)));
  useHeld(busy !== null || words !== asSaved, onHeld);
  const [runNote, setRunNote] = useState<string>();

  // A date that is over is only a problem when it is meant to run: a routine that is off keeps its old one.
  const formError = validateSchedule(form) ?? (routine && !routine.enabled && JSON.stringify(form) === JSON.stringify(routine.schedule) ? null : overProblem(form, tz, Date.now()));
  const preview = useMemo(() => nextRuns(form, tz, runsFrom({ skipUntil: routine?.skipUntil }, Date.now()), 3), [JSON.stringify(form), tz]);
  // "More options" opens by itself when something inside it already differs from its default.
  const [moreOpen, setMoreOpen] = useState(() => {
    const sameSet = (x: string[], y: string[]) => x.length === y.length && x.every((v) => y.includes(v));
    const appNotify = ((mini.isReady ? mini.settings.notify : undefined) as Routine["notify"] | undefined) || "toast";
    const otherZone = !!routine && (form.timeZone ? form.timeZone !== deviceZone() : sched.kind !== "interval" && tz !== deviceTzOffset());
    return (catchUp !== undefined && catchUp !== defaultCatchUp(form)) || !!trigger || respectFocus || !!bot.id || notify !== appNotify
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

  const save = async (andRun = false) => {
    if (!active.current || mutating.current || composingName.current || composingInputs.current.size > 0) return;
    setError(null);
    const name = currentLabel.current.trim();
    if (!name) { setError("Give the routine a name."); return; }
    if (formError) { setError(formError); return; }
    let inputs: Record<string, string>;
    try { inputs = resolveInputs(recipe, currentValues.current); } catch (e) { setError((e as Error).message); return; }
    const now = Date.now();
    let botTrigger: BotRef | undefined;
    if (bot.id) {
      const payload = Object.fromEntries(botSend.filter((n) => recipe.inputs.some((i) => i.name === n)).map((n) => [n, `{{${n}}}`]));
      const ref = cleanBotRef({ botId: bot.id, botTitle: bot.title, event: botEvent, payload }, ROUTINE_EVENT);
      if (typeof ref === "string") { showError(`Bot: ${ref}`); return; }
      botTrigger = ref;
    }
    const allowedActions = currentAllow.current;
    const r: Routine = {
      id: saved?.id ?? newId("rt", now),
      recipeId: recipe.id,
      label: name.slice(0, 80),
      inputs,
      schedule: form,
      catchUp: catchUp ?? defaultCatchUp(form),
      tzOffsetMinutes: tz,
      ...(botTrigger ? { botTrigger } : {}),
      ...(respectFocus ? { respectFocus: true } : {}),
      ...(routine?.nextSlot !== undefined ? { nextSlot: routine.nextSlot } : {}),
      ...(routine?.skipUntil !== undefined && form.kind !== "once" ? { skipUntil: routine.skipUntil } : {}),
      ...(routine?.failures ? { failures: routine.failures } : {}),
      triggerOnEvent: trigger || undefined,
      cooldownSec: trigger ? Math.max(0, Number(cooldown) || 0) : undefined,
      notify,
      allow: recipe.actions.every((a) => allowedActions.includes(a)) ? [] : allowedActions.length ? allowedActions : ["-"], // "-": nothing
      enabled: onAfterSave(routine, form, tz, now),
      ...(routine?.ranOnce !== undefined && !onAfterSave(routine, form, tz, now) ? { ranOnce: routine.ranOnce } : {}),
      createdAt: saved?.createdAt ?? now,
      updatedAt: now,
    };
    mutating.current = true;
    setBusy("save");
    try {
      await api.saveRoutine(r);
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
      mini.ui.toast(`Routine saved · ${preview[0] ? "next " + formatWhen(preview[0], tz, Date.now(), form.timeZone) : "scheduled"}`);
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

  const last = routine?.host?.lastAt ?? routine?.history[0]?.at;
  const sub = routine ? (last ? `Last ran ${formatWhen(last, tz, Date.now(), form.timeZone)}${routine.history[0] ? ` · finished in ${Math.max(1, Math.round(routine.history[0].durationMs / 1000))} s` : ""}` : "Not run yet") : `Runs “${recipe.title}” on a schedule while Mini is open`;

  return (
    <Sheet title={routine ? "Edit routine" : "New routine"} sub={sub} width={440} onClose={() => { if (!mutating.current) close(); }} label="Routine"
      footer={<>
        {routine && <IconButton icon="trash" label={busy === "remove" ? "Deleting routine…" : "Delete routine"} onClick={remove} disabled={busy !== null} />}
        <span style={{ flex: 1 }} />
        <Button icon="play" title="Saves, then runs once now" onClick={() => save(true)} disabled={busy !== null}>Run now</Button>
        <Button kind="primary" onClick={() => save(false)} disabled={busy !== null}>{busy === "save" ? "Saving…" : "Save"}</Button>
      </>}>
      <AppTiles recipe={recipe} installed={installed} catalogue={catalogue} size={28} />
      <Field label="Name" value={label} onInput={setLabel}
        onCompositionStart={() => { composingName.current = true; }}
        onCompositionEnd={text => { setLabel(text); composingName.current = false; }} />
      <ScheduleFields s={sched} />

      {recipe.inputs.length > 0 && <div class="rc-group"><div class="cap">Inputs</div><InputsForm recipe={recipe} values={values} onChange={setValues} onComposition={(name, composing) => {
        if (composing) composingInputs.current.add(name);
        else composingInputs.current.delete(name);
      }} /></div>}

      {formError ? <div class="rc-err">{formError}</div> : isCalendarKind(form.kind) ? null : (
        <div class="rc-sub">{preview.length ? `Next runs: ${preview.map((p) => formatWhen(p, tz, Date.now(), form.timeZone)).join(", ")}` : routine?.host?.nextAt ? `Next run: ${formatWhen(routine.host.nextAt, tz, Date.now(), form.timeZone)}` : "Mini works out the next run when you save."}</div>
      )}

      <details class="rc-more" open={moreOpen} onToggle={(e) => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>More options</summary>
        <div class="rc-more-body">
          <ScheduleMoreControls form={form} tz={tz} catchUp={catchUp} setCatchUp={setCatchUp} respectFocus={respectFocus} setRespectFocus={setRespectFocus} focusNoun="run" trigger={trigger} setTrigger={setTrigger} cooldown={cooldown} setCooldown={setCooldown} />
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
          {sched.kind !== "cron" && <LinkButton onClick={() => sched.setKind("cron")}>Use a custom schedule</LinkButton>}
          <div class="rc-sub">Routines run in the background, with no window, while Mini is open. Each run is recorded in Activity.</div>
        </div>
      </details>
      {error && <div class="rc-err" role="alert">{error}</div>}
      {runNote && <p role="status">{runNote}</p>}
      {ran && <RunResult run={ran} actions={actions} />}
    </Sheet>
  );
}
