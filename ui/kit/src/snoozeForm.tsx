// The inside of the snooze picker: a date and a time, and whether it repeats. The same panel opens from the sidebar's snooze menu
// (ui/shell SnoozePicker.tsx) and from the Browser's own (apps/browser ui/SnoozeAsk.tsx), each in its own popover. The fields are the
// kit's, so the browser's keyboard, calendar and clock come with them. What the person chose is said back before they press Snooze.
import { useState } from "preact/hooks";
import type { SnoozeRepeat } from "@mini/types/snoozeRepeat";
import { Button, Select } from "./components";
import { DateField, TimeField } from "./controls";
import { checkDraft, dateValue, draftOf, pickAhead, pickWords, repeatOptions, repeatWords, zoneName, type RepeatKind, type SnoozeDraft } from "./snoozePick";
import "./snoozeForm.css";

export const SNOOZE_FORM_WIDTH = 288;

/** The week as it is listed everywhere in Mini: Monday first, so a weekend stays together. */
const WEEK = [[1, "Monday"], [2, "Tuesday"], [3, "Wednesday"], [4, "Thursday"], [5, "Friday"], [6, "Saturday"], [0, "Sunday"]] as const;

/**
 * The fields of a time to come back at: a date, a time, how it repeats, and the choice said back. `always`: it repeats, so "Never" is not
 * offered. The caller holds the draft and has the buttons.
 */
export function WhenFields({ draft, onChange, now, tried, canRepeat, always }: {
  draft: SnoozeDraft; onChange: (d: Partial<SnoozeDraft>) => void; now: number;
  /** What is wrong is said only once the person has tried to go on. */ tried?: boolean; canRepeat?: boolean; always?: boolean;
}) {
  const check = checkDraft(draft, now);
  const err = tried && !check.ok ? check : undefined;
  const toggle = (day: number) => onChange({ days: draft.days.includes(day) ? draft.days.filter((d) => d !== day) : [...draft.days, day] });
  const repeats = draft.kind !== "once";
  const kinds = repeatOptions(draft.date, draft.monthDay).filter((o) => !always || o.value !== "once");
  return (
    <>
      <div class="snz-fields">
        {/* A date the person picks sets the day of the month again. */}
        <DateField label={repeats ? "Starts" : "Date"} value={draft.date} min={dateValue(now)} onInput={(date) => onChange({ date, monthDay: undefined })} required invalid={!!err && err.why !== "days"} />
        <TimeField label="Time" value={draft.time} step={60} onInput={(time) => onChange({ time })} required invalid={!!err && err.why !== "days"} />
      </div>
      {/* The kit's own list: the system's takes the window's focus on Linux, and the picker would close under it. */}
      {(canRepeat || always) && <Select<RepeatKind> popup label="Repeat" value={draft.kind} options={kinds} onChange={(kind) => onChange({ kind, ...(kind === "month" ? {} : { monthDay: undefined }) })} />}
      {draft.kind === "days" && (
        <div class="snz-days" role="group" aria-label="Days">
          {WEEK.map(([day, name]) => (
            <Button key={day} size="sm" pressed={draft.days.includes(day)} label={name} onClick={() => toggle(day)}>{name.slice(0, 3)}</Button>
          ))}
        </div>
      )}
      {err
        ? <div class="snz-line err" role="alert">{err.line}</div>
        : check.ok && <div class="snz-line" aria-live="polite">
            {check.repeat && <><strong>{repeatWords(check.repeat)}</strong><br />First: </>}{pickWords(check.until)}, {pickAhead(check.until, now)}
          </div>}
    </>
  );
}

export function SnoozeForm({ from, canRepeat, now, onSnooze, onClose, onBack }: {
  /** The snooze the row has now, which the picker starts from. */ from?: { until?: number | null; repeat?: SnoozeRepeat | null };
  /** Whether what is snoozed can come back again and again. */ canRepeat?: boolean;
  /** The caller's clock, so "in 5 min" and what has passed stay true while the picker is open. */ now?: number;
  /** `repeat` is the rule, or null for once; undefined when `canRepeat` is off. */
  onSnooze: (until: number, repeat?: SnoozeRepeat | null) => void; onClose: () => void; /** Back to the short list of times. */ onBack?: () => void;
}) {
  const [draft, setDraft] = useState<SnoozeDraft>(() => draftOf(Date.now(), canRepeat ? from : { until: from?.until }));
  // What is wrong waits for a Snooze press, so typing a time digit by digit never flashes it.
  const [tried, setTried] = useState(false);
  const t = Math.max(now ?? 0, Date.now());
  const change = (d: Partial<SnoozeDraft>) => { setDraft((was) => ({ ...was, ...d })); setTried(false); };
  const submit = () => {
    const c = checkDraft(draft, Date.now());
    if (!c.ok) { setTried(true); return; }
    onSnooze(c.until, canRepeat ? c.repeat : undefined);
  };
  const repeats = draft.kind !== "once";
  const zone = zoneName();
  return (
    <form class="snz" noValidate onSubmit={(ev) => { ev.preventDefault(); submit(); }}>
      <div class="cap">{repeats ? "Come back" : "Snooze until"}</div>
      <WhenFields draft={draft} onChange={change} now={t} tried={tried} canRepeat={canRepeat} />
      {repeats
        ? <div class="snz-note">Close the page when you’re done. It comes back next time.</div>
        : zone && <div class="snz-note">Your time zone: {zone}</div>}
      <div class="snz-acts">
        {onBack && <Button size="sm" kind="ghost" onClick={onBack}>Back</Button>}
        <span class="grow" />
        <Button size="sm" onClick={onClose}>Cancel</Button>
        <Button size="sm" kind="primary" type="submit">Snooze</Button>
      </div>
    </form>
  );
}
