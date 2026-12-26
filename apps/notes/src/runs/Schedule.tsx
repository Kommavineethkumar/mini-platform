// "Run this note every morning": a recipe note's schedule in its run block. Recipes keeps the schedule and a copy of the
// note's text as it was when the person pressed Schedule (or Update schedule); that copy is what runs, unattended, so an
// edit to the note (the person's, or someone else's in a team space) never runs until they schedule it again. The form says
// what will run, when and how before anything is scheduled; nothing here schedules without the person's press.
import { sayDate, SHORT_MONTHS } from "@mini/sdk/days";
import { Button, Checkbox, Field, Icon, Select } from "@mini/kit";
import { useState } from "preact/hooks";
import { clockWords, scheduleWords, type NoteScheduleForm, type NoteScheduleKind, type NoteScheduleView, type RecipeNoteDraft } from "@mini/sdk/runs";

const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** The week from Monday, as the day boxes show it. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const HOURS = [1, 2, 3, 4, 6, 8, 12, 24];

const MODE_WORDS: Record<RecipeNoteDraft["mode"], { name: string; what: string }> = {
  read: { name: "Look only", what: "only steps that read run; anything that changes something is skipped." },
  ask: { name: "Make changes in Mini", what: "changes inside Mini go ahead; steps that send data out or delete are skipped, since nobody is there to say OK." },
  full: { name: "Run every step", what: "every step it lists runs, within your rules. A rule that asks first still waits for your OK." },
};

/** When the next run is, in words: "today at 8:00", "tomorrow at 8:00", "Tuesday at 8:00", "21 Dec at 8:00", "Dec 21 at 8:00". */
export function nextWords(at: number, now = Date.now()): string {
  const d = new Date(at);
  const clock = clockWords(`${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(d) - day(new Date(now))) / 86_400_000);
  if (days === 0) return `today at ${clock}`;
  if (days === 1) return `tomorrow at ${clock}`;
  if (days > 1 && days < 7) return `${DAY_LONG[d.getDay()]} at ${clock}`;
  return `${sayDate(d.getDate(), SHORT_MONTHS[d.getMonth()] ?? "")} at ${clock}`;
}

/** "Runs every weekday at 8:00 · next tomorrow at 8:00", or why it does not run. */
export function scheduleLine(s: NoteScheduleView, now = Date.now()): string {
  const runs = `Runs ${scheduleWords(s.form)}`;
  // a reason that already says it ("Paused after 5 failed runs…", "Waiting for you to turn it on…") is not prefixed again
  if (!s.enabled) return s.pausedReason ? (/^(paused|waiting)\b/i.test(s.pausedReason) ? s.pausedReason : `Paused: ${s.pausedReason}`) : `Paused in Recipes (${scheduleWords(s.form)})`;
  return s.nextAt ? `${runs} · next ${nextWords(s.nextAt, now)}` : runs;
}

/** The schedule as it is, with Change and Stop schedule. */
export function ScheduleLine({ schedule, changed, busy, onChange, onStop, onOpen }: { schedule: NoteScheduleView; changed: boolean; busy: boolean; onChange: () => void; onStop: () => void; onOpen: () => void }) {
  return (
    <section class={`run-sched${schedule.enabled ? "" : " paused"}`} aria-label="Schedule">
      <div class="run-sched-row">
        <Icon name="clock" size={13} />
        <div class="run-sched-main">
        <span class="run-sched-what">{scheduleLine(schedule)}</span>
        <span class="run-sched-acts">
          {/* Off (not turned on yet, or paused): it is turned on where it runs, in Recipes */}
          {!schedule.enabled && <Button size="sm" kind="primary" onClick={onOpen}>Open Recipes</Button>}
          <Button size="sm" kind="ghost" onClick={onChange} disabled={busy}>{changed ? "Update schedule…" : "Change"}</Button>
          <Button size="sm" kind="ghost" onClick={onStop} disabled={busy}>Stop schedule</Button>
        </span>
        {changed && <p class="run-sched-changed">The note changed since you scheduled it. The schedule still runs the copy you scheduled; update it to run the note as it is now.</p>}
        </div>
      </div>
    </section>
  );
}

export interface ScheduleFormProps {
  recipe: RecipeNoteDraft;
  /** The input values the run block shows now: the schedule runs with them. */
  inputs: Record<string, string>;
  /** The schedule being changed, if any. */
  current?: NoteScheduleView | null;
  /** A note in a team space. */
  shared?: boolean;
  busy: boolean;
  onSave: (form: NoteScheduleForm) => void;
  onCancel: () => void;
}

/** "Run this note on its own": how often and when, and in plain words what will run, how, and from which copy. */
export function ScheduleForm({ recipe, inputs, current, shared, busy, onSave, onCancel }: ScheduleFormProps) {
  const start = current?.form;
  const [kind, setKind] = useState<NoteScheduleKind>(start?.kind ?? "weekdays");
  const [at, setAt] = useState(start?.at ?? "08:00");
  const [days, setDays] = useState<number[]>(start?.days ?? [1]);
  const [every, setEvery] = useState(start?.every ?? 1);
  const [read, setRead] = useState(false);
  const form: NoteScheduleForm = kind === "hours" ? { kind, every } : kind === "days" ? { kind, at, days: [...days].sort((a, b) => a - b) } : { kind, at };
  const timeOk = kind === "hours" || /^([01]\d|2[0-3]):[0-5]\d$/.test(at);
  const ok = timeOk && (kind !== "days" || days.length > 0) && (!shared || read);
  const asking = recipe.steps.flatMap((s, i) => (s.ask ? [i + 1] : []));
  const mode = MODE_WORDS[recipe.mode];
  const steps = recipe.steps.length;
  const given = recipe.inputs.filter((i) => inputs[i.name]);
  const parts = [steps === 0 ? "" : steps === 1 ? "the step" : `the ${steps} steps`, recipe.prompt ? "the part for the Agent" : ""].filter(Boolean).join(" and ");
  const title = current ? "Change when this note runs" : "Run this note on its own";
  return (
    <fieldset class="run-sched-form">
      <legend class="sr-only">{title}</legend>
      <div class="run-card-title" aria-hidden="true">{title}</div>
      <div class="run-sched-when">
        <Select label="How often" value={kind} disabled={busy} onChange={setKind} options={[
          { value: "daily", label: "Every day" }, { value: "weekdays", label: "Every weekday" }, { value: "days", label: "On some days" }, { value: "hours", label: "Every few hours" },
        ]} />
        {kind === "hours"
          ? <Select label="Every" value={String(every)} disabled={busy} onChange={(v) => setEvery(Number(v))} options={HOURS.map((h) => ({ value: String(h), label: h === 1 ? "hour" : `${h} hours` }))} />
          : <Field label="At" type="time" value={at} disabled={busy} onInput={setAt} error={timeOk ? undefined : "Pick a time like 08:00."} />}
      </div>
      {kind === "days" && (
        <fieldset class="run-sched-days">
          <legend class="sr-only">Days</legend>
          {WEEK.map((d) => <Checkbox key={d} label={DAY_SHORT[d]} checked={days.includes(d)} disabled={busy} onChange={(on) => setDays(on ? [...days, d] : days.filter((x) => x !== d))} />)}
        </fieldset>
      )}
      <ul class="run-sched-facts" aria-label="What will run">
        <li>{`Runs ${scheduleWords(form)}, while Mini is open. A run missed while Mini was closed runs once when it opens.`}</li>
      </ul>
      {/* The rest of what will run, folded; open by itself when a step will be skipped, which a person must not miss. */}
      <details class="set-disc run-sched-more" open={asking.length > 0}>
        <summary>More about this schedule</summary>
        <ul class="run-sched-facts">
          <li>{`What runs: a copy of ${parts} as the note is now. Editing the note changes nothing until you update the schedule.`}</li>
          <li>{`${mode.name}: ${mode.what}`}</li>
          {asking.length > 0 && <li>{asking.length === 1 ? `Step ${asking[0]} asks you first, so it is skipped when the note runs on its own.` : `Steps ${asking.join(", ")} ask you first, so they are skipped when the note runs on its own.`}</li>}
          {recipe.prompt && <li>The Agent part runs in the background; its answer shows under Recent runs.</li>}
          {given.length > 0 && <li>{`With ${given.map((i) => `${i.label}: ${inputs[i.name]}`).join(", ")}.`}</li>}
        </ul>
      </details>
      {shared && (
        <div class="run-note warn">
          <Icon name="users" size={12} />
          <div>
            <div>This note is in a team space. Someone else may have written these steps, and a schedule runs them as you, with nobody watching. Only the copy you schedule now runs: later edits by anyone run only when you update the schedule.</div>
            <Checkbox label="I have read the steps above" checked={read} disabled={busy} onChange={setRead} />
          </div>
        </div>
      )}
      <div class="run-ask-actions">
        <Button size="sm" kind="primary" icon="clock" disabled={!ok || busy} onClick={() => onSave(form)}>{busy ? "Saving…" : current ? "Save schedule" : "Schedule"}</Button>
        <Button size="sm" kind="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </fieldset>
  );
}
