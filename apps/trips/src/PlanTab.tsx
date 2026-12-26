// The plan, a part for each day. A trip that is on opens at today: the days before it are folded away above.
import { Button, Disclosure, IconButton, ListRow, MenuItem, MenuSep, Pill, Popover, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { parsePlanLine, plural } from "./core";
import { addDays, dateText, dayName, dayTitle } from "./days";
import { DatesPart } from "./DatesPart";
import { ToSchedule } from "./dialogs";
import { ItemForm } from "./ItemForm";
import { newsText, type Pages } from "./PagePart";
import { AddedBy, AddSection, dots, TypeIcon, useTicks, type Ticks } from "./parts";
import { forText, itemEvent, sitText, type Day, type Entry, type TripEvent } from "./plan";
import { useRowStops } from "@mini/kit/src/rowStops";
import { useSchedule } from "./schedule";
import { attempt, moveRows, sitOut, trips, under, type Desk } from "./shared";
import { useSteady, useWants, Wants } from "./Wants";
import { TodoPart } from "./TodoPart";
import type { TripOut } from "./worker";

const MENU = 260;
/** How a typed line is taken: the time apart from the words. Nothing while it has none, or is too long to be read. */
const readPlan = (typed: string): string => { if (!typed.trim()) return ""; try { const { time, text } = parsePlanLine(typed); return time ? `${time}, ${text}` : ""; } catch { return ""; } };
type Menu = { x: number; y: number; id: string; days: boolean };

/** A stay stands on the plan twice, when it starts and when it ends; anything else keeps its name when it goes to another day. */
const flipOf = (e: Entry): string => (e.kind === "booking" ? `${e.id} ${e.what ?? ""}` : e.id);

function EntryRow({ entry, timed, date, news, wanted, onOpen, onMenu, onShift, onJoin }: { entry: Entry; /** For an idea of a shared trip. */ wanted?: { wants?: Ticks<Entry> }; /** Keeps the place for a time. */ timed: boolean; /** For one outside the trip's days. */ date?: string; /** What the page of a booking says now, until the person has seen it. */ news?: string; /** Left out where the plan can only be read, with `onMenu` and `onShift`. */ onOpen?: () => void; onMenu?: (e: MouseEvent, days: boolean) => void; onShift?: (by: 1 | -1) => void; /** Only for what the person sits out. */ onJoin?: () => void }) {
  const booked = entry.kind === "booking", by = entry.addedBy && <AddedBy name={entry.addedBy} />;
  const join = onJoin && <span data-col="join"><Button size="sm" label={`Join again: ${entry.text}`} onClick={onJoin}>Join again</Button></span>;
  const facts = [date, news, ...(booked ? [entry.open ? "Not booked yet" : "Booking", entry.what, forText(entry), entry.code && `Code ${entry.code}`] : [wanted && entry.addedBy && `Added by ${entry.addedBy}`, sitText(entry), entry.note])];
  return (
    <li data-id={entry.id} data-flip-key={flipOf(entry)} data-out={entry.iSitOut ? "" : undefined}>
      <ListRow size="lg" wrap data-col="open" title={entry.text} onClick={onOpen}
        lead={timed && <span class="tr-time num">{entry.time ?? ""}</span>} sub={facts.some(Boolean) ? <span class="tr-lines">{dots(...facts)}</span> : undefined}
        aria-keyshortcuts={booked || !onShift ? undefined : "Alt+ArrowUp Alt+ArrowDown"}
        onKeyDown={(e) => { if (!booked && onShift && e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); onShift(e.key === "ArrowUp" ? -1 : 1); } }}
        actions={booked ? <span class="tr-kind"><TypeIcon type={entry.type} /></span>
          : wanted && !onMenu ? <Wants entry={entry} />
          : !onMenu ? by
          : date ? <span class="tr-menu">{join}<span data-col="menu"><Button size="sm" haspopup="menu" label={`Move ${entry.text} to another day`} onClick={(e) => onMenu(e, true)}>Move to…</Button></span></span>
          : <span class="tr-menu">{wanted ? <Wants entry={entry} {...wanted} /> : by}{join}<span data-col="menu"><IconButton icon="more" label={`More for ${entry.text}`} haspopup="menu" onClick={(e) => onMenu(e, false)} /></span></span>} />
    </li>
  );
}

export function PlanTab({ data, desk, pages, toDo, onToDo, onBooking, onDates }: { data: TripOut; desk: Desk; pages: Pages; /** The trip's menu asks for the list of what to do before it. */ toDo: boolean; /** It is there now. */ onToDo: () => void; onBooking: (id: string) => void; onDates: () => void }) {
  const { trip, days, outside, today } = data, { fixed } = desk, ideas = useSteady(data.ideas), wants = useWants(data, desk);
  const sits = useTicks(data, desk, (e: Entry) => !!e.iSitOut, async (e, on) => {
    await sitOut(trip.id, e.id, on);
    if (on) desk.tell(`You sit this out: ${e.text}`, undefined, "Your reminders leave it out. The others still have it."); else desk.tell(`You join again: ${e.text}`);
  });
  const [menu, setMenu] = useState<Menu | null>(null);
  const plans = useSchedule(), [event, setEvent] = useState<TripEvent | null>(null);
  const [editing, setEditing] = useState<Entry | null>(null), all = [...days.flatMap((d) => d.entries), ...outside, ...ideas];
  const box = useRef<HTMLDivElement>(null);
  useKeepFocus(box);
  useRowStops(box);
  useListMotion(box, [...(data.todo ?? []).map((t) => t.id), ...all.map(flipOf)]);
  // Once it is there it stays while this is on screen, so that nothing goes away with the last thing on it.
  const listed = useRef(false);
  if (toDo || data.todo) listed.current = true;
  /** Something moved to another day takes the keyboard with it. */
  const moved = useRef<string | null>(null);
  useEffect(() => {
    const id = moved.current;
    moved.current = null;
    if (id) box.current?.querySelector<HTMLElement>(`li[data-id="${CSS.escape(id)}"] button`)?.focus();
  }, [data]);

  const add = (day?: string) => async (text: string) => { await trips.call("trips.plan.add.v1", { trip: trip.id, text, ...(day ? { day } : {}) }); await desk.reload(); };
  const move = (e: Entry, day: string) => attempt(desk, async () => {
    const r = await trips.call("trips.plan.update.v1", { trip: trip.id, item: e.id, day });
    moved.current = e.id;
    await desk.reload();
    desk.tell(day ? `Moved to ${dayTitle(day)}: ${e.text}` : `Moved to Ideas: ${e.text}`, r.undo);
  });
  const remove = (e: Entry) => attempt(desk, async () => {
    const r = await trips.call("trips.remove.v1", { trip: trip.id, items: [e.id] });
    await desk.reload();
    desk.tell(`Deleted: ${e.text}`, r.undo);
  });
  const inTrip = (day: string) => days.some((d) => d.day === day);
  /** The day before or after, among the trip's days; an idea goes to the first one. */
  const beside = (e: Entry, by: 1 | -1): string | undefined => {
    const to = e.day ? addDays(e.day, by) : by === 1 ? days[0]?.day : undefined;
    return to && inTrip(to) ? to : undefined;
  };
  /** With a press that is still on its way. */
  const asPressed = (e: Entry): Entry => (e.kind === "booking" || sits.on(e) === !!e.iSitOut ? e : { ...e, iSitOut: e.iSitOut ? undefined : true });
  /** For whoever goes, until the day is over. */
  const maySit = (e: Entry) => e.kind === "item" && !fixed && !!trip.shared?.iGo && !!e.day && e.day >= today;
  const list = (entries: readonly Entry[], dated = false) => entries.length > 0 && (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ul role="list" class="tr-card mini-home-list" onKeyDown={moveRows}>
      {entries.map(asPressed).map((e) => <EntryRow key={`${e.id} ${e.day} ${e.what}`} entry={e} timed={entries !== ideas || ideas.some((i) => i.time)} date={dated && e.day ? dateText(e.day, today) : undefined} news={e.kind === "booking" && (e.day ?? "") >= today ? newsText(pages.of(e.id)?.news) : undefined}
        wanted={entries === ideas && trip.shared ? (fixed ? {} : { wants }) : undefined}
        onOpen={e.kind === "booking" ? () => onBooking(e.id) : fixed ? undefined : () => setEditing(e)} onMenu={fixed ? undefined : (ev, picking) => setMenu({ ...under(ev, MENU), id: e.id, days: picking })}
        onShift={fixed ? undefined : (by) => { const to = beside(e, by); if (to) void move(e, to); }} onJoin={e.iSitOut && maySit(e) ? () => sits.tick(e, false) : undefined} />)}
    </ul>
  );
  const part = (d: Day) => (
    <AddSection key={d.day} title={d.title} spoken={dayName(d.day)} add={`Add to ${dayName(d.day)}`} placeholder="09:30 train to Pisa" reads={readPlan} keep={`${trip.id} ${d.day}`} onAdd={fixed ? undefined : add(d.day)}
      aside={d.today ? <Pill>Today</Pill> : <span class="tr-aside">Day {d.number}</span>}>{list(d.entries)}</AddSection>
  );

  const on = trip.status === "now", before = on ? days.filter((d) => d.past) : [];
  const ask = (run: () => void) => () => { setMenu(null); run(); };
  // As it is now: a teammate may have changed it since the menu opened.
  const at = menu ? all.find((e) => e.kind === "item" && e.id === menu.id) : undefined, timed = plans && at && !sits.on(at) && (at.day ?? "") >= today ? itemEvent(at) : null, next = at && beside(at, 1), back = at?.day ? beside(at, -1) : undefined;
  return (
    <div ref={box} class="tr-parts">
      {trip.note && <p class="tr-note">{trip.note}</p>}
      {listed.current && <TodoPart data={data} desk={desk} asked={toDo} onAsked={onToDo} />}
      {trip.shared && !trip.from && <DatesPart data={data} desk={desk} onDates={onDates} />}
      {!trip.shared && !days.length && !fixed && <p class="tr-tip">Add the dates to plan day by day. <Button size="sm" haspopup="dialog" onClick={onDates}>Set the dates</Button></p>}
      {!fixed && days.length > 0 && !ideas.length && !outside.length && days.every((d) => !d.entries.length) && <p class="tr-tip">Press Add beside a day and type what you do, with its time if it has one.</p>}
      {before.length > 0 && <Disclosure title={plural(before.length, "earlier day")}><div class="tr-parts">{before.map(part)}</div></Disclosure>}
      {days.filter((d) => !before.includes(d)).map(part)}
      {outside.length > 0 && (
        <section class="tr-part" aria-label={days.length ? "Outside these dates" : "On their own dates"}>
          <header class="tr-part-head"><h2>{days.length ? "Outside these dates" : "On their own dates"}</h2></header>
          {list(outside, true)}
        </section>
      )}
      <AddSection title="Ideas" aside={<span class="tr-aside">{trip.shared && !fixed && ideas.length > 0 ? "Star what you want to do" : "Without a day"}</span>} add="Add an idea" placeholder="A walk on the city walls" keep={`${trip.id} ideas`} onAdd={fixed ? undefined : add()}>{list(ideas)}</AddSection>

      {menu && at && (menu.days ? (
        <Popover x={menu.x} y={menu.y} width={MENU} label={`Move ${at.text} to`} onClose={() => setMenu(null)}>
          {days.filter((d) => d.day !== at.day).map((d) => <MenuItem key={d.day} sub={`Day ${d.number}`} onClick={ask(() => void move(at, d.day))}>{d.title}</MenuItem>)}
          {at.day && <MenuItem key="ideas" onClick={ask(() => void move(at, ""))}>Ideas</MenuItem>}
        </Popover>
      ) : (
        <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${at.text}`} onClose={() => setMenu(null)}>
          <MenuItem icon="edit" onClick={ask(() => setEditing(at))}>Edit…</MenuItem>
          {timed && <MenuItem icon="cal" onClick={ask(() => setEvent(timed))}>Add to Schedule…</MenuItem>}
          {maySit(at) && !sits.on(at) && <MenuItem icon="x" onClick={ask(() => sits.tick(at, true))}>Sit this out</MenuItem>}
          <MenuSep />
          {next && <MenuItem icon="down" shortcut="Alt+Down" onClick={ask(() => void move(at, next))}>{`Move to ${dayTitle(next)}`}</MenuItem>}
          {back && <MenuItem icon="up" shortcut="Alt+Up" onClick={ask(() => void move(at, back))}>{`Move to ${dayTitle(back)}`}</MenuItem>}
          {days.length > 1 && <MenuItem icon="move" onClick={() => setMenu({ ...menu, days: true })}>Move to another day…</MenuItem>}
          {at.day && <MenuItem icon="star" onClick={ask(() => void move(at, ""))}>Move to Ideas</MenuItem>}
          <MenuSep />
          <MenuItem icon="trash" danger onClick={ask(() => void remove(at))}>Delete</MenuItem>
        </Popover>
      ))}
      {event && <ToSchedule event={event} onClose={() => setEvent(null)} onAdded={(see) => { setEvent(null); desk.tell(`Added to Schedule: ${event.title}`, undefined, undefined, see); }} />}
      {editing && <ItemForm entry={editing} days={days} today={today} onClose={() => setEditing(null)} onSave={async (fields) => {
        const r = await trips.call("trips.plan.update.v1", { trip: trip.id, item: editing.id, ...fields }, trips.reading(`p.${editing.id}`, editing));
        setEditing(null);
        await desk.reload();
        desk.tell(`Saved: ${r.item.text}`, r.undo);
      }} />}
    </div>
  );
}
