// "Repeat a week" (Labs, repeatWeek.ts): the single events of one week, each with a tick, and the week they are made again in.
// Nothing is written before "Add", and one Undo takes back all that was added.
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Icon, Select, Spinner } from "@mini/kit";
import { clock, daysBetween, rangeLabel, type Person, type ScheduleEvent, type Span, type Stored, type WeekStart } from "./model";
import { copyNotes, copyToWrite, eventsWord, firstWeek, leftOutSaid, partSaid, planWeek, tickedFirst, weekOption, weeksFrom, weeksInto, type Copy, type Goes, type WeekPlan } from "./repeatWeek";
import type { OnlyMeRead } from "./shareFree";

export interface CopyAsk { id: string; own: boolean; value: ScheduleEvent; /** The event it is a copy of. */ from?: string }
/** What became of each ask: added, waiting to sync, or neither, with what stopped it. */
export interface CopyAnswer { added: string[]; queued: string[]; why: string }

export interface RepeatWeekProps {
  stored: Stored[];
  me: Person;
  allMine: boolean;
  ready: boolean;
  onlyMe: OnlyMeRead;
  /** The first day of the week on screen. */
  shown: number;
  weekStart: WeekStart;
  now: number;
  hour12: boolean;
  /** Where a copy of a shared event goes, and of an Only me event; null where nothing can be written. */
  shared: Goes;
  own: Goes;
  /** "Everyone in Acme": who sees a copy of a shared event. */
  audience: string;
  /** The shared schedule cannot be reached, so what others added there is not known. */
  offline: boolean;
  onAdd: (asks: CopyAsk[], into: number) => Promise<CopyAnswer>;
  onClose: () => void;
}

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const dateFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const shortDay = new Intl.DateTimeFormat(undefined, { weekday: "short" });

const timeSaid = (s: Span, hour12: boolean): string => {
  // An end at midnight still belongs to the day it closes.
  if (daysBetween(s.start, s.end - 1) === 0) return rangeLabel(s.start, s.end, hour12);
  return `${clock(s.start, hour12)} – ${shortDay.format(s.end)} ${clock(s.end, hour12)}`;
};

function Row({ copy, checked, disabled, hour12, solo, onTick }: { copy: Copy; checked: boolean; disabled: boolean; hour12: boolean; solo: boolean; onTick: (on: boolean) => void }) {
  const notes = copyNotes(copy);
  return (
    <li>
      <Checkbox checked={checked} disabled={disabled || copy.cannot !== null} onChange={onTick}
        label={<span class="rw-row"><span class="rw-time">{timeSaid(copy.from.value, hour12)}</span> <span class="rw-title">{copy.value.title}</span>
          {!solo && copy.goes === "me" && <span class="rw-own"><Icon name="lock" size={12} /> Only me</span>}</span>}
        sub={notes.length > 0 ? notes.map((n) => <span key={n.text} class={n.warn ? "rw-note warn" : "rw-note"}>{n.warn && <span class="rw-mark"><Icon name="warn" size={12} /></span>}{n.text}</span>) : undefined} />
    </li>
  );
}

export function RepeatWeekDialog(p: RepeatWeekProps) {
  const { stored, me, allMine, now, hour12, weekStart, offline } = p;
  // Once something is added the week behind the dialog moves on; the choice of weeks does not.
  const [shown] = useState(p.shown);
  const read = p.ready && p.onlyMe !== "opening";
  // The first week offered is settled once, when everything has been read, so it does not move while someone looks.
  const [first, setFirst] = useState<number | null>(null);
  const [pickedFrom, setFrom] = useState<number | null>(null);
  const [pickedInto, setInto] = useState<number | null>(null);
  useEffect(() => { if (read && first === null) setFirst(firstWeek({ stored, me, allMine, shown, weekStart })); }, [read, first]);
  const from = pickedFrom ?? first ?? shown;
  const intoWeeks = weeksInto(from, now, weekStart);
  const into = pickedInto !== null && intoWeeks.includes(pickedInto) ? pickedInto : intoWeeks[0] ?? from;

  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(new Map());
  /** Asked about the people of the week in the list, so another week to copy from asks again. */
  const [keep, setKeep] = useState(false);
  const [adding, setAdding] = useState<WeekPlan | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const busy = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  /** The id a copy is written under, kept while it has not been confirmed: trying again can then never make a second one. */
  const ids = useRef(new Map<string, string>());

  const latest = useMemo(() => planWeek({ stored, from, into, me, allMine, shared: p.shared, own: p.own, now }), [stored, from, into, me.id, me.name, allMine, p.shared, p.own, now]);
  // While they are being added the list stays as it was: each one that lands would otherwise say that it is there already.
  const plan = adding ?? latest;
  // Shared events that others added meanwhile cannot be seen offline, and one that waits to sync cannot be taken back.
  const waits = (c: Copy) => offline && c.goes === "everyone" && !allMine;
  const ticked = (c: Copy) => c.cannot === null && !waits(c) && (chosen.get(c.key) ?? tickedFirst(c));
  const picked = read && first !== null ? plan.copies.filter(ticked) : [];
  const days = [...new Set(plan.copies.map((c) => c.day))];
  const withPeople = plan.copies.some((c) => c.people.length > 0);
  const [heading, listName] = [useId(), useId()];

  const choose = (run: () => void) => { setChosen(new Map()); setSaid(null); run(); };
  const add = async () => {
    if (busy.current || picked.length === 0) return;
    busy.current = true;
    setAdding(plan); setSaid(null);
    const asks = picked.map((c) => {
      const name = `${c.key}>${into}`;
      const id = ids.current.get(name) ?? crypto.randomUUID();
      ids.current.set(name, id);
      return { name, key: c.key, ask: { id, own: c.goes === "me", value: copyToWrite(c, keep), from: c.from.id } };
    });
    const answer = await p.onAdd(asks.map((a) => a.ask), into);
    busy.current = false;
    if (!alive.current) return;
    setAdding(null);
    const landed = new Set([...answer.added, ...answer.queued]);
    if (landed.size === asks.length && answer.queued.length === 0) { p.onClose(); return; }
    // What landed is no longer chosen, so another press adds only the rest.
    setChosen((was) => {
      const next = new Map(was);
      for (const a of asks) next.set(a.key, !landed.has(a.ask.id));
      return next;
    });
    // One that was added and is then taken back is a new event the next time.
    for (const a of asks) if (answer.added.includes(a.ask.id)) ids.current.delete(a.name);
    setSaid(partSaid({ added: answer.added.length, queued: answer.queued.length, of: asks.length, why: answer.why }));
  };

  const left = leftOutSaid(plan.left);
  const goes = [
    plan.copies.some((c) => c.goes === "everyone") && !allMine ? `Copies of shared events are seen by: ${p.audience}.` : "",
    plan.copies.some((c) => c.goes === "me" && !c.from.private) ? "Your role cannot add to this schedule, so every copy is an Only me event." : "",
    "Copies keep the times on the clock, notes and join link. Answers are not copied.",
  ].filter(Boolean).join(" ");

  return (
    <Dialog title="Repeat a week" sub="Makes the events you tick again in another week. Nothing is added until you press Add." width={520}
      onClose={() => { if (!busy.current) p.onClose(); }}
      footer={<>
        <span class="grow" />
        <Button onClick={p.onClose} disabled={adding !== null}>{said ? "Close" : "Cancel"}</Button>
        <Button kind="primary" disabled={adding !== null || picked.length === 0} onClick={() => void add()}>{adding ? "Adding…" : picked.length > 0 ? `Add ${eventsWord(picked.length)}` : "Add"}</Button>
      </>}
    >
      <div class="repeat-week">
        <div class="rw-weeks">
          <Select label="Copy from" value={String(from)} disabled={adding !== null} options={weeksFrom(shown, first ?? from).map((w) => ({ value: String(w), label: weekOption(w, now) }))} onChange={(v) => choose(() => { setFrom(Number(v)); setKeep(false); })} />
          <Select label="Copy into" value={String(into)} disabled={adding !== null} options={intoWeeks.map((w) => ({ value: String(w), label: weekOption(w, now) }))} onChange={(v) => choose(() => setInto(Number(v)))} />
        </div>
        {!read || first === null ? <p class="rw-by" role="status"><Spinner /> Reading your events…</p> : <>
          {plan.copies.length === 0 ? <p class="rw-by" role="status">No single events of yours to copy in this week.</p> : (
            <section class="rw-days" aria-labelledby={heading}>
              <h3 class="lbl" id={heading}>Events to make again</h3>
              {days.map((day) => {
                const on = plan.copies.filter((c) => c.day === day);
                const to = on[0]?.to ?? day;
                return (
                  <div key={day} class="rw-day">
                    <h4 id={`${listName}-${day}`}>{dayFmt.format(day)}<span class="rw-dates">{dateFmt.format(day)} to {dateFmt.format(to)}</span></h4>
                    <ul class="rw-list" aria-labelledby={`${listName}-${day}`}>
                      {on.map((c) => <Row key={c.key} copy={c} checked={ticked(c)} disabled={adding !== null || waits(c)} hour12={hour12} solo={allMine}
                        onTick={(v) => { setSaid(null); setChosen((was) => new Map(was).set(c.key, v)); }} />)}
                    </ul>
                  </div>
                );
              })}
            </section>
          )}
          {withPeople && (
            <Checkbox checked={keep} disabled={adding !== null} onChange={setKeep} label="Keep the other people on shared copies"
              sub={keep ? "They will see the copies as theirs and be asked if they are coming." : "Only you will be on the copies."} />
          )}
          {left.length > 0 && <p class="rw-by">{left.join(" ")}</p>}
          {plan.copies.length > 0 && <p class="rw-by">{goes}</p>}
          {offline && !allMine && plan.copies.some((c) => c.goes === "everyone") && <p class="rw-by">You are offline. Shared events can be copied once you are back online.</p>}
          {p.onlyMe === "missing" && <p class="rw-by">Your Only me events could not be opened, so they are not listed.</p>}
        </>}
        <p class="rw-said" role="status">{said}</p>
      </div>
    </Dialog>
  );
}
