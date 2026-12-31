// Shared schedule picker state and form fields for `RoutineSheet` and `HeartbeatSheet`.
import { Checkbox, Field, NumberField, Segmented, Select, TimeField, useMakesRoom } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { defaultCatchUp, deviceTzOffset, deviceZone, hasClock, type ScheduleForm, validZone, zoneOffsetAt } from "../core";
import { perDayOf } from "../eventRest";
import { type CalendarKind, isCalendarKind } from "../calendar";
import { CalendarFields, MoreChoices, useCalendarFields } from "./CalendarFields";
import { focusFell } from "./focus";
import { DayPicker, EventTrigger } from "./parts";

export type ScheduleKind = "interval" | "daily" | "weekdays" | "days" | "cron" | CalendarKind;

/** "Asia/Kolkata (UTC+5:30)": the IANA zone if the schedule has one, else just the fixed offset. */
export function tzName(off: number, zone?: string): string {
  const sign = off < 0 ? "-" : "+";
  const hh = Math.floor(Math.abs(off) / 60);
  const mm = Math.abs(off) % 60;
  return `${validZone(zone) ? `${zone} ` : ""}(UTC${sign}${hh}${mm ? `:${String(mm).padStart(2, "0")}` : ""})`;
}

/** Mounted-ref guard + single-shot `close()` wrapper for routine sheets. */
export function useActiveSheet(onClose: () => void) {
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const close = () => {
    if (!active.current) return;
    active.current = false;
    onClose();
  };
  return { active, close };
}

/**
 * The zone its times are read in: the one it has, else the device's, so that they stay right when the clocks change. One made before
 * zones, with a time of day, keeps its fixed offset. An interval had none to keep, and a custom schedule had no way to have one: it
 * takes the device's unless it was made by another clock.
 */
function zoneFor(r: { schedule: ScheduleForm; tzOffsetMinutes?: number; updatedAt?: number } | undefined): string | undefined {
  const here = deviceZone();
  if (!r || !hasClock(r.schedule)) return here;
  if (validZone(r.schedule.timeZone)) return r.schedule.timeZone;
  return here && r.schedule.kind === "cron" && r.tzOffsetMinutes === zoneOffsetAt(here, r.updatedAt ?? Date.now()) ? here : undefined;
}

export function useScheduleFields(
  given: ScheduleForm,
  saved: { schedule: ScheduleForm; tzOffsetMinutes?: number; enabled?: boolean; skipUntil?: number; updatedAt?: number } | undefined,
  defaults: { every: number; at: string; days?: number[] },
) {
  // A routine that only waits for an event has no times yet: turned to a schedule, it starts as a new one does.
  const none = given.kind === "event";
  const sug: ScheduleForm = none ? { kind: "weekdays", at: defaults.at } : given;
  const routine = none ? undefined : saved;
  const [kind, setKind] = useState<ScheduleKind>(sug.kind === "event" ? "weekdays" : sug.kind === "minutes" || sug.kind === "hours" ? "interval" : sug.kind);
  const [every, setEvery] = useState(String((sug.kind === "minutes" || sug.kind === "hours" ? sug.every : undefined) ?? defaults.every));
  const [unit, setUnit] = useState<"minutes" | "hours">(sug.kind === "hours" ? "hours" : "minutes");
  const [at, setAt] = useState(sug.at ?? defaults.at);
  const [days, setDays] = useState<number[]>(sug.days ?? defaults.days ?? [1, 2, 3, 4, 5]);
  const [cron, setCron] = useState(sug.cron ?? "0 9 * * 1-5");
  const cal = useCalendarFields(sug);

  const zone = zoneFor(routine);
  const form: ScheduleForm =
    kind === "interval"
      ? { kind: unit, every: Number(every) }
      : kind === "cron"
        ? { kind: "cron", cron, ...(zone ? { timeZone: zone } : {}) }
        : isCalendarKind(kind)
          ? { kind, at, ...cal.form(kind), ...(zone ? { timeZone: zone } : {}) }
          : { kind, at, ...(kind === "days" ? { days } : {}), ...(zone ? { timeZone: zone } : {}) };
  const tz = zone && form.timeZone ? zoneOffsetAt(zone, Date.now()) : (routine?.tzOffsetMinutes ?? deviceTzOffset());

  return { kind, setKind, every, setEvery, unit, setUnit, at, setAt, days, setDays, cron, setCron, cal, form, tz, routine };
}

export function ScheduleFields({ s }: { s: ReturnType<typeof useScheduleFields> }) {
  // "Use a custom schedule" goes away with the press: the keyboard goes on in the field it opened.
  const custom = useRef<HTMLDivElement>(null);
  const was = useRef(s.kind);
  useLayoutEffect(() => {
    if (was.current !== "cron" && s.kind === "cron" && focusFell()) custom.current?.querySelector("input")?.focus();
    was.current = s.kind;
  }, [s.kind]);
  // What the choice asks for comes in under it. The time stays where it is between the kinds that have one, and only makes room for the days.
  const box = useRef<HTMLDivElement>(null), timed = (k: ScheduleKind) => k !== "interval" && k !== "cron";
  const shows = timed(s.kind) ? (s.kind === "days" ? "days" : "time") : s.kind, before = useRef(s.kind);
  useMakesRoom(box, shows, timed(s.kind) && timed(before.current) ? ":scope > .rc-days" : ":scope > :not(:first-child)");
  useLayoutEffect(() => { before.current = s.kind; }, [s.kind]);
  return (
    <div ref={box} class="rc-parts">
      <div>
        <div class="lbl">Runs</div>
        <Segmented<ScheduleKind>
          kind="choice" label="How often"
          value={s.kind}
          onChange={s.setKind}
          items={[
            { value: "weekdays", label: "Weekdays" },
            { value: "daily", label: "Daily" },
            { value: "days", label: "On days" },
            { value: "interval", label: "Every…" },
            ...(s.kind === "cron" ? [{ value: "cron" as const, label: "Custom" }] : []),
          ]}
        />
        <MoreChoices kind={s.kind} onChange={s.setKind} />
      </div>
      {s.kind === "days" && <DayPicker days={s.days} onChange={s.setDays} />}
      {s.kind === "interval" ? (
        <div class="rc-two">
          <NumberField
            label="Every"
            value={s.every === "" ? null : Number(s.every)}
            onInput={(v) => s.setEvery(v == null ? "" : String(v))}
            steppers
          />
          <Select<"minutes" | "hours">
            label="Unit"
            value={s.unit}
            onChange={s.setUnit}
            options={[
              { value: "minutes", label: "Minutes" },
              { value: "hours", label: "Hours" },
            ]}
          />
        </div>
      ) : s.kind === "cron" ? (
        <div ref={custom}>
          <Field label="Custom schedule" value={s.cron} onInput={s.setCron} mono />
          <div class="rc-sub">Cron format: minute hour day month weekday</div>
        </div>
      ) : isCalendarKind(s.kind) ? (
        <CalendarFields s={s} kind={s.kind} />
      ) : (
        <TimeField label="At" value={s.at} onInput={s.setAt} />
      )}
    </div>
  );
}

export function ScheduleMoreControls({
  form,
  tz,
  onEvent = false,
  catchUp,
  setCatchUp,
  respectFocus,
  setRespectFocus,
  focusNoun,
  trigger,
  setTrigger,
  cooldown,
  setCooldown,
  perDay,
  setPerDay,
}: {
  form: ScheduleForm;
  tz: number;
  /** It runs only for its event: nothing about times applies. */
  onEvent?: boolean;
  catchUp: boolean | undefined;
  setCatchUp: (v: boolean) => void;
  respectFocus: boolean;
  setRespectFocus: (v: boolean) => void;
  focusNoun: "run" | "message";
  trigger: string;
  setTrigger: (v: string) => void;
  cooldown: string;
  setCooldown: (v: string) => void;
  perDay: string;
  setPerDay: (v: string) => void;
}) {
  const most = perDay || String(perDayOf({ triggerOnEvent: trigger }) ?? "");
  return (
    <>
      {!onEvent && (
        <>
          {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: preserves existing accessible label from RoutineSheet/Heartbeat */}
          <div class="rc-sub" aria-label="Time zone">
            Time zone: {tzName(tz, form.timeZone)}
          </div>
          <Checkbox
            checked={catchUp ?? defaultCatchUp(form)}
            onChange={setCatchUp}
            label="Run missed check-in when Mini wakes"
            sub="Catches up once if Mini or your computer was asleep at the scheduled time"
          />
          <Checkbox
            checked={respectFocus}
            onChange={setRespectFocus}
            label="Wait for Focus to end"
            sub={`If a Focus session is on when it is due, hold this ${focusNoun} and try again after the session ends (never past the next scheduled run). Run now always runs.`}
          />
          <EventTrigger value={trigger} onChange={setTrigger} />
        </>
      )}
      {trigger && (
        <NumberField
          label="Wait before it can start again (seconds)"
          value={cooldown === "" ? null : Number(cooldown)}
          onInput={(v) => setCooldown(v == null ? "" : String(v))}
          steppers
        />
      )}
      {trigger && (
        <NumberField
          label="Most times in a day"
          value={most === "" ? null : Number(most)}
          onInput={(v) => setPerDay(v == null ? "" : String(v))}
          steppers
        />
      )}
    </>
  );
}
