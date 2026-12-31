// The inside of the snooze picker: a date and a time, and whether it repeats. The same panel opens from the sidebar's snooze menu
// (ui/shell SnoozePicker.tsx) and from the Browser's own (apps/browser ui/SnoozeAsk.tsx), each in its own popover. The fields are the
// kit's, so the browser's keyboard, calendar and clock come with them. What the person chose is said back before they press Snooze.
//
// A page on the web can also stay away until it changes. That is a second face of the same panel, with one field of its own: the latest
// day, which is on to begin with, so that a page that never changes is not forgotten.
import { useState } from "preact/hooks";
import type { SnoozeRepeat } from "@mini/types/snoozeRepeat";
import { Button, Checkbox, Segmented, Select, useFieldId } from "./components";
import { DateField, TimeField } from "./controls";
import { changeDraftOf, checkChange, checkDraft, dateValue, draftOf, pickSaid, pickWords, repeatOptions, type ChangeDraft, type RepeatKind, type SnoozeDraft } from "./snoozePick";
import { textScaleNow } from "./textScale";
import "./snoozeForm.css";

/** How wide the picker's popover is. It grows with Mini's text size, so the date and the time beside each other stay whole. */
export const snoozeFormWidth = (): number => Math.round(288 * Math.max(1, textScaleNow()));

/** The week as it is listed everywhere in Mini: Monday first, so a weekend stays together. */
const WEEK = [[1, "Monday"], [2, "Tuesday"], [3, "Wednesday"], [4, "Thursday"], [5, "Friday"], [6, "Saturday"], [0, "Sunday"]] as const;

/**
 * The fields of a time to come back at: a date, a time, how it repeats, and under them only what they don't show: which day that is, and
 * how far off. `always`: it repeats, so "Never" is not
 * offered. The caller holds the draft and has the buttons.
 */
export function WhenFields({ draft, onChange, now, tried, canRepeat, always, still }: {
  draft: SnoozeDraft; onChange: (d: Partial<SnoozeDraft>) => void; now: number;
  /** What is wrong is said only once the person has tried to go on. */ tried?: boolean; canRepeat?: boolean; always?: boolean;
  /** The caller says the next time itself, so it is not said here a second time. */ still?: boolean;
}) {
  const why = useFieldId("snz");
  const check = checkDraft(draft, now);
  const err = tried && !check.ok ? check : undefined;
  const toggle = (day: number) => onChange({ days: draft.days.includes(day) ? draft.days.filter((d) => d !== day) : [...draft.days, day] });
  const repeats = draft.kind !== "once";
  const kinds = repeatOptions(draft.date, draft.monthDay).filter((o) => !always || o.value !== "once");
  return (
    <>
      <div class="snz-fields">
        {/* A date the person picks sets the day of the month again. */}
        <DateField label={repeats ? "Starts" : "Date"} value={draft.date} min={dateValue(now)} onInput={(date) => onChange({ date, monthDay: undefined })} required invalid={!!err && err.why !== "days"} describedBy={why} />
        <TimeField label="Time" value={draft.time} step={60} onInput={(time) => onChange({ time })} required invalid={!!err && err.why !== "days"} describedBy={why} />
      </div>
      {/* The kit's own list: the system's takes the window's focus on Linux, and the picker would close under it. */}
      {(canRepeat || always) && <Select<RepeatKind> popup label="Repeat" value={draft.kind} options={kinds} onChange={(kind) => onChange({ kind, ...(kind === "month" ? {} : { monthDay: undefined }) })} />}
      {draft.kind === "days" && (
        <div class="snz-days" role="group" aria-label="Days" aria-describedby={err?.why === "days" ? why : undefined}>
          {WEEK.map(([day, name]) => (
            <Button key={day} size="sm" pressed={draft.days.includes(day)} label={name} onClick={() => toggle(day)}>{name.slice(0, 3)}</Button>
          ))}
        </div>
      )}
      {err
        ? <div class="snz-line err" id={why} role="alert">{err.line}</div>
        : check.ok && !still && <div class="snz-line" aria-live="polite">{check.repeat && "First: "}{pickSaid(check.until, now)}</div>}
    </>
  );
}

export interface SnoozeFormProps {
  /** The snooze the row has now, which the picker starts from. */ from?: { until?: number | null; repeat?: SnoozeRepeat | null; change?: { latest: boolean } };
  /** Whether what is snoozed can come back again and again. */ canRepeat?: boolean;
  /** The caller's clock, so "in 5 min" and what has passed stay true while the picker is open. */ now?: number;
  /** `repeat` is the rule, or null for once; undefined when `canRepeat` is off. */
  onSnooze: (until: number, repeat?: SnoozeRepeat | null) => void; onClose: () => void; /** Back to the short list of times. */ onBack?: () => void;
  /** Offers "When it changes": the page stays away until then, and until `latest` at most (null: no latest time). */
  onChange?: (latest: number | null) => void;
}

export function SnoozeForm(p: SnoozeFormProps) {
  const [mode, setMode] = useState<"time" | "change">(p.onChange && p.from?.change ? "change" : "time");
  if (!p.onChange) return <TimeForm {...p} />;
  return (
    <div class="snz-two">
      <Segmented kind="choice" label="Come back" value={mode} onChange={setMode} items={[{ value: "time", label: "At a time" }, { value: "change", label: "When it changes" }]} />
      {mode === "time" ? <TimeForm {...p} from={p.from?.change ? undefined : p.from} /> : <ChangeForm {...p} onChange={p.onChange} />}
    </div>
  );
}

function ChangeForm({ from, now, onChange, onClose, onBack }: SnoozeFormProps & { onChange: (latest: number | null) => void }) {
  const [draft, setDraft] = useState<ChangeDraft>(() => changeDraftOf(Date.now(), from));
  const [tried, setTried] = useState(false);
  const why = useFieldId("snz");
  const t = Math.max(now ?? 0, Date.now());
  const check = checkChange(draft, t), err = tried && !check.ok ? check : undefined;
  const change = (d: Partial<ChangeDraft>) => { setDraft((was) => ({ ...was, ...d })); setTried(false); };
  const submit = () => { const c = checkChange(draft, Date.now()); if (c.ok) onChange(c.until); else setTried(true); };
  return (
    <form class="snz" noValidate onSubmit={(ev) => { ev.preventDefault(); submit(); }}>
      <Checkbox size="sm" checked={draft.dated} onChange={(dated) => change({ dated })} label="Come back by a date, even if nothing changes" />
      {draft.dated && (
        <div class="snz-fields">
          <DateField label="Date" value={draft.date} min={dateValue(t)} onInput={(date) => change({ date })} required invalid={!!err} describedBy={why} />
          <TimeField label="Time" value={draft.time} step={60} onInput={(time) => change({ time })} required invalid={!!err} describedBy={why} />
        </div>
      )}
      {err
        ? <div class="snz-line err" id={why} role="alert">{err.line}</div>
        : check.ok && <div class="snz-line" aria-live="polite">{check.until === null ? "Back when the page changes." : <>Back when the page changes, or {pickWords(check.until)} at the latest.</>}</div>}
      <div class="snz-note">Mini looks about once an hour, as a visitor who isn’t signed in.</div>
      <Acts onClose={onClose} onBack={onBack} />
    </form>
  );
}

const Acts = ({ onClose, onBack }: Pick<SnoozeFormProps, "onClose" | "onBack">) => (
  <div class="snz-acts">
    {onBack && <Button size="sm" kind="ghost" onClick={onBack}>Back</Button>}
    <span class="grow" />
    <Button size="sm" onClick={onClose}>Cancel</Button>
    <Button size="sm" kind="primary" type="submit">Snooze</Button>
  </div>
);

function TimeForm({ from, canRepeat, now, onSnooze, onClose, onBack }: SnoozeFormProps) {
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
  return (
    <form class="snz" noValidate onSubmit={(ev) => { ev.preventDefault(); submit(); }}>
      <WhenFields draft={draft} onChange={change} now={t} tried={tried} canRepeat={canRepeat} />
      {repeats && <div class="snz-note">Close the page when you’re done. It comes back next time.</div>}
      <Acts onClose={onClose} onBack={onBack} />
    </form>
  );
}
