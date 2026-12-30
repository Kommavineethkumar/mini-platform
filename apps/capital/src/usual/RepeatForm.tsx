// "Repeat" on an hour, and a change of one that repeats: which weekdays, until when, and the days that have something then already.
import { DateField, reducedMotion, TimeField } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Act, Row } from "../core";
import { type Links, withoutOwn } from "../day/onSchedule";
import { addDays, clockWord, dayInWords, dayWord } from "../planTimes";
import { firstWeekday } from "../weekPlan";
import { canTake, type Fit, fitOf, fitWords, fits, hoursWord, planChange, PLAN_MOST, type Repeat, REPEAT_DAYS, repeatDates, type RepeatPatch, startOn, weekdayOf, weekdaysWords, WORDS_MAX } from "./model";
import { TickLine, Weekdays } from "./parts";
import { useDayEventsOf } from "./useWeekEvents";

const SPANS = [{ label: "2 weeks", days: 13 }, { label: "4 weeks", days: 27 }, { label: "3 months", days: 90 }];
/** Clashes shown before "and 3 more". */
const SHOWN = 6;

export function RepeatForm({ hour, repeat, from, hours, now, today, lookedAt, links, act, onDone, onCancel }: {
  /** The planned hour that is to repeat; or the repeat that changes from `from` on. */ hour?: Row; repeat?: Repeat; from: string;
  hours: Row[]; now: Date; today: string; lookedAt: number; links: Links; act: Act; onDone: () => void; onCancel: () => void;
}) {
  // The repeat can be read again while this is open, so what was changed is told from it as it was opened.
  const start = from > today ? from : today, [was] = useState(() => ({ intention: String(repeat?.intention ?? hour?.intention ?? ""), startTime: String(repeat?.startTime ?? hour?.startTime ?? ""), weekdays: repeat?.weekdays, until: repeat?.until }));
  const [intention, setIntention] = useState(was.intention), [time, setTime] = useState(was.startTime);
  const [weekdays, setWeekdays] = useState<number[]>(() => repeat?.weekdays ?? [weekdayOf(from)]);
  const [until, setUntil] = useState(() => (repeat && repeat.until >= start ? repeat.until : addDays(start, 27)));
  const [anyway, setAnyway] = useState<ReadonlySet<string>>(new Set()), [busy, setBusy] = useState(false), box = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const at = box.current;
    at?.querySelector<HTMLElement>(repeat ? "input" : ".ud-dayb")?.focus({ preventScroll: true });
    // Under a full week the form opens below the window's edge.
    requestAnimationFrame(() => at?.scrollIntoView?.({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" }));
  }, []);

  const good = /^\d{4}-\d{2}-\d{2}$/.test(until) && until >= start && until <= addDays(start, REPEAT_DAYS), words = intention.trim();
  const patch: RepeatPatch = { ...(words !== was.intention ? { intention: words } : {}), ...(time !== was.startTime ? { startTime: time } : {}), ...(repeat && JSON.stringify(weekdays) !== JSON.stringify(was.weekdays) ? { weekdays } : {}), ...(repeat && until !== was.until ? { until } : {}) };
  const change = useMemo(() => (repeat && good && weekdays.length ? planChange(repeat, hours, from, patch, today) : null), [repeat, hours, from, today, JSON.stringify(patch), good]);
  // The days that get a new hour: all of them for a new repeat, else the ones its change adds.
  const slots = !good || !weekdays.length || !time ? [] : repeat ? change?.add ?? [] : repeatDates(start, until, weekdays).filter((d) => d !== hour?.date);
  const moving = repeat && patch.startTime && time ? (change?.change ?? []).filter((c) => c.patch.startTime).map((c) => String(c.row.date)) : [];
  const { events: read } = useDayEventsOf([...slots, ...moving].slice(0, 400), lookedAt), events = withoutOwn(read, links, hours);
  const stand = (date: string): { date: string; fit: Fit } => ({ date, fit: fitOf({ startTime: time, intention: words }, date, { hours, events, now, mine: (r) => !!repeat && r.repeatId === repeat.id }) });
  const days = slots.map(stand), blocked = days.filter((d) => d.fit.kind === "clash"), never = days.filter((d) => !canTake(d.fit) || d.fit.kind === "passed");
  const taken = days.filter((d) => fits(d.fit) || (d.fit.kind === "clash" && anyway.has(d.date)));
  // Those that move go to the new time also where something is; it is said, and none is lost.
  const onTop = moving.map(stand).filter((d) => d.fit.kind === "clash"), stuck = moving.filter((d) => startOn(d, time) === null);
  const something = repeat ? Object.keys(patch).length > 0 && (taken.length > 0 || (change?.change.length ?? 0) > 0 || (change?.drop.length ?? 0) > 0 || patch.until !== undefined) : taken.length > 0;
  const ok = !!words && !!time && weekdays.length > 0 && good && something && taken.length <= PLAN_MOST;
  const save = async () => {
    if (!ok || busy) return;
    setBusy(true);
    const leaveOut = days.filter((d) => !taken.includes(d)).map((d) => d.date), said = weekdaysWords(weekdays, firstWeekday());
    const done = repeat ? await act("repeat.change", { id: repeat.id, from, ...patch, leaveOut }, `Changed “${words}”`)
      : await act("hour.repeat", { id: hour?.id, weekdays, until, leaveOut }, `“${words}” repeats: ${said}, until ${dayInWords(until, today)}`);
    if (done) onDone(); else setBusy(false);
  };
  const changes = change ? [
    change.change.length ? `${hoursWord(change.change.length)} ${change.change.length === 1 ? "changes" : "change"}` : "", taken.length ? `${hoursWord(taken.length)} ${taken.length === 1 ? "is" : "are"} added` : "", change.drop.length ? `${hoursWord(change.drop.length)} ${change.drop.length === 1 ? "goes" : "go"}` : "",
  ].filter(Boolean).join(", ") : "";
  const says = !weekdays.length ? "Pick at least one day of the week." : !good ? (until > addDays(start, REPEAT_DAYS) ? "An hour can repeat for up to a year." : "Pick a last day from today on.")
    : taken.length > PLAN_MOST ? `That is ${hoursWord(taken.length)}. Up to ${PLAN_MOST} can be planned at once, so pick an earlier last day.`
      : repeat ? (changes ? `${changes}.${change?.before.length ? ` ${hoursWord(change.before.length)} before ${dayInWords(from, today)} ${change.before.length === 1 ? "stays" : "stay"} as planned.` : ""}` : "Nothing has changed yet.")
        : taken.length ? `${taken.length} more ${taken.length === 1 ? "hour" : "hours"}, ${dayInWords(taken[0]?.date ?? from, today)} to ${dayInWords(taken[taken.length - 1]?.date ?? until, today)}.` : "No day is left to plan. Pick other days, or a later last day.";
  return <form ref={box} class="ud-rep" aria-label={repeat ? `Change the repeating hour ${was.intention}` : `Repeat ${was.intention}`} onSubmit={(e) => { e.preventDefault(); void save(); }}
    onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
    {repeat ? <div class="ud-rep-what"><label>Intention<input required pattern=".*\S.*" maxLength={WORDS_MAX} value={intention} onInput={(e) => setIntention(e.currentTarget.value)}/></label><TimeField label="Start time" required value={time} onInput={setTime}/></div>
      : <p class="ud-rep-title"><strong dir="auto">{was.intention}</strong><span class="time">{clockWord(was.startTime)}</span></p>}
    <Weekdays value={weekdays} onChange={setWeekdays}/>
    <div class="ud-until"><DateField label="Last day" required min={start} max={addDays(start, REPEAT_DAYS)} value={until} onInput={setUntil}/>
      <div class="ud-quick">{SPANS.map((s) => { const to = addDays(start, s.days); return <button key={s.label} type="button" class="intent-chip" aria-pressed={until === to} onClick={() => setUntil(to)}>{s.label}</button>; })}</div></div>
    {blocked.length > 0 && <fieldset class="ud-blocked"><legend>{blocked.length === 1 ? "1 day has something then" : `${blocked.length} days have something then`}. Tick a day to plan it all the same.</legend>
      {blocked.slice(0, SHOWN).map((d) => <TickLine key={d.date} checked={anyway.has(d.date)} clash label={dayWord(d.date, today)} why={fitWords(d.fit)} onChange={(v) => { const next = new Set(anyway); if (v) next.add(d.date); else next.delete(d.date); setAnyway(next); }}/>)}
      {blocked.length > SHOWN && <p class="quiet">and {blocked.length - SHOWN} more, which are left out</p>}</fieldset>}
    {onTop.length > 0 && <p class="ud-note">{onTop.length === 1 ? `On ${dayInWords(onTop[0]?.date ?? "", today)} it goes beside ${fitWords(onTop[0]?.fit ?? { kind: "free" })}.` : `On ${onTop.length} days it goes beside something that is there then.`}</p>}
    {(never.some((d) => d.fit.kind === "none") || stuck.length > 0) && <p class="ud-note">{`The clocks go forward on ${dayInWords(never.find((d) => d.fit.kind === "none")?.date ?? stuck[0] ?? "", today)}, so that day does not have this time${stuck.length ? " and keeps the old one" : " and is left out"}.`}</p>}
    <div class="ud-foot"><p role="status">{says}</p><button type="button" onClick={onCancel}>Cancel</button><button type="submit" class="primary" disabled={!ok || busy}>{repeat ? "Save" : "Repeat"}</button></div>
  </form>;
}
