// The week beside the backlog. What waits stands on one side with how much of it has no day yet, the seven days on the other with how
// full each is; one goes to the other by dragging, by keyboard, or with "Put on…". TodayView opens it and holds the plan and the week.
import { Button, Empty, Icon } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { matchesQuery } from "../backlogFind";
import type { Act, Row } from "../core";
import { type Busy, eventName, eventsOn, spanWords } from "../day/around";
import type { DayEvent } from "../day/read";
import { useWorkingDay } from "../day/useDay";
import { DAY, HOUR, minutesOf, toMinutes, toTime, workOn } from "../dayTime";
import { focusSoon } from "../focusSoon";
import { MoreMenu } from "../MoreMenu";
import { clockWord, dayInWords, dayWord } from "../planTimes";
import { useProjects } from "../projects/useProjects";
import { colourOf, hoursWord } from "../usual/model";
import type { WeekDay } from "../weekPlan";
import { WeekNav } from "../WeekView";
import { ItemList } from "./ItemList";
import { type Around, canMove, clashes, clockSpan, type Fullness, freeShort, fullness, fullWords, GROUPS, type Grouping, type Held, heldName, inGroups, inOrder, type Landing, landing, landingWords, lanes, type Order, ORDERS, type Place, placesFrom, type Waiting, waitingOf, weekSays } from "./planWeekModel";
import { PutOn } from "./PutOn";
import "../usual/usual.css";
import "./planweek.css";

/** The height of an hour, as planweek.css draws it. */
const ROW = 48;
/** The rows of the backlog drawn before "Show more". */
const FIRST = 40;
/** Under this width the days stand one under the other, and "Put on…" is the way. */
const NARROW = "(max-width: 900px)";

function useNarrow(): boolean {
  const query = () => { try { return window.matchMedia(NARROW); } catch { return null; } };
  const [narrow, setNarrow] = useState(() => query()?.matches ?? false);
  useEffect(() => {
    const q = query(), on = () => setNarrow(q?.matches ?? false);
    q?.addEventListener?.("change", on);
    return () => q?.removeEventListener?.("change", on);
  }, []);
  return narrow;
}
const key = (held: Held) => ("item" in held ? `item ${held.item.id}` : `hour ${held.hour.id}`);

export function PlanWeek({ loaded, days, today, now, ahead, turn, onBack, events, lookedAt, hours, backlog, act, workingOn, changes, undoAll, toBacklog, onClose }: {
  /** Whether the hours and the backlog have been read. */ loaded: boolean;
  days: WeekDay[]; today: string; now: Date; ahead: number; turn: (weeks: number) => void; onBack: () => void;
  events: readonly DayEvent[]; lookedAt: number; hours: Row[]; backlog: Row[]; act: Act; /** The hour being worked on, by its id. */ workingOn?: string;
  /** How many changes were made here since it opened, and the way to take all of them back. */ changes: number; undoAll: () => void;
  toBacklog: () => void; onClose: () => void;
}) {
  const narrow = useNarrow(), { of: projectOf } = useProjects(), box = useRef<HTMLDivElement>(null);
  /** What is on its way: dragged, or carried with the arrow keys. */
  const [held, setHeld] = useState<(Held & { keys?: true }) | null>(null), [at, setAt] = useState<{ date: string; minutes: number | null } | null>(null);
  const [open, setOpen] = useState(""), [saving, setSaving] = useState(false), [trouble, setTrouble] = useState<{ again: () => void } | null>(null);
  const [order, setOrder] = useState<Order>("Date"), [by, setBy] = useState<Grouping>("Nothing"), [query, setQuery] = useState(""), [most, setMost] = useState(FIRST), [allClock, setAllClock] = useState(false);
  const known = useWorkingDay(days[0]?.date ?? today, lookedAt, days[6]?.date ?? today);

  // The keyboard goes with the person to this page: what opened it is gone, or stands in another section.
  useEffect(() => { if (!box.current?.contains(document.activeElement)) box.current?.querySelector<HTMLElement>("button")?.focus(); }, []);
  const around: Around = { hours, events, now }, weekEnd = days[6]?.date ?? today, over = weekEnd < today;
  const drawn = days.map(d => { const busy = eventsOn(events, d.date), work = workOn(known, d.date); return { day: d, busy, work, full: fullness(d.date, hours, busy, work, now), clash: clashes(d, busy) }; });
  const span = clockSpan(days, drawn.map(d => d.work), allClock), rows = (span.to - span.from) / HOUR;
  const waiting = useMemo(() => waitingOf(backlog, hours), [backlog, hours]);
  const toPlan = waiting.filter(w => w.left > 0), onPlan = waiting.filter(w => w.left === 0);
  const found = inOrder(toPlan.filter(w => matchesQuery(w.item, query)), order), groups = inGroups(found.slice(0, most), by, today, weekEnd, item => projectOf(item)?.name ?? "");
  const free = drawn.reduce((n, d) => n + d.full.free, 0), left = toPlan.reduce((n, w) => n + w.left, 0), clashing = drawn.reduce((n, d) => n + (d.day.date >= today ? d.clash.size : 0), 0);

  const lands = held && at ? landing(held, at.date, at.minutes, around) : null;
  const drop = () => { setHeld(null); setAt(null); };
  const place = (h: string) => [...box.current?.querySelectorAll<HTMLElement>("[data-pick]") ?? []].find(b => b.dataset.pick === h);
  /** Saves it. What did not work stays where it was, with a way to try again. */
  const send = async (action: string, input: object, note: string, then: () => HTMLElement | null | undefined) => {
    if (saving) return;
    setSaving(true); setTrouble(null);
    const done = await act(action, input, note);
    setSaving(false);
    if (done) { setOpen(""); focusSoon(() => then() ?? box.current?.querySelector<HTMLElement>("[data-pick]") ?? box.current?.querySelector<HTMLElement>("button")); }
    else setTrouble({ again: () => void send(action, input, note, then) });
  };
  const putDown = (what: Held, to: Landing, count = 1) => {
    const name = `“${heldName(what)}”`, there = () => place(key(what));
    if ("item" in what) {
      const places: Place[] = count > 1 ? placesFrom(to, count, around) : [{ date: to.date, startTime: to.startTime }], rest = (waiting.find(w => w.item.id === what.item.id)?.left ?? 1) - places.length;
      return send("week.arrange", { put: places.map(p => ({ item: what.item.id, ...p })), anyway: true }, `Planned ${places.length > 1 ? `${hoursWord(places.length)} of ${name}` : name} for ${dayInWords(to.date, today)} at ${clockWord(to.startTime)}${rest > 0 ? `. ${hoursWord(rest)} still to plan` : ""}`, there);
    }
    const h = what.hour, move = [{ hour: h.id, date: to.date, startTime: to.startTime, expectedUpdatedAt: h.updatedAt }, ...(to.swap ? [{ hour: to.swap.id, date: h.date, startTime: h.startTime, expectedUpdatedAt: to.swap.updatedAt }] : [])];
    return send("week.arrange", { move, anyway: true }, to.swap ? `${name} and “${String(to.swap.intention)}” changed places` : `Moved ${name} to ${dayInWords(to.date, today)} at ${clockWord(to.startTime)}`, there);
  };
  const itemOf = (h: Row) => backlog.find(b => b.id === h.backlogId && b.status === "open");
  const takeOff = (h: Row) => send("hour.delete", { id: h.id, expectedUpdatedAt: h.updatedAt }, itemOf(h) ? `“${String(h.intention)}” is back on the backlog` : `Removed “${String(h.intention)}”`, () => itemOf(h) && place(`item ${String(h.backlogId)}`));

  /** Picks something up with the keyboard: an hour from where it stands, an item at the first free hour of the week. */
  const pickUp = (what: Held) => {
    setOpen(""); setTrouble(null);
    const own = "hour" in what && String(what.hour.date) >= today ? { date: String(what.hour.date), minutes: toMinutes(what.hour.startTime) } : null;
    const first = own ? null : days.filter(d => d.date >= today).map(d => landing(what, d.date, null, around)).find(l => l !== null);
    const start = own ?? (first ? { date: first.date, minutes: toMinutes(first.startTime) } : null);
    if (start) { setHeld({ ...what, keys: true }); setAt(start); }
  };
  const step = (dayStep: number, hourStep: number) => setAt(was => {
    if (!was) return was;
    const list = days.map(d => d.date).filter(d => d >= today), i = Math.min(list.length - 1, Math.max(0, list.indexOf(was.date) + dayStep)), m = Math.floor((was.minutes ?? span.from) / HOUR) * HOUR + hourStep * HOUR;
    return { date: list[i] ?? was.date, minutes: Math.min(DAY - HOUR, Math.max(0, m)) };
  });
  const heldAt = (target: EventTarget | null): Held | null => {
    const pick = target instanceof Element ? target.closest<HTMLElement>("[data-pick]")?.dataset.pick : undefined, id = pick?.slice(5);
    if (pick?.startsWith("item ")) { const item = backlog.find(b => b.id === id); return item ? { item } : null; }
    const hour = pick ? hours.find(h => h.id === id) : undefined;
    return hour && canMove(hour) ? { hour } : null;
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    if (held?.keys) {
      const by = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
      if (by) { e.preventDefault(); step(by[0] ?? 0, by[1] ?? 0); }
      else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (lands) { void putDown(held, lands); drop(); } else if ("hour" in held && at?.date === held.hour.date) drop(); }
      else if (e.key === "Escape") { e.preventDefault(); drop(); }
      return;
    }
    if (e.key === "Escape") { e.preventDefault(); if (open) { const was = open; setOpen(""); focusSoon(() => place(was)); } else if (query && e.target instanceof HTMLInputElement) setQuery(""); else onClose(); return; }
    if (e.key === " " && !narrow) { const what = heldAt(e.target); if (what) { e.preventDefault(); pickUp(what); } }
  };
  // The week can be turned while something is open or carried: what belongs to the week left goes with it.
  const turned = (weeks: number) => { drop(); if (open.startsWith("hour ")) setOpen(""); turn(weeks); };
  const drag = {
    start: (what: Held, e: DragEvent) => { e.dataTransfer?.setData("text/plain", heldName(what)); if (e.dataTransfer) e.dataTransfer.effectAllowed = "move"; setOpen(""); setTrouble(null); setAt(null); setHeld(what); },
    end: drop,
  };
  const over_ = (e: DragEvent, date: string, minutes: number | null) => {
    if (!held || held.keys) return;
    if (at?.date !== date || at.minutes !== minutes) setAt({ date, minutes });
    if (landing(held, date, minutes, around)) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "move"; }
  };
  const letGo = (e: DragEvent) => { e.preventDefault(); if (held && lands) void putDown(held, lands); drop(); };
  const under = (e: DragEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return Math.min(span.to - HOUR, Math.max(span.from, span.from + Math.floor((e.clientY - r.top) / ROW) * HOUR)); };
  const goesBack = held && "hour" in held && !held.keys && canMove(held.hour) && itemOf(held.hour) ? held.hour : null;

  const form = (what: Held, w?: Waiting) => <PutOn key={key(what)} what={what} left={w?.left ?? 1} days={drawn.map(d => ({ date: d.day.date, full: d.full }))} span={span} around={around} today={today} saving={saving}
    onPut={(to, count) => void putDown(what, to, count)} onCancel={() => { setOpen(""); focusSoon(() => place(key(what))); }}
    {...("hour" in what ? { onRemove: () => void takeOff(what.hour), back: !!itemOf(what.hour), clash: drawn.find(d => d.day.date === what.hour.date)?.clash.get(what.hour.id) ?? "" } : {})}/>;
  const openHour = open.startsWith("hour ") ? hours.find(h => `hour ${h.id}` === open && h.status === "planned") : undefined;
  const carried = held?.keys ? `${heldName(held)}. ${lands ? landingWords(lands, today) : at && "hour" in held && held.hour.date === at.date ? "Where it is now" : "It cannot go there"}.` : "";
  const toggle = (k: string) => { if (held) return; setTrouble(null); setOpen(was => (was === k ? "" : k)); };

  // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys carry what a button in here picked up, and Escape goes back; the arrow in the heading does the same.
  return <div ref={box} class={`pw${narrow ? " is-narrow" : ""}${saving ? " is-saving" : ""}`} onKeyDown={onKey} onKeyUp={e => { if (e.key === " " && held?.keys) e.preventDefault(); }} onFocusOut={() => { if (held?.keys) drop(); }}>
    <div class="pw-top"><Button size="sm" kind="ghost" icon="left" onClick={onClose}>Back to Today</Button></div>
    <div class="pw-head"><WeekNav days={days} today={today} ahead={ahead} turn={turned} onBack={onBack}/>
      <span class="pw-acts">{changes > 1 && <Button size="sm" icon="undo" onClick={undoAll} disabled={saving}>Undo all {changes} changes</Button>}
        {!narrow && <MoreMenu label="More for this week" items={[{ label: allClock ? "Show working hours only" : "Show early and late hours", onSelect: () => setAllClock(!allClock) }]}/>}</span></div>
    <p class="pw-says" role="status">{loaded ? weekSays(left, free, over, clashing) : "Reading your week…"} {loaded && !over && free === 0 && <Button size="sm" onClick={() => turned(1)}>Look at the week after</Button>}</p>
    <p class="sr-only" role="status" aria-live="assertive">{carried}</p>
    {trouble && <div class="pw-trouble"><p>This could not be saved, so nothing moved.</p><Button size="sm" onClick={trouble.again}>Try again</Button></div>}
    <div class="pw-cols">
      <section class={`pw-side${goesBack ? " can-land" : ""}`} aria-label="Backlog"
        onDragOver={e => { if (goesBack) { e.preventDefault(); if (at) setAt(null); } }} onDrop={e => { if (!goesBack) return; e.preventDefault(); void takeOff(goesBack); drop(); }}>
        {openHour && !narrow && <div class="pw-open">{form({ hour: openHour })}</div>}
        <h3>Backlog</h3>
        {goesBack && <p class="pw-back">Let go here to put it back on the backlog</p>}
        {loaded && waiting.length === 0 ? <Empty icon="list" title="Nothing on the backlog" sub="Write down what you want to do, and put it on a day from here."/>
          : loaded && <ItemList groups={groups} onPlan={onPlan} found={found.length} waiting={toPlan.length} today={today} most={most} onMore={() => setMost(most + FIRST)} open={open} toggle={toggle} form={form} held={held && key(held)} drag={narrow || over ? null : drag}
            query={query} setQuery={setQuery} order={order} orders={ORDERS} setOrder={setOrder} by={by} groupings={GROUPS} setBy={setBy} canPlan={!over}
            onComplete={item => void send("backlog.complete", { id: item.id }, `Completed “${String(item.title)}”`, () => null)}/>}
        {loaded && waiting.length === 0 && <Button size="sm" onClick={toBacklog}>Go to the backlog</Button>}
      </section>
      {narrow ? <div class="pw-list">{drawn.map(d => <NarrowDay key={d.day.date} {...d} workingOn={workingOn} today={today} open={open} toggle={toggle} form={form}/>)}</div>
        : <div class="pw-week">
          <div class="pw-grid" style={{ "--pw-rows": rows }}>
            <div class="pw-clock" aria-hidden="true">{Array.from({ length: rows }, (_, i) => <span key={i}>{clockWord(toTime(span.from + i * HOUR)).replace(/:00/, "")}</span>)}</div>
            {drawn.map(({ day, busy, full, clash }) => {
              const mine = lands?.date === day.date ? lands : null, ghost = mine && toMinutes(mine.startTime), lane = lanes(day.hours), past = day.date < today ? span.to : day.date === today ? minutesOf(now) : 0;
              const top = (m: number) => `${((m - span.from) / HOUR) * ROW}px`, can = held && !held.keys && day.date >= today;
              return <section key={day.date} class={`pw-day${day.date === today ? " is-today" : ""}${day.date < today ? " is-over" : ""}`} aria-label={dayWord(day.date, today)}>
                {/* biome-ignore lint/a11y/noStaticElementInteractions: only a place to drop on; "Put on…" does the same. */}
                <div class={`pw-dayhead${can ? " can-land" : ""}${mine && at?.minutes === null ? " is-target" : ""}`} onDragOver={e => over_(e, day.date, null)} onDrop={letGo}><DayHead date={day.date} today={today} full={full}/></div>
                {/* biome-ignore lint/a11y/noStaticElementInteractions: likewise. */}
                <div class={`pw-col${can ? " can-land" : ""}`} onDragOver={e => over_(e, day.date, under(e))} onDrop={letGo}>
                  {past > span.from && <div class="pw-past" style={{ height: top(Math.min(past, span.to)) }}/>}
                  {busy.filter(e => e.end > span.from && e.start < span.to).map(e => <EventBlock key={`${e.start} ${e.title}`} event={e} under={day.hours.some(h => { const m = toMinutes(h.startTime); return m !== null && m <= Math.max(e.start, span.from) && m + HOUR > Math.max(e.start, span.from); })} top={top(Math.max(e.start, span.from))} height={((Math.min(e.end, span.to) - Math.max(e.start, span.from)) / HOUR) * ROW}/>)}
                  {day.hours.map(h => { const m = toMinutes(h.startTime), l = lane.get(h.id); return m === null || !l ? null : <HourBlock key={h.id} hour={h} now={h.id === workingOn} clash={clash.get(h.id) ?? ""} open={open === `hour ${h.id}`} toggle={toggle} held={held !== null && key(held) === `hour ${h.id}`} swaps={mine?.swap?.id === h.id} drag={drag}
                    style={{ top: top(m), insetInlineStart: `${(l.lane / l.of) * 100}%`, width: `calc(${100 / l.of}% - 2px)` }}/>; })}
                  {ghost !== null && ghost !== undefined && mine && <div class={`pw-ghost${mine.swap ? " is-swap" : ""}`} style={{ top: top(ghost) }} aria-hidden="true"><b>{clockWord(mine.startTime)}</b>{mine.swap ? "Change places" : held && heldName(held)}</div>}
                </div>
              </section>;
            })}
          </div>
          {!over && loaded && <p class="pw-how">Drag to an hour or onto a day. On the keyboard, <kbd>Space</kbd> picks it up, the arrow keys move it, <kbd>Enter</kbd> puts it down and <kbd>Esc</kbd> leaves it where it was.</p>}
        </div>}
    </div>
  </div>;
}

/** A day's name and how full it is: the bar is the time worked, with the hours of the plan and then what Schedule takes. */
function DayHead({ date, today, full }: { date: string; today: string; full: Fullness }) {
  const whole = Math.max(full.work, full.hours * HOUR + full.events, HOUR), part = (min: number) => `${(min / whole) * 100}%`, d = new Date(`${date}T12:00:00`);
  return <><h3><span class="pw-wd">{d.toLocaleDateString(undefined, { weekday: "short" })}</span> <span class="pw-num">{d.getDate()}</span></h3>
    <div class="pw-meter" title={fullWords(full)} aria-hidden="true"><i class="is-hours" style={{ width: part(full.hours * HOUR) }}/><i class="is-events" style={{ width: part(full.events) }}/></div>
    <p class={`pw-free${!full.over && full.free === 0 && full.work > 0 ? " is-full" : ""}`}><span aria-hidden="true">{freeShort(full)}</span><span class="sr-only">{date === today ? "Today. " : ""}{fullWords(full)}</span></p></>;
}
const EventBlock = ({ event, under, top, height }: { event: Busy; /** An hour lies over its start, so its name stands at its end. */ under: boolean; top: string; height: number }) => <div class={`pw-event${under ? " is-under" : ""}`} title={`${eventName(event)}, ${spanWords(event.start, event.end)}`} style={{ top, height: `${Math.max(height, 12)}px` }}><span class="sr-only">On your schedule: </span>{height >= 22 && <span>{eventName(event)}</span>}{height < 22 && <span class="sr-only">{eventName(event)}</span>}</div>;

function HourBlock({ hour: h, now, clash, open, toggle, held, swaps, drag, style }: { hour: Row; /** It is being worked on. */ now: boolean; /** What it runs into. */ clash: string; open: boolean; toggle: (key: string) => void; held: boolean; swaps: boolean; drag: { start: (what: Held, e: DragEvent) => void; end: () => void }; style: Record<string, string> }) {
  const name = String(h.intention), closed = h.status === "completed", can = canMove(h);
  const inner = <>{(closed || clash) && <Icon name={closed ? "check" : "warn"} size={12}/>}<span class="pw-hname">{now && <b class="pw-now">Now </b>}{name}</span><span class="sr-only">, {clockWord(h.startTime)}{closed ? ", closed" : ""}{clash ? `, clashes with ${clash}` : ""}</span></>;
  const cls = `pw-hour${style.width.startsWith("calc(100%") ? "" : " is-half"}${closed ? " is-done" : ""}${now ? " is-now" : ""}${clash && !closed ? " is-clash" : ""}${held ? " is-held" : ""}${swaps ? " is-swap" : ""}`, title = `${name}, ${clockWord(h.startTime)}${now ? ". You are working on it now" : ""}${clash ? `. Clashes with ${clash}` : ""}`;
  return can ? <button type="button" class={cls} style={style} title={title} data-cat={colourOf(h.category)} data-pick={`hour ${h.id}`} aria-expanded={open} draggable onDragStart={e => drag.start({ hour: h }, e)} onDragEnd={drag.end} onClick={() => toggle(`hour ${h.id}`)}>{inner}</button>
    : <div class={cls} style={style} title={title} data-cat={colourOf(h.category)}>{inner}</div>;
}

function NarrowDay({ day, workingOn, busy, full, clash, today, open, toggle, form }: { day: WeekDay; workingOn?: string; busy: Busy[]; full: Fullness; clash: Map<string, string>; today: string; open: string; toggle: (key: string) => void; form: (what: Held) => preact.ComponentChildren }) {
  if (day.date < today && !day.hours.length) return null;
  const lines = [...day.hours.map(h => ({ at: toMinutes(h.startTime) ?? DAY, hour: h })), ...busy.map(event => ({ at: event.start, event }))].sort((a, b) => a.at - b.at);
  return <section class={`pw-nday${day.date === today ? " is-today" : ""}`} aria-label={dayWord(day.date, today)}><div class="pw-dayhead"><DayHead date={day.date} today={today} full={full}/></div>
    {lines.length > 0 && <ul>{lines.map(l => {
      if ("event" in l) return <li key={`${l.at} ${l.event.title}`} class="pw-nevent"><span class="pw-ntime">{clockWord(toTime(l.event.start))}</span>{eventName(l.event)}</li>;
      const h = l.hour, k = `hour ${h.id}`, why = clash.get(h.id), words = <><span class="pw-ntime">{clockWord(h.startTime)}</span><i class="pw-dot" data-cat={colourOf(h.category)} aria-hidden="true"/><span class="pw-nname">{String(h.intention)}{h.id === workingOn && <span class="pw-nnow">Working on it now</span>}{why && <span class="pw-nclash">Clashes with {why}</span>}</span></>;
      return <li key={h.id}>{canMove(h) ? <button type="button" class="pw-nhour" data-pick={k} aria-expanded={open === k} onClick={() => toggle(k)}>{words}<span class="pw-nact">Move</span></button> : <div class="pw-nhour is-done">{words}{h.status === "completed" && <span class="pw-nact">Closed</span>}</div>}
        {open === k && form({ hour: h })}</li>;
    })}</ul>}</section>;
}
