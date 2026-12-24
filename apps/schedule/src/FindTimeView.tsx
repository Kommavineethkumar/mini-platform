// "Find a time" in the event dialog (Labs, findTime.ts): who is busy at the chosen time, and the next times that suit everyone
// on the event. A press only fills in the form: nothing is saved until Save, and nobody is told.
import { useId, useMemo, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { clashSaid, clashesAt, fitsWorkDay, goesBy, LOOK_DAYS, peopleOn, slotLabel, timesThatSuit, unknownHere } from "./findTime";
import { workDay } from "./lengths";
import { addDays, clock, expandEvents, startOfDay, type Person, type ScheduleEvent, type Span, type Stored } from "./model";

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
  offline: boolean;
  now: number;
  hour12: boolean;
  onPick: (span: Span) => void;
}

export function FindTime({ value, except, series, stored, me, onlyMe, offline, now, hour12, onPick }: FindTimeProps) {
  const heading = useId();
  const { start, end } = value;
  // Where the search starts: the day the person chose. It stays there after a press, so the list does not move under the pointer.
  const [picked, setPicked] = useState<{ start: number; from: number }>();
  const today = startOfDay(now);
  const from = Math.max(today, picked?.start === start ? picked.from : startOfDay(start));
  const others = useMemo(() => stored.filter((s) => s.id !== except), [stored, except]);
  const ahead = useMemo(() => expandEvents(others, { start: from, end: addDays(from, LOOK_DAYS) }), [others, from]);
  const people = peopleOn(value);
  const fits = fitsWorkDay(end - start, from);
  const slots = series || !fits ? [] : timesThatSuit({ occurrences: ahead, people, me, length: end - start, fromDay: from, now });
  const clashes = series || end <= now ? [] : clashesAt(expandEvents(others, { start, end }), people, me, { start, end });
  const hours = workDay(from);
  const [opens, closes] = [clock(hours.from, hour12), clock(hours.to, hour12)];
  const repeats = (value.repeat ?? "none") !== "none";

  return (
    <section class="suit" aria-labelledby={heading}>
      <div class="suit-clash" role="status">
        {clashes.slice(0, SAID).map((c, i) => <p key={i}><Icon name="info" size={12} /><span>{clashSaid(c, me)}.</span></p>)}
        {clashes.length > SAID && <p><Icon name="info" size={12} /><span>{clashes.length - SAID} more {clashes.length === SAID + 1 ? "event is" : "events are"} in the way then.</span></p>}
      </div>
      <h3 class="lbl" id={heading}>Times that suit everyone</h3>
      {series ? <p class="suit-by">This event already repeats, and its date is its first day. Moving it would move every time, so no other day is offered here.</p>
        : !fits ? <p class="suit-by">This event is longer than a working day ({opens} to {closes}), so no times are offered.</p>
        : slots.length === 0 ? <p class="suit-by">No weekday in the next {LOOK_DAYS / 7} weeks has room for everyone between {opens} and {closes}. Try a shorter event or fewer people.</p>
        : <ul class="suit-slots">
            {slots.map((s) => {
              const chosen = s.start === start && s.end === end;
              return (
                <li key={s.start}>
                  <Button size="sm" pressed={chosen} icon={chosen ? "check" : undefined} onClick={() => { setPicked({ start: s.start, from }); onPick(s); }}>
                    {slotLabel(s, now, hour12)}
                  </Button>
                </li>
              );
            })}
          </ul>}
      <p class="suit-by">{goesBy({ onlyMe, offline, unknown: unknownHere(others, people, me) })}{repeats && !series ? " Only the first time of a repeating event is checked." : ""}</p>
    </section>
  );
}
