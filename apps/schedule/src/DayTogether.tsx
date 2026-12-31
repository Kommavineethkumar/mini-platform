// "Everyone's day" (Labs, everyonesDay.ts): the Day view with one narrow column for each person. It only shows: a press on an
// event opens it as the Day view does, and a press on an open time starts a new event in the usual form. Nothing is moved,
// drawn or saved here. It has its own scroll area, both ways, with the names and the hours always in sight.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, Icon, IconButton } from "@mini/kit";
import type { Away } from "./away";
import { markSaid, type KeptSpan } from "./kept";
import type { SharedBusy } from "./busy";
import { COLUMNS, busyOn, columnsOf, goneOn, named, newIn, openSaid, openTogether, peopleHere, togetherGoesBy, type Column } from "./everyonesDay";
import { DAY_MINUTES, KIND_ICON, KIND_LABEL, MINUTE, atMinute, clock, layoutDay, minuteOfDay, rangeLabel, startOfDay, statusOf, type Block, type Occurrence, type Person, type Span, type Stored } from "./model";
import { planColumn, spanIn } from "./secondClock";
import { ClockHead, ZoneHours, type SecondClock } from "./SecondClockView";
import type { OnlyMeRead } from "./shareFree";
import { samePerson } from "./freeTime";
import { askSaid, askWords, type Turnout } from "./replies";
import { HOUR_PX } from "./WeekGrid";
import { fromTo } from "./wholeDays";

/** What a column holds: an event, or time its person shares as busy. */
type EventSlot = Occurrence["value"] & { occ: Occurrence };
type Slot = EventSlot | Span;
const isEvent = (b: Block<Slot>): b is Block<EventSlot> => "occ" in b.value;

const HOURS = Array.from({ length: 23 }, (_, h) => h + 1);
const px = (minutes: number) => (minutes / 60) * HOUR_PX;

export interface DayTogetherProps {
  day: number;
  stored: Stored[];
  /** What happens on the day, whatever the search shows: a hidden event still takes its people's time. */
  entries: Occurrence[];
  /** Whether the search leaves an event out: it is drawn faintly. */
  faint: (o: Occurrence) => boolean;
  me: Person;
  /** A local schedule: every event on it is this person's. */
  allMine: boolean;
  /** Every event has been read. Until then no time is called open. */
  read: boolean;
  onlyMe: OnlyMeRead;
  /** When people here are busy, as they share it, and whether that could not be loaded. */
  shared: readonly SharedBusy[];
  sharedMissing: boolean;
  offline: boolean;
  now: number;
  hour12: boolean;
  /** This person can add an event somewhere here. */
  canCreate: boolean;
  secondClock: SecondClock | undefined;
  /** Who is coming to an event of a shared schedule. */
  turnout?: ((o: Occurrence) => Turnout | undefined) | undefined;
  /** Who is away on this day (AwayView.tsx). */
  whoIsAway?: ComponentChildren;
  /** Everyone's days away: whoever is away on this day has no open time. */
  awayDays?: readonly Away[];
  /** The parts of this day that the team keeps free of meetings: no open time then. */
  kept?: readonly KeptSpan[];
  onOpen: (o: Occurrence) => void;
  /** Starts a new event at that time, with these people on it. */
  onCreate: (span: Span, people: Person[]) => void;
}

export function DayTogether({ day, stored, entries, faint, me, allMine, read, onlyMe, shared, sharedMissing, offline, now, hour12, canCreate, secondClock, turnout, whoIsAway, awayDays = [], kept = [], onOpen, onCreate }: DayTogetherProps) {
  const [limit, setLimit] = useState(COLUMNS);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const box = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // A press that takes its own button away passes focus on: to the same place in the row of names, or to the line above.
  const refocus = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (refocus.current === null) return;
    const names = box.current?.querySelectorAll<HTMLElement>(".together-name button") ?? [];
    (names[Math.min(refocus.current, names.length - 1)] ?? box.current?.querySelector<HTMLElement>(".together-line button") ?? box.current)?.focus();
    refocus.current = null;
  });

  const today = day === startOfDay(now);
  // Opens on the part of the day that matters, like the Day view, and only when the day changes.
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = px(today ? Math.max(0, minuteOfDay(now) - 90) : 8 * 60);
  }, [day]);

  const busy = useMemo(() => busyOn(shared, day), [shared, day]);
  const everyone = useMemo(() => peopleHere(stored, entries, me, busy), [stored, entries, busy, me.id, me.name]);
  const inSight = everyone.slice(0, limit - 1);
  const others = inSight.filter((p) => !left.has(p.id));
  const more = everyone.length - inSight.length;
  const leftOut = inSight.length - others.length;
  const columns = columnsOf(entries, me, others, allMine, busy, goneOn(awayDays, day));
  const open = read ? openTogether(columns, day, now, kept) : [];
  const zone = secondClock?.choice ?? null;
  const zoneHours = useMemo(() => (zone ? planColumn([day], zone.zone, hour12).gutter : null), [day, zone, hour12]);
  const names = others.map((p) => p.name);

  const sizeOf = (b: Block<Span>, height: number) => `${height < 40 ? "xs" : height < 72 ? "sm" : "md"}${b.continuesBefore ? " from-before" : ""}${b.continuesAfter ? " runs-on" : ""}`;
  const placeOf = (b: Block<Span>, height: number) => ({ top: px(b.from), height, left: `${(b.column / b.columns) * 100}%`, width: `${100 / b.columns}%` });
  /** Time someone shares as busy. There is nothing behind it to open or move, so it is no button. */
  const held = (b: Block<Span>, c: Column) => {
    const time = rangeLabel(b.value.start, b.value.end, hour12);
    const height = Math.max(px(b.to - b.from), 22);
    return (
      <li key={b.id} class={`ev together-busy together-held ${statusOf(b.value, now) === "past" ? "past" : ""} ${sizeOf(b, height)}`} style={placeOf(b, height)}>
        <div class="ev-body" title={`Busy, ${time}`}>
          <span class="ev-title"><span class="t">Busy</span></span>
          <span class="ev-time">{time}</span>
          {zone && <span class="sr-only">, {spanIn(b.value, zone, hour12)}</span>}
          <span class="sr-only">, {c.me ? "from another computer of yours" : `on ${c.person.name}’s day`}</span>
        </div>
      </li>
    );
  };
  const event = (b: Block<EventSlot>, c: Column) => {
    const { occ } = b.value;
    const v = occ.value;
    // An Only me event is only ever in this person's own column, and says no more than that they are busy.
    const title = occ.private ? "Busy" : v.title;
    const status = statusOf(v, now);
    const height = Math.max(px(b.to - b.from), 22);
    const time = fromTo(v, hour12);
    const who = turnout?.(occ);
    const answer = (c.me ? who?.mine : who?.people.find((p) => samePerson(p.person, c.person)))?.answer;
    // Coming is what being on the event already says.
    const said = answer === "no" ? "Can’t come" : answer === "maybe" ? "Maybe" : null;
    const asks = c.me && !!who?.asks && status !== "past";
    return (
      <li key={occ.id} class={`ev ${occ.private ? "together-busy" : v.kind} ${status} ${sizeOf(b, height)}${answer === "no" ? " cant" : ""}${faint(occ) ? " faint" : ""}`}
        style={placeOf(b, height)}>
        <button type="button" class="ev-body" title={`${title}, ${time}`} onClick={() => onOpen(occ)}
          aria-label={[title, occ.private ? "an Only me event" : KIND_LABEL[v.kind], time, status === "live" ? "happening now" : "", zone ? spanIn(v, zone, hour12) : "", said?.toLowerCase(), asks && who ? askSaid(who) : "", c.me ? "on your day" : `on ${c.person.name}’s day`].filter(Boolean).join(", ")}>
          <span class="ev-title"><Icon name={occ.private ? "lock" : KIND_ICON[v.kind]} size={12} /><span class="t">{title}</span>
            {asks && who && <span class="marks ask-mark" aria-hidden="true" title={askWords(who)}><Icon name="mail" size={12} /></span>}</span>
          <span class="ev-time">{time}{said ? ` · ${said}` : ""}</span>
        </button>
      </li>
    );
  };

  return (
    <section ref={box} class={`grid together${zone ? " two-clocks" : ""}`} aria-label="Everyone’s day" tabIndex={-1}>
      <div class="together-line">
        <p>
          <span role="status">{read ? openSaid({ open: open.length, day, now, hour12, away: { me: columns.some((c) => c.me && c.away), others: columns.filter((c) => !c.me && c.away).map((c) => c.person.name) } }) : "Reading the events…"}</span>{" "}
          {kept.map((s) => `${markSaid(s, hour12)}. `).join("")}
          {everyone.length === 0 && read && "No event here names anyone else yet. "}{togetherGoesBy({ onlyMe, offline, busy: { shared, missing: sharedMissing, people: others, me, now, day } })}
        </p>
        {leftOut > 0 && <Button size="sm" onClick={() => { refocus.current = 0; setLeft(new Set()); }}>Bring back {leftOut} left out</Button>}
        {more > 0 && <Button size="sm" onClick={() => { refocus.current = others.length; setLimit(limit + COLUMNS); }}>Show {Math.min(COLUMNS, more)} more</Button>}
      </div>
      {whoIsAway}
      <div class="together-scroll" ref={scroller} style={{ "--people": columns.length }}>
        <div class="together-names">
          <div class="gutter">{secondClock && <ClockHead clock={secondClock} />}</div>
          {columns.map((c, i) => (
            <div key={c.me ? "me" : c.person.id} class="together-name">
              <span class="together-who"><span class="t" title={c.person.name}>{c.me ? "You" : c.person.name}</span>{c.away && <span class="together-gone">Away</span>}</span>
              {!c.me && <IconButton icon="x" size={12} label={`Leave out ${c.person.name}`} onClick={() => { refocus.current = i - 1; setLeft(new Set([...left, c.person.id])); }} />}
            </div>
          ))}
        </div>
        <div class="together-body" style={{ height: px(DAY_MINUTES) }}>
          <div class="gutter" aria-hidden="true">
            {HOURS.map((h) => <span key={h} class="hour" style={{ top: px(h * 60) }}>{clock(atMinute(day, h * 60), hour12)}</span>)}
            {zoneHours && <ZoneHours labels={zoneHours} hourPx={HOUR_PX} />}
          </div>
          <div class="together-cols">
            {open.length > 0 && (
              <ul class="together-open" aria-label="When nobody shown is busy">
                {open.map((s) => {
                  const time = rangeLabel(s.start, s.end, hour12);
                  const at = { top: px(minuteOfDay(s.start)), height: px((s.end - s.start) / MINUTE) };
                  const words = <span class="together-word">Open, {time}</span>;
                  return (
                    <li key={s.end} style={at}>
                      {canCreate ? (
                        <button type="button" aria-label={`Open, ${time}. New event${names.length ? ` with ${named(names)}` : ""}`} title="New event at this time"
                          onClick={(e) => {
                            // From the keyboard there is no place that was pressed: it starts where the open time does.
                            const y = e.detail > 0 ? e.clientY - e.currentTarget.getBoundingClientRect().top : 0;
                            onCreate(newIn(s, s.start + (y / HOUR_PX) * 60 * MINUTE), others);
                          }}>{words}</button>
                      ) : words}
                    </li>
                  );
                })}
              </ul>
            )}
            {columns.map((c) => (
              <ul key={c.me ? "me" : c.person.id} class="col together-col" aria-label={c.me ? "You" : c.person.name}>
                {layoutDay<Slot>([
                  ...c.events.map((occ) => ({ id: occ.id, value: { ...occ.value, occ } })),
                  ...c.busy.map((s) => ({ id: `busy:${s.start}`, value: s })),
                ], day).map((b) => (isEvent(b) ? event(b, c) : held(b, c)))}
                {c.events.length === 0 && c.busy.length === 0 && <li class="sr-only">{read ? "No events on this schedule this day" : "Reading the events"}</li>}
              </ul>
            ))}
            {today && <div class="now" style={{ top: px(minuteOfDay(now)) }} aria-hidden="true" />}
          </div>
        </div>
      </div>
    </section>
  );
}
