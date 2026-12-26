// The usual days: a page of Today with the days kept under a name, and the hours that repeat. From here one is laid on other days,
// changed, copied, put in order or deleted. TodayView opens it and holds the plan.
import { Button, ErrorNote, IconButton, Icon, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Act, Row } from "../core";
import { DAY_ROWS } from "../dayHours";
import type { Links } from "../day/onSchedule";
import { focusSoon } from "../focusSoon";
import { MoreMenu, type MoreItem } from "../MoreMenu";
import { addDays, clockWord, dayInWords } from "../planTimes";
import { firstWeekday } from "../weekPlan";
import { LayDays } from "./LayDays";
import { dayWords, hoursWord, type Repeat, slotOf, stillToCome, type UsualDay, type UsualHour, usualHours, weekdaysWords } from "./model";
import { DayShape } from "./parts";
import { RepeatForm } from "./RepeatForm";
import { UsualDayEdit } from "./UsualDayEdit";
import type { Usual } from "./useUsual";
import "./usual.css";

/** Which of its pages is open. */
export type UsualPlace = { page: "list" } | { page: "edit"; day?: UsualDay; hours?: UsualHour[]; name?: string } | { page: "lay"; id: string; dates: string[] };
/** The lines of a day shown on its card before "and 3 more". */
const LINES = 4;
/** An hour that ended this lately is still listed, so it can be taken up again. */
const ENDED_DAYS = 14;

/** A common day to begin from, when nothing is planned to keep. */
export const commonDay = (): UsualHour[] => usualHours(DAY_ROWS.map((r, i) => ({ startTime: ["09:00", "10:00", "12:00", "14:00", "16:00"][i], intention: r.text, category: r.category })));

export function UsualDays({ place, go, usual, hours, today, now, lookedAt, links, act, onClose, onPlanned }: {
  place: UsualPlace; go: (place: UsualPlace) => void; usual: Usual; hours: Row[]; today: string; now: Date; lookedAt: number; links: Links;
  act: Act; onClose: () => void; /** The hours are on the plan: on to the days they went to. */ onPlanned: (dates: string[]) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null), page = useRef<HTMLDivElement>(null), from = useRef("");
  const lay = place.page === "lay" ? usual.days.find((d) => d.id === place.id) : undefined;
  // One that was deleted elsewhere meanwhile: back to the others.
  useEffect(() => { if (place.page === "lay" && usual.ready && !lay) go({ page: "list" }); }, [place, usual.ready, lay]);
  // The keyboard goes with the page: to its heading, or back to the button that opened the one left.
  useEffect(() => {
    // Its form begins in its own first field.
    if (place.page === "edit") return;
    const back = place.page === "list" && from.current ? page.current?.querySelector<HTMLElement>(`[data-usual="${CSS.escape(from.current)}"] button`) : null;
    (back ?? heading.current)?.focus();
  }, [place.page]);
  const open = (next: UsualPlace, id = "") => { from.current = id; go(next); };
  const back = () => (place.page === "list" ? onClose() : go({ page: "list" }));
  const title = place.page === "edit" ? (place.day ? "Change this usual day" : "New usual day") : lay ? `Use “${lay.name}”` : "Usual days";
  // biome-ignore lint/a11y/noStaticElementInteractions: Escape goes back from anywhere on the page; the arrow in its heading does the same.
  return <div ref={page} class="ud" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && place.page !== "edit") { e.preventDefault(); back(); } }}>
    <div class="ud-head"><IconButton icon="left" label={place.page === "list" ? "Back to Today" : "Back to usual days"} onClick={back}/><h2 ref={heading} tabIndex={-1}>{title}</h2>
      {place.page === "list" && usual.days.length > 0 && <Button size="sm" icon="plus" onClick={() => open({ page: "edit" })}>New usual day</Button>}</div>
    {usual.failed && !usual.ready && <ErrorNote error="Your usual days could not be read. Nothing was changed."/>}
    {usual.failed && !usual.ready && <Button size="sm" onClick={usual.again}>Try again</Button>}
    {place.page === "edit" ? <UsualDayEdit key={place.day?.id ?? "new"} day={place.day} hours={place.hours} name={place.name} days={usual.days} act={act} onDone={() => { usual.again(); go({ page: "list" }); }} onCancel={() => go({ page: "list" })}/>
      : lay && place.page === "lay" ? <LayDays key={lay.id} day={lay} dates={place.dates} hours={hours} today={today} now={now} lookedAt={lookedAt} links={links} act={act} onPlanned={onPlanned}/>
        : usual.ready && <>
          <Cards usual={usual} hours={hours} today={today} act={act} open={open}/>
          <Repeating usual={usual} hours={hours} today={today} now={now} lookedAt={lookedAt} links={links} act={act}/>
        </>}
  </div>;
}

function Cards({ usual, hours, today, act, open }: { usual: Usual; hours: Row[]; today: string; act: Act; open: (place: UsualPlace, id?: string) => void }) {
  const { days, again } = usual, box = useRef<HTMLUListElement>(null), [held, setHeld] = useState(""), [over, setOver] = useState("");
  useListMotion(box, days.map((d) => d.id));
  const planned = hours.some((h) => h.date === today);
  if (days.length === 0) return <section class="ud-empty">
    <div class="ud-empty-shape"><DayShape hours={commonDay()}/></div>
    <h3>Keep a day you would plan again</h3>
    <p>Give it a name, such as “Workday”. Then put all its hours on any day with one press.</p>
    <div class="ud-empty-acts">
      {planned && <button type="button" class="primary" onClick={() => open({ page: "edit", ...todayOf(hours, today) })}>Start from today’s hours</button>}
      <button type="button" class={planned ? undefined : "primary"} onClick={() => open({ page: "edit", hours: commonDay(), name: "Workday" })}>Start from a common day</button>
      <button type="button" onClick={() => open({ page: "edit" })}>Start empty</button>
    </div>
  </section>;
  const moved = async (id: string, to: number) => {
    const ids = days.map((d) => d.id).filter((x) => x !== id), name = days.find((d) => d.id === id)?.name ?? "";
    ids.splice(to, 0, id);
    if (await act("usualday.order", { ids }, `Moved “${name}”`)) { again(); focusSoon(() => box.current?.querySelector<HTMLElement>(`[data-usual="${CSS.escape(id)}"] .ib`)); }
  };
  const copy = async (d: UsualDay) => { if (await act("usualday.save", { copyOf: d.id }, `Copied “${d.name}”`)) again(); };
  const remove = async (d: UsualDay, at: number) => {
    if (!await act("usualday.delete", { id: d.id }, `Deleted “${d.name}”. Hours it planned stay`)) return;
    again();
    focusSoon(() => { const left = box.current?.querySelectorAll<HTMLElement>("[data-usual] button.ud-use"); return left?.[Math.min(at, left.length - 1)] ?? document.querySelector<HTMLElement>(".ud-head h2"); });
  };
  const items = (d: UsualDay, at: number): MoreItem[] => [
    { label: "Edit", onSelect: () => open({ page: "edit", day: d }, d.id) },
    { label: "Make a copy", onSelect: () => void copy(d) },
    ...(at > 0 ? [{ label: "Move earlier", onSelect: () => void moved(d.id, at - 1) }] : []),
    ...(at < days.length - 1 ? [{ label: "Move later", onSelect: () => void moved(d.id, at + 1) }] : []),
    { label: "Delete", danger: true, onSelect: () => void remove(d, at) },
  ];
  // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
  return <ul ref={box} class="ud-grid" role="list">{days.map((d, at) => <li key={d.id} data-usual={d.id} data-flip-key={d.id} class={`ud-card${held === d.id ? " is-held" : ""}${over === d.id && held && held !== d.id ? " is-over" : ""}`} draggable={days.length > 1}
    onDragStart={(e) => { e.dataTransfer?.setData("text/plain", d.name); if (e.dataTransfer) e.dataTransfer.effectAllowed = "move"; setHeld(d.id); }}
    onDragEnd={() => { setHeld(""); setOver(""); }}
    onDragOver={(e) => { if (!held || held === d.id) return; e.preventDefault(); setOver(d.id); }}
    onDragLeave={(e) => { if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setOver((x) => (x === d.id ? "" : x)); }}
    onDrop={(e) => { if (!held || held === d.id) return; e.preventDefault(); const id = held; setHeld(""); setOver(""); void moved(id, at); }}>
    <div class="ud-card-top"><h3 dir="auto">{d.name}</h3><MoreMenu label={`More for ${d.name}`} items={items(d, at)}/></div>
    <p class="ud-sum">{dayWords(d.hours)}</p>
    <DayShape hours={d.hours}/>
    <ol class="ud-lines">{d.hours.slice(0, d.hours.length === LINES + 1 ? LINES + 1 : LINES).map((h) => <li key={h.id}><span class="time">{clockWord(h.startTime)}</span><span class="ud-words" dir="auto">{h.intention}</span></li>)}
      {d.hours.length > LINES + 1 && <li class="quiet">and {d.hours.length - LINES} more</li>}</ol>
    <button type="button" class="ud-use" aria-label={`Use ${d.name}`} disabled={d.hours.length === 0} onClick={() => open({ page: "lay", id: d.id, dates: [today] }, d.id)}>Use on a day<Icon name="right" size={12}/></button>
  </li>)}</ul>;
}

const todayOf = (hours: Row[], today: string) => ({ hours: usualHours(hours.filter((h) => h.date === today).map(({ id: _id, ...h }) => h)), name: "Workday" });

function Repeating({ usual, hours, today, now, lookedAt, links, act }: { usual: Usual; hours: Row[]; today: string; now: Date; lookedAt: number; links: Links; act: Act }) {
  const [editing, setEditing] = useState(""), box = useRef<HTMLUListElement>(null);
  const rows = usual.repeats.map((rep) => ({ rep, open: stillToCome(hours, rep.id, today) })).filter((r) => r.open.length > 0 || r.rep.until >= addDays(today, -ENDED_DAYS))
    .sort((a, b) => Number(!a.open.length) - Number(!b.open.length) || a.rep.startTime.localeCompare(b.rep.startTime));
  useListMotion(box, rows.map((r) => r.rep.id), { layout: editing });
  if (rows.length === 0) return usual.days.length ? <p class="quiet ud-tip">To repeat one hour, choose Repeat in its menu on Today.</p> : null;
  const done = (id: string) => { setEditing(""); usual.again(); focusSoon(() => box.current?.querySelector<HTMLElement>(`[data-repeat="${CSS.escape(id)}"] .ib`) ?? document.querySelector<HTMLElement>(".ud-head h2")); };
  const stop = async (rep: Repeat) => { if (await act("repeat.stop", { id: rep.id }, `Stopped repeating “${rep.intention}”`)) done(rep.id); };
  return <section class="ud-repeats"><h2>Repeating hours</h2>
    {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
    <ul ref={box} role="list">{rows.map(({ rep, open }) => <li key={rep.id} data-repeat={rep.id} data-flip-key={rep.id} class={open.length ? undefined : "is-over"}>
      {editing === rep.id ? <RepeatForm repeat={rep} from={open[0] ? slotOf(open[0]) : today} hours={hours} now={now} today={today} lookedAt={lookedAt} links={links} act={act} onDone={() => done(rep.id)} onCancel={() => done(rep.id)}/> : <>
        <span class="ud-time time">{clockWord(rep.startTime)}</span>
        <div class="row-main"><strong dir="auto">{rep.intention}</strong>
          <p>{weekdaysWords(rep.weekdays, firstWeekday())} · {open.length ? `${hoursWord(open.length)} left, until ${dayInWords(rep.until, today)}` : `Ended ${dayInWords(rep.until, today)}`}</p></div>
        <MoreMenu label={`More for ${rep.intention}`} items={[{ label: open.length ? "Change" : "Repeat again", onSelect: () => setEditing(rep.id) }, ...(open.length ? [{ label: "Stop repeating", sub: "What is done stays", danger: true, onSelect: () => void stop(rep) }] : [])]}/>
      </>}
    </li>)}</ul>
  </section>;
}
