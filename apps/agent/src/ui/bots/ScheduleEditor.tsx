// When a bot's schedule runs, as Bot Studio asks it: the plain kinds (every so often, daily, weekdays, some days), used by the
// form that makes one, and the editor of one it has. A time those cannot make ("first Monday of the month", cron) is a line of
// words, with the next runs under the row as the check of them.
import { NumberField, Segmented, Select, TimeField, useFieldId } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { hostScheduleOf } from "../../core/bot-engine";
import { BOT_LIMITS } from "../../core/bot-limits";
import type { BotTrigger } from "../../core/types";
import { draftFromHint, scheduleFromDraft, type ScheduleDraft } from "../bot";
import { TimeZoneSelect } from "./Workflow";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
type Kind = ScheduleDraft["kind"] | "words";
const KINDS: { value: ScheduleDraft["kind"]; label: string }[] = [{ value: "every", label: "Repeating" }, { value: "daily", label: "Daily" }, { value: "weekdays", label: "Weekdays" }, { value: "days", label: "Custom days" }];

/** The form as it stands, half filled in or not. `words` is used by the kind of that name only. */
export interface WhenForm { kind: Kind; n: string; unit: "minutes" | "hours"; at: string; days: number[]; words: string }
export const NEW_WHEN: WhenForm = { kind: "weekdays", n: "30", unit: "minutes", at: "09:00", days: [1, 3, 5], words: "" };

/** The form for a schedule that has words: one of the plain kinds where they say one, else the words themselves. */
function whenFormOf(hint: string): WhenForm {
  const d = draftFromHint(hint);
  if (!d) return { ...NEW_WHEN, kind: "words", words: hint };
  const base = { ...NEW_WHEN, words: hint, kind: d.kind };
  return d.kind === "every" ? { ...base, n: String(d.n), unit: d.unit } : { ...base, at: d.at, ...(d.kind === "days" ? { days: d.days } : {}) };
}

/** A plain kind's schedule; undefined while the form says none. */
export const madeOf = ({ kind, n, unit, at, days }: WhenForm) =>
  kind === "words" ? undefined : scheduleFromDraft(kind === "every" ? { kind, n: Number(n), unit } : kind === "days" ? { kind, at, days } : { kind, at });

/** What a form that makes no schedule still needs. */
export const whenMissing = (f: WhenForm) => (f.kind === "days" && !f.days.length ? "Pick at least one day." : f.kind === "words" ? "Say when it runs." : "Enter a valid time or interval.");

/** How often and when. `words`: also offer a line of words. */
export function WhenFields({ form, onChange, words }: { form: WhenForm; onChange: (f: WhenForm) => void; words?: boolean }) {
  const { kind, n, unit, at, days } = form;
  const set = (p: Partial<WhenForm>) => onChange({ ...form, ...p });
  const id = useFieldId("bs-when");
  return (
    <>
      <Segmented kind="choice" label="How often" items={words ? [...KINDS, { value: "words" as Kind, label: "In words" }] : (KINDS as { value: Kind; label: string }[])} value={kind} onChange={(v) => set({ kind: v })} />
      {kind === "words" ? (
        <div>
          <label class="lbl" for={id}>When</label>
          <input id={id} class="inp" value={form.words} maxLength={200} placeholder="First Monday of the month at 9:00" aria-describedby={`${id}-hint`} onInput={(e) => set({ words: e.currentTarget.value })} />
          <div id={`${id}-hint`} class="hint">Such as “every 2 weeks on Monday at 9:00” or “quarterly at 8:00”. Check the next runs.</div>
        </div>
      ) : (
        <div class="bs-row">
          {kind === "every" ? (
            <>
              <NumberField ariaLabel="Every" min={1} step={1} steppers={false} value={n.trim() === "" || !Number.isFinite(Number(n)) ? null : Number(n)} onInput={(v) => set({ n: v === null ? "" : String(v) })} />
              <Select ariaLabel="Unit" value={unit} options={[{ value: "minutes", label: "minutes" }, { value: "hours", label: "hours" }]} onChange={(v) => set({ unit: v })} />
            </>
          ) : <TimeField ariaLabel="Time of day" value={at} onInput={(v) => set({ at: v })} />}
          {kind === "days" && (
            <div class="bs-days" role="group" aria-label="Days of the week">
              {DAYS.map((d, i) => <button type="button" class="bs-day" aria-pressed={days.includes(i)} onClick={() => set({ days: days.includes(i) ? days.filter((x) => x !== i) : [...days, i] })}>{d}</button>)}
            </div>
          )}
        </div>
      )}
    </>
  );
}

/** The words a schedule is kept by. One from before they had a place of their own is kept by its name. */
const hintOf = (t: BotTrigger) => t.scheduleHint ?? t.label;

/**
 * Changes one schedule in the list being edited: its name, when it runs, what the bot is told and the time zone. Everything goes
 * to the draft as it is typed; Save writes it. A name that only repeated the time follows the time.
 */
export function ScheduleEditor({ t, busy, onChange }: { t: BotTrigger; busy: boolean; onChange: (change: (t: BotTrigger) => BotTrigger) => void }) {
  const hint = hintOf(t);
  const [form, setForm] = useState(() => whenFormOf(hint));
  const wrote = useRef(hint);
  const follows = useRef(t.label.trim() === hint.trim() || /^\/schedule /.test(t.label));
  // Discarded, saved, or changed elsewhere: the form says what the schedule says now.
  useEffect(() => {
    if (hint === wrote.current) return;
    wrote.current = hint;
    setForm(whenFormOf(hint));
  }, [hint]);
  const id = useFieldId("bs-sched");
  const put = (p: Partial<BotTrigger>) => onChange((x) => ({ ...x, scheduleHint: hintOf(x), ...p }));
  const when = (f: WhenForm) => {
    // the words a plain kind made are where its line of words starts from
    const next = f.kind === "words" && form.kind !== "words" ? { ...f, words: hint } : f;
    setForm(next);
    const said = next.kind === "words" ? next.words : madeOf(next)?.when ?? "";
    if (said === hint) return;
    wrote.current = said;
    put({ scheduleHint: said, ...(follows.current && said.trim() ? { label: said.trim().slice(0, BOT_LIMITS.triggerLabel) } : {}) });
  };
  return (
    <fieldset class="bs-group bs-add" disabled={busy} aria-label={`Edit schedule: ${t.label}`}>
      <div>
        <label class="lbl" for={`${id}-name`}>Name</label>
        <input id={`${id}-name`} class="inp" value={t.label} maxLength={BOT_LIMITS.triggerLabel} placeholder={hint} onInput={(e) => { follows.current = false; put({ label: e.currentTarget.value }); }} />
      </div>
      <WhenFields form={form} onChange={when} words />
      {!hint.trim() ? <div class="bs-error" role="status">{whenMissing(form)}</div>
        : !hostScheduleOf(hint) && <div class="bs-error" role="status">Mini can't keep this time, so it would not run.</div>}
      <div>
        <label class="lbl" for={`${id}-prompt`}>What to tell the bot</label>
        <textarea id={`${id}-prompt`} class="inp" rows={3} value={t.prompt ?? ""} maxLength={BOT_LIMITS.triggerPrompt} placeholder="Do what this bot is for" onInput={(e) => put({ prompt: e.currentTarget.value || undefined })} />
      </div>
      <TimeZoneSelect value={t.timeZone ?? ""} disabled={busy} onChange={(v) => put({ timeZone: v || undefined })} />
      {t.createdBy && <div class="hint">An app or an agent made this schedule. Once you save a change to it, it counts as yours.</div>}
    </fieldset>
  );
}

/** The list to save: a schedule whose time was changed to one Mini cannot keep is refused, and one left without a name gets its time's. */
export function schedulesToSave(list: BotTrigger[], before: readonly BotTrigger[]): BotTrigger[] {
  return list.map((t) => {
    if (t.kind !== "schedule") return t;
    const was = before.find((x) => x.id === t.id), when = hintOf(t).trim();
    if (was && hintOf(was).trim() !== when && !hostScheduleOf(when)) throw new Error(`Mini can't keep the new time of “${was.label}”. Change when it runs, then save.`);
    return t.label.trim() ? t : { ...t, label: when.slice(0, BOT_LIMITS.triggerLabel) };
  });
}
