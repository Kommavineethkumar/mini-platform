// A week's hours by day, and the way to earlier and later weeks. An hour opens in place, goes to another day from its menu or by dragging it there, and any day still
// to come has a button that plans an hour on it. TodayView holds the hours, the plan form and every change.
import { Button, Icon, IconButton, useListMotion } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { categoryName, type Row } from "./core";
import { useProjects } from "./projects/useProjects";
import { MoreMenu, type MoreItem } from "./MoreMenu";
import { clockWord, dayInWords, dayWord } from "./planTimes";
import { isTyping } from "./shortcuts";
import { type WeekDay, weekName, weekRange, weekWords } from "./weekPlan";
import "./week.css";

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const weekday = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric" });

/** What a closed hour came to. */
function HourFacts({ hour, onClose }: { hour: Row; onClose: () => void }) {
  const closed = hour.status === "completed", { of } = useProjects();
  const facts = [
    ["What happened", text(hour.actualActivity)], ["Output", text(hour.output) || text(hour.expectedOutput)],
    ["Value", typeof hour.score === "number" ? `${hour.score} of 5` : ""], ["Focus", typeof hour.focus === "number" ? `${hour.focus} of 5` : ""],
    ["Category", categoryName(hour.category)], ["Project", of(hour)?.name ?? ""], ["Notes", text(hour.notes)],
  ].filter(([, value]) => value);
  return <div class="week-facts"><strong>{text(hour.intention)}</strong><p>{clockWord(hour.startTime)} · {closed ? "Closed" : "Planned"}</p>
    <dl>{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    <button type="button" onClick={onClose}>Close</button></div>;
}

/** The week shown, in words, between the way to the one before and the one after. The arrow keys do the same. */
export function WeekNav({ days, today, ahead, turn, onBack, latest = false }: { days: WeekDay[]; today: string; ahead: number; /** Nothing to go on to after this one. */ latest?: boolean; /** So many weeks on, or back. */ turn: (weeks: number) => void; onBack: () => void }) {
  const step = useRef(turn), bar = useRef<HTMLDivElement>(null);
  step.current = turn;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight") || isTyping(e.target)) return;
      // These use the arrows themselves.
      if (e.target instanceof Element && e.target.closest("[role=radiogroup], [role=menu], dialog, .sections")) return;
      e.preventDefault();
      step.current(e.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // "This week" goes once it is pressed, so the keyboard stays on the arrows.
  const back = () => { onBack(); requestAnimationFrame(() => bar.current?.querySelector<HTMLElement>("button")?.focus()); };
  return <div class="week-nav" ref={bar}>
    <IconButton icon="left" label="Earlier week" onClick={() => turn(-1)}/><IconButton icon="right" label="Later week" disabled={latest} onClick={() => turn(1)}/>
    <h2>{weekName(ahead)}<span class="week-range">{weekRange(days, today)}</span></h2>
    {ahead !== 0 && <Button size="sm" onClick={back}>This week</Button>}
  </div>;
}

export function WeekView({ loaded = true, days, today, open, taken, onOpen, edit, items, repeats = () => false, canMove, onMove, onPlan }: {
  /** Whether the hours have been read. */
  loaded?: boolean;
  days: WeekDay[]; today: string;
  /** How much of a day events take, in two parts; null when there are none. */
  taken: (date: string) => { count: string; long: string } | null;
  /** The hour that is open, and how one is opened or, with "", closed. */
  open: string; onOpen: (id: string) => void;
  /** A planned hour as a form, where it can be changed. */
  edit: (hour: Row) => ComponentChildren;
  items: (hour: Row) => MoreItem[];
  /** Whether an hour is one of a repeating hour. */
  repeats?: (hour: Row) => boolean;
  canMove: (hour: Row, date: string) => boolean;
  onMove: (hour: Row, date: string) => void;
  onPlan: (date: string) => void;
}) {
  const [dragged, setDragged] = useState<Row | null>(null), [over, setOver] = useState("");
  // An hour goes to its new day, and what is said of the one that is open drops in under the days.
  const week = useRef<HTMLDivElement>(null);
  useListMotion(week, days.flatMap(d => [...d.hours.map(h => String(h.id)), ...(d.hours.some(h => h.id === open) ? [`open ${open}`] : [])]), { ready: loaded, view: days[0]?.date ?? "" });
  const lands = (date: string) => dragged !== null && canMove(dragged, date);
  const drop = (date: string) => { if (dragged && lands(date)) onMove(dragged, date); setDragged(null); setOver(""); };
  return <><p class="quiet week-sum">{weekWords(days, today)}</p>
    <div ref={week} class="week">{days.map(({ date, hours }) => {
      const shown = hours.find(h => h.id === open), busy = taken(date);
      return [
        // biome-ignore lint/a11y/noStaticElementInteractions: only a place to drop; the same move is in each hour's menu.
        <div key={date} class={`week-day${date === today ? " is-today" : ""}${lands(date) ? " can-land" : ""}${over === date && lands(date) ? " is-over" : ""}`} data-day={date}
          onDragOver={e => { if (!lands(date)) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "move"; setOver(date); }}
          onDragLeave={e => { if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setOver(at => (at === date ? "" : at)); }}
          onDrop={e => { e.preventDefault(); drop(date); }}>
          <h3>{weekday(date)}{date === today && <span class="week-today">Today</span>}</h3>
          {busy && <p class="week-busy"><span>{busy.count},</span> <span>{busy.long}</span></p>}
          {hours.map(h => {
            const name = String(h.intention), closed = h.status === "completed", menu = closed ? [] : items(h), missed = !closed && date < today;
            const movable = !closed && typeof h.updatedAt === "string";
            return <article key={h.id} data-row={h.id} data-flip-key={String(h.id)} class={`week-hour${closed ? " is-done" : ""}${dragged?.id === h.id ? " is-dragged" : ""}`} draggable={movable}
              onDragStart={e => { if (!movable) return; e.dataTransfer?.setData("text/plain", name); if (e.dataTransfer) e.dataTransfer.effectAllowed = "move"; setDragged(h); }}
              onDragEnd={() => { setDragged(null); setOver(""); }}>
              <button type="button" class="week-open" aria-expanded={open === h.id} onClick={() => onOpen(open === h.id ? "" : h.id)}>
                <span class="time">{clockWord(h.startTime)}{closed && <><Icon name="check" size={12}/><span class="sr-only"> Closed</span></>}{!closed && repeats(h) && <><Icon name="refresh" size={10}/><span class="sr-only"> Repeats</span></>}</span>
                <span class="week-name">{name}</span>
                {missed && <span class="week-missed">Still open</span>}
              </button>
              {menu.length > 0 && <MoreMenu label={`More for ${name}`} items={menu}/>}
            </article>;
          })}
          {date >= today ? <button type="button" class="free-gap week-plan" aria-label={`Plan an hour ${date === today ? "today" : `for ${dayInWords(date, today)}`}`} onClick={() => onPlan(date)}><Icon name="plus" size={12}/>Plan</button>
            : hours.length === 0 && !busy && <p class="quiet week-none">Nothing</p>}
        </div>,
        shown && <fieldset key={`open-${shown.id}`} data-flip-key={`open ${shown.id}`} class="week-panel" aria-label={`${String(shown.intention)}, ${dayWord(date, today)}`}>
          {edit(shown) || <HourFacts hour={shown} onClose={() => onOpen("")}/>}
        </fieldset>,
      ];
    })}</div></>;
}
