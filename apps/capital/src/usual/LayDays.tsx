// Laying a usual day on other days: the days are picked on a strip of the week, each shows what it would become with what is there
// already, and one press plans all that is ticked. What clashes starts unticked.
import { Button, BusyButton, Icon, IconButton, useMakesRoom } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import type { Act, Row } from "../core";
import { dayTaken, eventName, eventsOn, spanWords } from "../day/around";
import { type Links, withoutOwn } from "../day/onSchedule";
import { minutesOf, toMinutes } from "../dayTime";
import { addDays, clockWord, dayInWords, dayWord } from "../planTimes";
import { firstWeekday, weekName, weekOf, weekRange } from "../weekPlan";
import { canTake, fits, fitWords, hoursWord, type Laid, layOn, LAY_MOST, PLAN_MOST, type UsualDay, weekdayName, weekdayOf } from "./model";
import { TickLine } from "./parts";
import { useDayEventsOf } from "./useWeekEvents";

const keyOf = (l: Laid) => `${l.date} ${l.hour.id}`;

export function LayDays({ day, dates: given, hours, today, now, lookedAt, links, act, onPlanned }: { day: UsualDay; dates: string[]; hours: Row[]; today: string; now: Date; lookedAt: number; links: Links; act: Act; onPlanned: (dates: string[]) => void }) {
  const [dates, setDates] = useState<string[]>(() => {
    const own = given.filter((d) => d >= today);
    if (own.length !== 1 || own[0] !== today) return own;
    // Kept from today, or opened in the evening: it begins on the first day that can still take some of it.
    return [Array.from({ length: 7 }, (_, i) => addDays(today, i)).find((d) => layOn(day, [d], { hours, now }).some((l) => fits(l.fit))) ?? today];
  });
  // Which way the person turned an hour from how it starts; what clashes later on starts unticked too.
  const [turned, setTurned] = useState<ReadonlyMap<string, boolean>>(new Map()), [busy, setBusy] = useState(false), [ahead, setAhead] = useState(() => {
    const at = dates[0] ?? today, first = weekOf([], today, firstWeekday())[0]?.date ?? today;
    return at < first ? 0 : Math.floor((Date.parse(`${at}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / (7 * 86400000));
  });
  const week = weekOf(hours, addDays(today, 7 * ahead), firstWeekday()), shown = week.map((d) => d.date);
  const { events: read, reading } = useDayEventsOf([...shown, ...dates], lookedAt), events = withoutOwn(read, links, hours);
  const box = useRef<HTMLDivElement>(null);
  useMakesRoom(box, dates.join(" "));
  const all = layOn(day, dates, { hours, events, now }), on = (l: Laid) => canTake(l.fit) && (turned.get(keyOf(l)) ?? fits(l.fit)), chosen = all.filter(on);
  const clash = all.filter((l) => l.fit.kind === "clash" && !on(l)).length, there = all.filter((l) => l.fit.kind === "there").length, days = new Set(chosen.map((l) => l.date)).size;
  const pick = (list: string[]) => setDates([...new Set(list)].sort().slice(0, LAY_MOST));
  const toggle = (date: string) => pick(dates.includes(date) ? dates.filter((d) => d !== date) : [...dates, date]);
  const workdays = shown.filter((d) => d >= today && weekdayOf(d) <= 5), allWork = workdays.length > 0 && workdays.every((d) => dates.includes(d));
  const plan = async () => {
    if (busy || !chosen.length || chosen.length > PLAN_MOST) return;
    setBusy(true);
    const to = [...new Set(chosen.map((l) => l.date))];
    const note = `Planned ${hoursWord(chosen.length)} ${to.length === 1 ? `for ${dayInWords(to[0] ?? today, today)}` : `on ${to.length} days`}`;
    if (await act("usualday.plan", { id: day.id, dates: to, picks: to.map((date) => ({ date, hours: chosen.filter((l) => l.date === date).map((l) => l.hour.id) })) }, note)) onPlanned(to); else setBusy(false);
  };
  const words = [
    chosen.length ? `${hoursWord(chosen.length)} on ${days === 1 ? "1 day" : `${days} days`}.` : dates.length ? "Nothing is ticked yet." : "Pick at least one day.",
    clash ? `${clash === 1 ? "1 clashes and is" : `${clash} clash and are`} left out.` : "", there ? `${there === 1 ? "1 is" : `${there} are`} planned already.` : "",
    chosen.length > PLAN_MOST ? `Up to ${PLAN_MOST} can be planned at once.` : "",
  ].filter(Boolean).join(" ");
  return <section class="ud-lay">
    <div class="ud-lay-week"><IconButton icon="left" label="Earlier week" disabled={ahead <= 0} onClick={() => setAhead(ahead - 1)}/><IconButton icon="right" label="Later week" disabled={ahead >= 52} onClick={() => setAhead(ahead + 1)}/>
      <h3 aria-live="polite">{weekName(ahead)}<span class="week-range">{weekRange(week, today)}</span></h3>
      {workdays.length > 1 && <button type="button" class="intent-chip" aria-pressed={allWork} onClick={() => pick(allWork ? dates.filter((d) => !workdays.includes(d)) : [...dates, ...workdays])}>{workdays.length === 5 ? `${weekdayName(1, "long")} to ${weekdayName(5, "long")}` : "The workdays left"}</button>}
      {dates.length > 1 && <Button size="sm" kind="ghost" onClick={() => setDates([])}>Clear</Button>}</div>
    {/* biome-ignore lint/a11y/useSemanticElements: seven toggles in a row, named once */}
    <div class="ud-strip" role="group" aria-label="Days to put it on">{week.map(({ date, hours: has }) => {
      const taken = dayTaken(events, date), over = date < today, says = over ? "Over" : has.length ? `${has.length} planned` : taken ? taken.count : "Free";
      return <button key={date} type="button" class={`ud-date${date === today ? " is-today" : ""}${has.length || taken ? " has-some" : ""}`} aria-pressed={dates.includes(date)} disabled={over} aria-label={`${dayWord(date, today)}, ${says}`} onClick={() => toggle(date)}>
        <span class="ud-date-w">{weekdayName(weekdayOf(date))}</span><span class="ud-date-n">{Number(date.slice(8))}</span><span class="ud-date-s">{says}</span>
      </button>;
    })}</div>
    <div ref={box} class="ud-cols">{dates.map((date) => {
      const own = all.filter((l) => l.date === date);
      const rest = [
        ...hours.filter((h) => h.date === date && !own.some((l) => l.fit.kind === "there" && l.hour.startTime === h.startTime && l.hour.intention === String(h.intention).trim())).map((h) => ({ at: toMinutes(h.startTime) ?? 0, key: String(h.id), icon: "clock" as const, when: clockWord(h.startTime), text: String(h.intention) })),
        ...eventsOn(events, date).map((e, i) => ({ at: e.start, key: `e${i}-${e.start}`, icon: "cal" as const, when: spanWords(e.start, e.end), text: eventName(e) })),
      ];
      // What an hour clashes with is named on that hour's line, so it has no line of its own.
      const named = own.flatMap((l) => (l.fit.kind === "clash" ? [l.fit.words] : [])), beside = rest.filter((r) => !named.some((w) => w.startsWith(`${r.text}, `)));
      const lines = [...own.map((l) => ({ at: toMinutes(l.hour.startTime) ?? 0, l })), ...beside.map((r) => ({ at: r.at, r }))].sort((a, b) => a.at - b.at);
      const ticked = own.filter(on).length;
      return <fieldset key={date} class="ud-col"><legend><strong>{dayWord(date, today)}</strong><span class="ud-of">{ticked} of {own.length}</span></legend>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul role="list">{lines.map((x) => ("l" in x
          ? <li key={keyOf(x.l)} class={on(x.l) ? "is-on" : undefined}><TickLine checked={on(x.l)} disabled={!canTake(x.l.fit)} clash={x.l.fit.kind === "clash"} onChange={(v) => setTurned(new Map(turned).set(keyOf(x.l), v))}
            label={<><span class="time">{clockWord(x.l.hour.startTime)}</span> <span dir="auto">{x.l.hour.intention}</span></>} why={x.l.fit.kind === "clash" ? `Clashes with ${fitWords(x.l.fit)}` : fitWords(x.l.fit)}/></li>
          : <li key={x.r.key} class="ud-there"><Icon name={x.r.icon} size={12}/><span class="time">{x.r.when}</span> <span dir="auto">{x.r.text}</span></li>))}</ul>
        {date === today && own.every((l) => l.fit.kind === "passed") && minutesOf(now) > 0 && <p class="ud-note">All of its times have passed today. Tick the ones you still want, or pick another day.</p>}
      </fieldset>;
    })}</div>
    <div class="ud-foot is-stuck"><p role="status">{reading && dates.length > 0 ? "Looking at your schedule…" : words}</p>
      <BusyButton kind="primary" busy={busy} busyLabel="Planning…" disabled={!chosen.length || chosen.length > PLAN_MOST} onClick={() => void plan()}>{chosen.length ? `Plan ${hoursWord(chosen.length)}` : "Plan"}</BusyButton></div>
  </section>;
}
