// "Find a time" in the event dialog (Labs, findTime.ts): who is busy at the chosen time, and the next times that suit everyone
// on the event. A press only fills in the form: nothing is saved until Save, and nobody is told.
import { useId, useMemo, useState } from "preact/hooks";
import { Button, Disclosure, Icon } from "@mini/kit";
import type { KeptTime } from "./kept";
import { awayWithin, type Away } from "./away";
import type { SharedBusy } from "./busy";
import { clashSaid, clashesAt, fitsWorkDay, goesBy, LOOK_DAYS, peopleOn, slotLabel, timesThatSuit, unknownHere, type Clash } from "./findTime";
import type { Offer } from "./openHours";
import { clockUnknown, nightsOf, otherClocks, saidThere } from "./otherClocks";
import { LEFT_OUT } from "./otherPlaces";
import { ownZone } from "./secondClock";
import { overlaps, samePerson } from "./freeTime";
import { onlyTravel, travelThenSaid } from "./travel";
import { workDay } from "./lengths";
import { addDays, clock, dayKey, expandEvents, startOfDay, type Person, type ScheduleEvent, type Span, type Stored } from "./model";
import type { WorkHours } from "./workHours";

/** Clashes said one by one before the rest are counted. */
const SAID = 3;

export interface FindTimeProps {
  /** The event the form describes now. */
  value: ScheduleEvent;
  /** The stored event being made or edited: it is never in its own way. */
  except: string;
  /** It was already a series when opened: its date is the first day of all of them, so no other first day is offered. */
  series: boolean;
  stored: Stored[];
  me: Person;
  /** This person has Only me events beside the schedule, and they are counted. */
  onlyMe: boolean;
  /** When other people here are busy, as they share it, and whether that could not be loaded. */
  shared: readonly SharedBusy[];
  sharedMissing: boolean;
  /** This person's times in other workspaces (Labs, otherPlaces.ts): left out of what is offered, and not said why. */
  also?: readonly Span[] | undefined;
  /** What the person's other events keep clear of this one, with the way to each and back (travel.ts). Only those with travel, or all when this one has some. */
  travel?: readonly (Span & { title: string; event: Span })[] | undefined;
  /** Who said that they are away. */
  away: readonly Away[];
  /** What the team keeps free of meetings: left out of what is offered. */
  kept: readonly KeptTime[];
  /** What people offer of their own hours: the only thing here that says which clock they are on. */
  offers?: readonly Offer[] | undefined;
  offline: boolean;
  now: number;
  hour12: boolean;
  /** The event has its time already: the other times are one press away, and only what is in the way now is said. */
  folded?: boolean;
  /** The person's own working hours (workHours.ts), and the same in words. */
  hours?: WorkHours | undefined;
  hoursWords?: string | undefined;
  onPick: (span: Span) => void;
}

function Clashes({ clashes, me }: { clashes: Clash[]; me: Person }) {
  return (
    <div class="suit-clash" role="status">
      {clashes.slice(0, SAID).map((c, i) => <p key={i}><Icon name="info" size={12} /><span>{clashSaid(c, me)}.</span></p>)}
      {clashes.length > SAID && <p><Icon name="info" size={12} /><span>{clashes.length - SAID} more {clashes.length === SAID + 1 ? "event is" : "events are"} in the way then.</span></p>}
    </div>
  );
}

/** With "Find a time" off, the form still says when someone on the event shares that they are busy at the chosen time. */
export function BusyThen({ value, shared, me, now }: { value: ScheduleEvent; shared: readonly SharedBusy[]; me: Person; now: number }) {
  // This person's own events are in their own sight already.
  const others = peopleOn(value).filter((p) => !samePerson(p, me));
  const { start, end } = value;
  return <div class="suit suit-then"><Clashes clashes={end <= now ? [] : clashesAt([], others, me, { start, end }, shared)} me={me} /></div>;
}

export function FindTime({ value, except, series, stored, me, onlyMe, shared, sharedMissing, also, travel = [], away, kept, offers = [], offline, now, hour12, hours, hoursWords, folded = false, onPick }: FindTimeProps) {
  const heading = useId();
  const { start, end } = value;
  // Where the search starts: the day the person chose. It stays there after a press, so the list does not move under the pointer.
  const [picked, setPicked] = useState<{ start: number; from: number }>();
  const today = startOfDay(now);
  const from = Math.max(today, picked?.start === start ? picked.from : startOfDay(start));
  const others = useMemo(() => stored.filter((s) => s.id !== except), [stored, except]);
  const ahead = useMemo(() => expandEvents(others, { start: from, end: addDays(from, LOOK_DAYS) }), [others, from]);
  const people = peopleOn(value);
  const fits = fitsWorkDay(end - start, from, hours);
  const clocks = otherClocks(offers, people, me, ownZone(), now);
  const nights = useMemo(() => nightsOf(clocks, from, LOOK_DAYS), [clocks.map((c) => c.zone).join(" "), from]);
  const suiting = (night: readonly Span[]) => timesThatSuit({ occurrences: ahead, shared, also: [...(also ?? []), ...travel], away, kept, nights: night, people, me, length: end - start, fromDay: from, now, hours });
  // Daytime for everyone whose clock is known, or else for this person alone, with what it is for the others.
  const day = series || !fits ? [] : suiting(nights), slots = series || !fits || day.length > 0 || !clocks.length ? day : suiting([]);
  const clashes = series || end <= now ? [] : clashesAt(expandEvents(others, { start, end }), people, me, { start, end }, shared);
  // Only the way to another event is in the way: the event itself is said above.
  const onTheWay = series || end <= now ? undefined : travel.find((t) => overlaps(t, { start, end }) && onlyTravel(t.event, { start, end }));
  const common = workDay(from);
  const [opens, closes] = [clock(common.from, hour12), clock(common.to, hour12)];
  const repeats = (value.repeat ?? "none") !== "none";

  const until = Math.max(end, ...slots.map((s) => s.end));

  const times = (
    <>
      {series ? <p class="suit-by">This event already repeats, and its date is its first day. Moving it would move every time, so no other day is offered here.</p>
        : !fits && hours ? <p class="suit-by">This event is longer than any stretch of your working hours, so no times are offered.</p>
        : !fits ? <p class="suit-by">This event is longer than a working day ({opens} to {closes}), so no times are offered.</p>
        : slots.length === 0 && hours ? <p class="suit-by">In the next {LOOK_DAYS / 7} weeks, no time in your working hours suits everyone. Try a shorter event or fewer people.</p>
        : slots.length === 0 ? <p class="suit-by">No weekday in the next {LOOK_DAYS / 7} weeks has room for everyone between {opens} and {closes}. Try a shorter event or fewer people.</p>
        : <ul class="suit-slots">
            {slots.map((s) => {
              const chosen = s.start === start && s.end === end;
              return (
                <li key={s.start}>
                  <Button size="sm" pressed={chosen} icon={chosen ? "check" : undefined} onClick={() => { setPicked({ start: s.start, from }); onPick(s); }}>
                    {slotLabel(s, now, hour12)}{clocks.length > 0 && <span class="suit-there">{` · ${saidThere(s.start, clocks, hour12)}`}</span>}
                  </Button>
                </li>
              );
            })}
          </ul>}
      <p class="suit-by">{hoursWords && !series ? `In your working hours: ${hoursWords}. ` : ""}{goesBy({ onlyMe, offline, unknown: unknownHere(others, people, me, shared), busy: { shared, people, me, now, until, missing: sharedMissing }, away: people.some((p) => awayWithin(away, p, { from: dayKey(from), to: dayKey(addDays(from, LOOK_DAYS - 1)) })), kept: kept.length > 0 })}{also?.length ? ` ${LEFT_OUT}` : ""}{slots.length > 0 && clockUnknown(offers, people, me) ? " These are daytime on your clock: for someone in another time zone it may be night." : ""}{repeats && !series ? " Only the first time of a repeating event is checked." : ""}</p>
    </>
  );
  return (
    <section class="suit" aria-label={folded ? "Times that suit everyone" : undefined} aria-labelledby={folded ? undefined : heading}>
      <Clashes clashes={clashes} me={me} />
      {onTheWay && <div class="suit-clash" role="status"><p><Icon name="info" size={12} /><span>{travelThenSaid({ ...onTheWay.event, title: onTheWay.title }, hour12)}</span></p></div>}
      {folded ? <Disclosure id={heading} title="Times that suit everyone">{times}</Disclosure> : <><h3 class="lbl" id={heading}>Times that suit everyone</h3>{times}</>}
    </section>
  );
}
