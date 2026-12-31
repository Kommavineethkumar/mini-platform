// "More choices" in the schedule of a routine or a chat routine: every month (or every few), every few weeks, or once (../calendar.ts), their
// fields, and the next dates in words so that a person can check what they chose.
import { DateField, LinkButton, Segmented, Select, TimeField } from "@mini/kit";
import { useMemo, useRef, useState } from "preact/hooks";
import { type CalendarKind, type Day, type MonthOn, type Nth, calendarNote, dayName, dayWords, daysFrom, isCalendarKind, MONTH_NAMES, MONTH_STEPS, monthStep, monthsIn, ordinal, readDay, readMonthOn, writeMonthOn } from "../calendar";
import { type ScheduleForm, deviceTzOffset, deviceZone, effectiveZone, localParts, nextRuns, runsFrom, zonedParts } from "../core";
import { onceOver } from "../once";
import { saidAt } from "../saidClock";
import { dayField } from "../skip";
import type { ScheduleKind, useScheduleFields } from "./scheduleFields";
import { usePaused } from "./PauseAll";

const MORE: { value: CalendarKind; label: string }[] = [
  { value: "monthly", label: "Monthly or yearly" },
  { value: "weeks", label: "Every few weeks" },
  { value: "once", label: "Once" },
];

/** Closed until it is asked for, or one of its choices is the routine's own. */
export function MoreChoices({ kind, onChange }: { kind: ScheduleKind; onChange: (k: ScheduleKind) => void }) {
  const [open, setOpen] = useState(isCalendarKind(kind));
  const strip = useRef<HTMLDivElement>(null);
  if (!open && !isCalendarKind(kind)) {
    return <div class="rc-cal-more"><LinkButton expanded={false} onClick={() => {
      setOpen(true);
      requestAnimationFrame(() => strip.current?.querySelector<HTMLElement>("button")?.focus()); // the button pressed is gone
    }}>More choices</LinkButton></div>;
  }
  return <div class="rc-cal-more" ref={strip}><Segmented<ScheduleKind> label="More choices" value={kind} onChange={onChange} items={MORE} /></div>;
}

type OnKind = "date" | "last" | "weekday" | "last-workday" | "first-workday";
const onKind = (on: MonthOn): OnKind => (on.by === "workday" ? (on.nth === 1 ? "first-workday" : "last-workday") : on.by);

export function useCalendarFields(sug: ScheduleForm) {
  const [on, setOn] = useState<MonthOn>(() => readMonthOn(sug.on) ?? { by: "date", day: 1 });
  const [weeks, setWeeks] = useState(() => (sug.kind === "weeks" && Number(sug.every) >= 1 ? String(sug.every) : "2"));
  const [months, setMonths] = useState(() => (sug.kind === "monthly" && MONTH_STEPS.includes(monthStep(sug)) ? monthStep(sug) : 1));
  // Which months those are, by one of them: the routine's own, else the one its next day falls in.
  const [chosen, setFirst] = useState<number | undefined>(() => (sug.kind === "monthly" ? readDay(sug.date)?.m : undefined));
  const first = chosen ?? daysFrom({ kind: "monthly", on: writeMonthOn(on) }, day(1), 1)[0]?.m ?? 1;
  // A new date starts at tomorrow: today's time may be over already.
  const [date, setDate] = useState(() => (sug.date && readDay(sug.date) ? sug.date : dayField({ zone: deviceZone(), tz: deviceTzOffset() }, Date.now(), 1)));
  const form = (kind: CalendarKind): Partial<ScheduleForm> =>
    kind === "monthly" ? { on: writeMonthOn(on), ...(months > 1 ? { every: months, date: countsFrom(sug, months, first) } : {}) } : kind === "weeks" ? { every: Number(weeks), date } : { date };
  /** What was chosen, for telling whether anything changed. */
  const words = `${writeMonthOn(on)} ${months} ${months > 1 ? monthsIn(months, first)[0] : ""} ${weeks} ${date}`;
  return { on, setOn, months, setMonths, first, setFirst, weeks, setWeeks, date, setDate, form, words };
}

/** The day `days` from today, where this device is. */
const day = (days: number) => readDay(dayField({ zone: deviceZone(), tz: deviceTzOffset() }, Date.now(), days)) as Day;
/** The day kept as the start of the count: the routine's own while it still names these months, else the first of the latest such month. */
function countsFrom(was: ScheduleForm, step: number, month: number): string {
  const kept = was.kind === "monthly" ? readDay(was.date) : null, now = day(0);
  if (kept && (kept.m - month) % step === 0) return was.date ?? "";
  const back = (((now.m - month) % step) + step) % step;
  return new Date(Date.UTC(now.y, now.m - 1 - back, 1)).toISOString().slice(0, 10);
}
/** "Jan, Apr, Jul, Oct", "January and July", "May". */
const monthsWords = (step: number, m: number): string => { const all = monthsIn(step, m).map((x) => MONTH_NAMES[x - 1] ?? ""); return step < 6 ? all.map((x) => x.slice(0, 3)).join(", ") : all.join(" and "); };
const WEEKS = ["2", "3", "4", "6", "8"];

export function CalendarFields({ s, kind }: { s: ReturnType<typeof useScheduleFields>; kind: CalendarKind }) {
  const { cal } = s;
  const note = calendarNote(s.form);
  const time = <TimeField label="At" value={s.at} onInput={s.setAt} />;
  return (
    <>
      {kind === "monthly" ? <>
        <div class="rc-two">
          <Select label="Every" value={String(cal.months)} onChange={(v) => cal.setMonths(Number(v))}
            options={MONTH_STEPS.map((n) => ({ value: String(n), label: n === 1 ? "Month" : n === 12 ? "Year" : `${n} months` }))} />
          {cal.months > 1 && <Select label="In" value={String(monthsIn(cal.months, cal.first)[0])} onChange={(v) => cal.setFirst(Number(v))}
            options={Array.from({ length: cal.months }, (_, i) => ({ value: String(i + 1), label: monthsWords(cal.months, i + 1) }))} />}
        </div>
        <Select<OnKind> label="On" value={onKind(cal.on)} onChange={(v) => cal.setOn(ON_START[v])} options={[
          { value: "date", label: "A date" },
          { value: "last", label: "The last day" },
          { value: "weekday", label: "A weekday, such as the first Monday" },
          { value: "first-workday", label: "The first working day" },
          { value: "last-workday", label: "The last working day" },
        ]} />
        {cal.on.by === "weekday" && <WeekdayOfMonth on={cal.on} onChange={cal.setOn} />}
        {cal.on.by === "date" ? (
          <div class="rc-two">
            <Select label="Day of the month" value={String(cal.on.day)} onChange={(v) => cal.setOn({ by: "date", day: Number(v) })}
              options={Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: `The ${ordinal(i + 1)}` }))} />
            {time}
          </div>
        ) : time}
      </> : kind === "weeks" ? <>
        <Select label="Every" value={cal.weeks} onChange={cal.setWeeks}
          options={[...new Set([...WEEKS, cal.weeks])].sort((a, b) => Number(a) - Number(b)).map((n) => ({ value: n, label: n === "1" ? "Week" : `${n} weeks` }))} />
        <div class="rc-two"><DateField label="Starting on" value={cal.date} onInput={cal.setDate} />{time}</div>
      </> : <div class="rc-two"><DateField label="On" value={cal.date} onInput={cal.setDate} />{time}</div>}
      {note && <div class="rc-sub">{note}</div>}
      <NextDates form={s.form} tz={s.tz} routine={s.routine} />
    </>
  );
}

const ON_START: Record<OnKind, MonthOn> = {
  date: { by: "date", day: 1 }, last: { by: "last" }, weekday: { by: "weekday", nth: 1, wd: 1 },
  "first-workday": { by: "workday", nth: 1 }, "last-workday": { by: "workday", nth: -1 },
};

function WeekdayOfMonth({ on, onChange }: { on: Extract<MonthOn, { by: "weekday" }>; onChange: (on: MonthOn) => void }) {
  return (
    <div class="rc-two">
      <Select label="Which" value={String(on.nth)} onChange={(v) => onChange({ ...on, nth: Number(v) as Nth })}
        options={[{ value: "1", label: "The first" }, { value: "2", label: "The second" }, { value: "3", label: "The third" }, { value: "4", label: "The fourth" }, { value: "-1", label: "The last" }]} />
      <Select label="Weekday" value={String(on.wd)} onChange={(v) => onChange({ ...on, wd: Number(v) })}
        options={[1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: dayName(d) }))} />
    </div>
  );
}

/** The next three dates, written out. A status, so a change of day is told to someone who does not see it. */
function NextDates({ form, tz, routine }: { form: ScheduleForm; tz: number; routine?: { enabled?: boolean; schedule: ScheduleForm; tzOffsetMinutes?: number; skipUntil?: number } }) {
  const now = Date.now();
  const words = JSON.stringify(form);
  const paused = usePaused(); // all routines: a date before that is over is no run
  const next = useMemo(() => nextRuns(form, tz, runsFrom({ skipUntil: form.kind === "once" ? undefined : routine?.skipUntil, ...(paused ? { held: paused } : {}) }, now), 3), [words, tz, paused]);
  const again = routine?.enabled === false && onceOver({ schedule: routine.schedule, tzOffsetMinutes: routine.tzOffsetMinutes ?? tz }, now);
  if (!next.length && !again && paused && form.kind === "once" && nextRuns(form, tz, now, 1).length) {
    return <div class="rc-next rc-sub" role="status">{paused.until === undefined ? "It will not run if its day comes while routines are paused." : "Routines are paused on that day, so it will not run. Choose a later one."}</div>;
  }
  if (!next.length) return again ? <div class="rc-next rc-sub" role="status">Its day has gone by. Choose a later one to run it again.</div> : null;
  const zone = effectiveZone(form);
  // The time is that run's own, by the person's clock: where the clocks go forward at 02:00, one for 02:30 runs at 03:00 that day.
  const dates = next.map((t) => { const p = zone ? zonedParts(t, zone) : localParts(t, tz); return `${dayWords(p)} at ${saidAt(`${String(p.h).padStart(2, "0")}:${String(p.min).padStart(2, "0")}`)}`; });
  return (
    <div class="rc-next" role="status">
      <div class="lbl">{next.length === 1 ? "It will run on" : "Next dates"}</div>
      <ol>{dates.map((d) => <li key={d}>{d}</li>)}</ol>
      {again && <div class="rc-sub">It is off now. Saving turns it on again.</div>}
    </div>
  );
}
