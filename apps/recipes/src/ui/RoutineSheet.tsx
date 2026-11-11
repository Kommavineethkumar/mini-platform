// A6 "Edit routine": name, days and time (or an interval), time zone, when done, what it may do, next runs.
import { Button, Checkbox, Field, IconButton, Segmented, Select, Sheet } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useMemo, useState } from "preact/hooks";
import { type Recipe, type Routine, type ScheduleForm, allowed, deviceTzOffset, defaultCatchUp, formatWhen, newId, nextRuns, resolveInputs, revokeAction, validateSchedule } from "../core";
import { type ActionInfo, type RoutineRow, api, explain } from "./api";
import { InputsForm, initialValues } from "./Detail";
import { AppTiles, RunResult } from "./parts";

type Kind = "interval" | "daily" | "weekdays" | "days" | "cron";
const DAY_BTNS: [number, string, string][] = [[1, "M", "Monday"], [2, "T", "Tuesday"], [3, "W", "Wednesday"], [4, "T", "Thursday"], [5, "F", "Friday"], [6, "S", "Saturday"], [0, "S", "Sunday"]];

function tzName(off: number): string {
  const sign = off < 0 ? "-" : "+";
  const hh = Math.floor(Math.abs(off) / 60), mm = Math.abs(off) % 60;
  let zone = "";
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ""; } catch { /* no Intl */ }
  return `${zone ? zone + " " : ""}(UTC${sign}${hh}${mm ? ":" + String(mm).padStart(2, "0") : ""})`;
}

export function RoutineSheet({ recipe, routine, presetInputs, actions, installed, onClose, onSaved }: {
  recipe: Recipe; routine?: RoutineRow; presetInputs?: Record<string, string>; actions: ActionInfo[]; installed: Set<string>; onClose: () => void; onSaved: () => void;
}) {
  const sug: ScheduleForm = routine?.schedule ?? recipe.suggested ?? { kind: "weekdays", at: "08:30" };
  const [label, setLabel] = useState(routine?.label ?? recipe.title);
  const [kind, setKind] = useState<Kind>(sug.kind === "minutes" || sug.kind === "hours" ? "interval" : sug.kind);
  const [every, setEvery] = useState(String(sug.every ?? 30));
  const [unit, setUnit] = useState<"minutes" | "hours">(sug.kind === "hours" ? "hours" : "minutes");
  const [at, setAt] = useState(sug.at ?? "08:30");
  const [days, setDays] = useState<number[]>(sug.days ?? [1, 2, 3, 4, 5]);
  const [cron, setCron] = useState(sug.cron ?? "0 9 * * 1-5");
  const [catchUp, setCatchUp] = useState<boolean | undefined>(routine?.catchUp);
  const [trigger, setTrigger] = useState(routine?.triggerOnEvent ?? "");
  const [cooldown, setCooldown] = useState(String(routine?.cooldownSec ?? 30));
  const [notify, setNotify] = useState<Routine["notify"]>(routine?.notify ?? ((mini.settings.notify as Routine["notify"]) || "toast"));
  const [allow, setAllow] = useState<string[]>(routine?.allow?.length ? routine.allow : recipe.actions);
  const [values, setValues] = useState(() => initialValues(recipe, routine?.inputs ?? presetInputs));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ran, setRan] = useState<RoutineRow["history"][number] | null>(null);

  const form: ScheduleForm = kind === "interval" ? { kind: unit, every: Number(every) } : kind === "cron" ? { kind: "cron", cron } : { kind, at, ...(kind === "days" ? { days } : {}) };
  const formError = validateSchedule(form);
  const tz = routine?.tzOffsetMinutes ?? deviceTzOffset();
  const preview = useMemo(() => nextRuns(form, tz, Date.now(), 3), [JSON.stringify(form), tz]);

  // The actions the recipe may use, as concrete installed actions (patterns expand), for "It may, without asking".
  const choices = useMemo(() => {
    const own = recipe.actions.filter((a) => a.startsWith("recipes."));
    const list = actions.filter((a) => allowed(recipe.actions, a.id)).map((a) => ({ id: a.id, title: a.title, side: a.sideEffect }));
    for (const o of own) if (!list.some((l) => l.id === o)) list.push({ id: o, title: "Summarise activity", side: "none" });
    for (const p of [...recipe.actions, ...recipe.steps.map((s) => s.action)]) if (!list.some((l) => l.id === p) && !p.endsWith(".*")) list.push({ id: p, title: p, side: "external" as const });
    return list;
  }, [actions, recipe]);

  const save = async (andRun = false) => {
    setError(null);
    if (!label.trim()) { setError("Give the routine a name."); return; }
    if (formError) { setError(formError); return; }
    let inputs: Record<string, string>;
    try { inputs = resolveInputs(recipe, values); } catch (e) { setError((e as Error).message); return; }
    const now = Date.now();
    const r: Routine = {
      id: routine?.id ?? newId("rt", now),
      recipeId: recipe.id,
      label: label.trim().slice(0, 80),
      inputs,
      schedule: form,
      catchUp: catchUp ?? defaultCatchUp(form),
      tzOffsetMinutes: tz,
      triggerOnEvent: trigger || undefined,
      cooldownSec: trigger ? Math.max(0, Number(cooldown) || 0) : undefined,
      notify,
      allow: recipe.actions.every((a) => allow.includes(a)) ? [] : allow.length ? allow : ["-"], // "-": nothing
      enabled: routine?.enabled ?? true,
      createdAt: routine?.createdAt ?? now,
      updatedAt: now,
    };
    setBusy(true);
    try {
      await api.saveRoutine(r);
      if (andRun) { setRan(await api.fire(r.id)); onSaved(); return; }
      mini.ui.toast(`Routine saved · ${preview[0] ? "next " + formatWhen(preview[0], tz, Date.now()) : "scheduled"}`);
      onSaved();
      onClose();
    } catch (e) { setError(explain(e)); } finally { setBusy(false); }
  };

  const last = routine?.host?.lastAt ?? routine?.history[0]?.at;
  const sub = routine ? (last ? `Last ran ${formatWhen(last, tz, Date.now())}${routine.history[0] ? ` · finished in ${Math.max(1, Math.round(routine.history[0].durationMs / 1000))} s` : ""}` : "Not run yet") : `Runs “${recipe.title}” on a schedule while Mini is open`;

  return (
    <Sheet title={routine ? "Edit routine" : "New routine"} sub={sub} width={440} onClose={onClose} label="Routine"
      footer={<>
        {routine && <IconButton icon="trash" label="Delete routine" onClick={async () => { try { await api.removeRoutine(routine.id); mini.ui.toast("Routine deleted"); onSaved(); onClose(); } catch (e) { setError(explain(e)); } }} />}
        <span style={{ flex: 1 }} />
        <Button icon="play" onClick={() => save(true)} disabled={busy}>Run now</Button>
        <Button kind="primary" onClick={() => save(false)} disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
      </>}>
      <AppTiles recipe={recipe} installed={installed} size={28} />
      <Field label="Name" value={label} onInput={setLabel} />
      <div>
        <div class="lbl">Runs</div>
        <Segmented<Kind> label="How often" value={kind} onChange={setKind} items={[{ value: "days", label: "On days" }, { value: "weekdays", label: "Weekdays" }, { value: "daily", label: "Daily" }, { value: "interval", label: "Every…" }, { value: "cron", label: "Cron" }]} />
      </div>
      {kind === "days" && (
        <div class="rc-days" role="group" aria-label="Days">
          {DAY_BTNS.map(([d, s, name]) => (
            <button key={d} type="button" class="rc-day" aria-pressed={days.includes(d)} aria-label={name} onClick={() => setDays((c) => (c.includes(d) ? c.filter((x) => x !== d) : [...c, d]))}>{s}</button>
          ))}
        </div>
      )}
      {kind === "interval" ? (
        <div class="rc-two">
          <Field label="Every" value={every} onInput={setEvery} type="number" />
          <Select<"minutes" | "hours"> label="Unit" value={unit} onChange={setUnit} options={[{ value: "minutes", label: "Minutes" }, { value: "hours", label: "Hours" }]} />
        </div>
      ) : kind === "cron" ? (
        <Field label="Cron (minute hour day month weekday)" value={cron} onInput={setCron} mono />
      ) : (
        <div class="rc-two">
          <Field label="At" value={at} onInput={setAt} type="time" />
          <Field label="Time zone" value={tzName(tz)} disabled />
        </div>
      )}
      {(kind === "interval" || kind === "cron") && <div class="rc-sub">Time zone: {tzName(tz)}</div>}
      <Checkbox checked={catchUp ?? defaultCatchUp(form)} onChange={setCatchUp} label="Run missed check-in when Mini wakes" sub="Catches up once if Mini or your Mac was asleep at the scheduled time" />
      <label>Event trigger (optional)
        <input class="inp" list="routine-events" value={trigger} onInput={(e) => setTrigger((e.target as HTMLInputElement).value)} placeholder="Choose or enter an event" />
        <datalist id="routine-events"><option value="teamboard.task.assigned" /><option value="teamboard.task.moved" /><option value="notes.updated" /><option value="portal.bot.published" /></datalist>
      </label>
      {trigger && <Field label="Cooldown (seconds)" value={cooldown} onInput={setCooldown} type="number" />}
      <Select label="Where it runs" value="background" onChange={() => {}} options={[{ value: "background", label: "In the background, no window" }]} />
      <Select<Routine["notify"]> label="When done" value={notify} onChange={setNotify} options={[{ value: "island", label: "Notify me and add to the island" }, { value: "toast", label: "Notify me" }, { value: "none", label: "Keep it in the history only" }]} />

      {recipe.inputs.length > 0 && <div class="rc-group"><div class="cap">Inputs</div><InputsForm recipe={recipe} values={values} onChange={setValues} /></div>}

      {choices.length > 0 && (
        <div class="rc-group">
          <div class="cap">Allowed recipe steps</div>
          <div class="rc-sub">These choices restrict recipe steps, not actions the agent may take from a prompt. Changing a wildcard limits it to the selected actions shown here.</div>
          {choices.map((c) => (
            <Checkbox key={c.id} checked={allowed(allow, c.id)} label={c.title}
              sub={c.side === "external" || c.side === "destructive" ? `${c.id} · asks each time` : c.id}
              onChange={(v) => setAllow((cur) => (v ? [...new Set([...cur, c.id])] : revokeAction(cur, c.id, choices.map((choice) => choice.id))))} />
          ))}
        </div>
      )}

      {formError ? <div class="rc-err">{formError}</div> : (
        <div class="rc-sub">{preview.length ? `Next runs: ${preview.map((p) => formatWhen(p, tz, Date.now())).join(", ")}` : routine?.host?.nextAt ? `Next run: ${formatWhen(routine.host.nextAt, tz, Date.now())}` : "Mini works out the next run when you save."}</div>
      )}
      <div class="rc-sub">Routines run while Mini is open. Each run is recorded in Activity.</div>
      {error && <div class="rc-err" role="alert">{error}</div>}
      {ran && <RunResult run={ran} />}
    </Sheet>
  );
}
