// "Today across your workspaces" on the home page (labs.acrossDay): one lane a workspace on one line of hours, so what lies over what is
// seen at a glance; in a narrow pane the same events as one list. What is on it is state/acrossDay.ts, the reading and the opening
// state/acrossDayStore.ts. With the lab off, while someone else may be looking, or with nothing in another workspace: nothing is drawn.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { useMoreRows } from "../pages/common/hooks";
import {
  CLASHES_MAX, ROWS_MAX, at, axisOf, blocksOf, clashWords, clashesOf, clock, dueWords, eventWords, hourMarks, hourWords, mergedRows, moreClashes, moreWorkspaces, overlapWords,
  type Axis, type Clash, type DayEvent, type Lane,
} from "../state/acrossDay";
import { acrossDay, openIn, useAcrossReads } from "../state/acrossDayStore";
import { TEAMBOARD_APP } from "../state/crossSearch";
import { SCHEDULE_APP } from "../state/dayGlance";
import { labAcrossDay } from "../state/labSignals";
import { now } from "../state/sidebar";
import { switchContext } from "../state/store";
import { HomeSection } from "./HomeSection";
import { WorkspaceMosaic, mosaicSpec } from "./sidebar/WorkspaceMosaic";
import "./homeAcross.css";

/** Opens an app of the workspace in front, in this pane. */
type OpenHere = (appId: string, params?: unknown) => unknown;
interface Shown { lanes: readonly Lane[]; clashes: readonly Clash[]; t: number; open: OpenHere }

/** Under this, for text of the usual size, the lanes are a list: a pane of about 560 px. */
const LIST_UNDER = 510;
/** Widths before anything is measured, and what an hour's name needs. */
const USUAL = { width: 672, line: 500, text: 1, hit: 28 };
const HOUR_PX = 52;

/** How wide the section and its line of hours are. Measured, not a container query: which hours fit and how narrow a block may be go by it, and larger text needs the list sooner. */
function useMeasure(box: RefObject<HTMLElement>) {
  const [size, setSize] = useState(USUAL);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const width = Math.round(el.clientWidth);
      if (!width) return;
      const root = getComputedStyle(document.documentElement), num = (name: string, or: number) => Number.parseFloat(root.getPropertyValue(name)) || or;
      const line = Math.round(el.querySelector(".ha-line")?.clientWidth || width * 0.75);
      const next = { width, line, text: num("--text-scale", 1), hit: num("--hit", USUAL.hit) };
      setSize((was) => (was.width === next.width && was.line === next.line && was.text === next.text && was.hit === next.hit ? was : next));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(measure);
    sizes.observe(el);
    return () => sizes.disconnect();
  }, []);
  return size;
}

const openEvent = (lane: Lane, e: DayEvent, open: OpenHere) => openIn(lane.place, SCHEDULE_APP, e.id ? { eventId: e.id, day: e.day } : undefined, open);
const pct = (n: number) => `${(n * 100).toFixed(3)}%`;
const keyOf = (e: DayEvent) => `${e.id}/${e.start}/${e.end}`;

function LaneEvent({ lane, event, clashes, open, style }: { lane: Lane; event: DayEvent; clashes: readonly Clash[]; open: OpenHere; style?: Record<string, string> }) {
  const overlaps = overlapWords(event, clashes), words = eventWords(event, lane.place.name, overlaps);
  return (
    <li class="ha-at" data-allday={event.allDay ? "" : undefined} data-clash={overlaps ? "" : undefined} style={style}>
      <span class="ha-shape" aria-hidden="true" />
      <button type="button" class="ha-event ha-stop" aria-label={words} title={words} onClick={() => openEvent(lane, event, open)}>
        {overlaps && <Icon name="warn" size={12} />}
        <span class="ha-title">{event.title}</span>
      </button>
    </li>
  );
}

function LaneRow({ lane, axis, least, clashes, open }: { lane: Lane; axis: Axis; least: number; clashes: readonly Clash[]; open: OpenHere }) {
  const { place, tasks, note } = lane, blocks = blocksOf(lane.events, axis, least), any = blocks.length > 0 || lane.allDay.length > 0;
  return (
    <li class="ha-lane" style={{ "--ha-hue": mosaicSpec(place.context.workspace).palette[1], "--ha-lines": String(Math.max(1, ...blocks.map((b) => b.line + 1))) }}>
      <div class="ha-head">
        {place.here ? <span class="ha-name"><WorkspaceMosaic seed={place.context.workspace} /><span>{place.name} <span class="ha-sub">Here</span></span></span>
          : <button type="button" class="ha-name ha-stop" title={`Go to ${place.name}`} aria-label={`Go to ${place.name}`} onClick={() => void switchContext(place.context)}><WorkspaceMosaic seed={place.context.workspace} /><span>{place.name}</span></button>}
        {tasks > 0 && <button type="button" class="ha-sub ha-stop" aria-label={`${dueWords(tasks)} in ${place.name}. Open Board`} onClick={() => openIn(place, TEAMBOARD_APP, undefined, open)}>{dueWords(tasks)}</button>}
        {any && note && <span class="ha-sub">{note}</span>}
      </div>
      <div class="ha-track">
        {lane.allDay.length > 0 && <ul class="ha-allday" aria-label={`All day in ${place.name}`}>{lane.allDay.map((e) => <LaneEvent key={keyOf(e)} lane={lane} event={e} clashes={clashes} open={open} />)}</ul>}
        {blocks.length > 0 && (
          <ul class="ha-blocks" aria-label={`Events in ${place.name}`}>
            {blocks.map((b) => <LaneEvent key={keyOf(b.event)} lane={lane} event={b.event} clashes={clashes} open={open} style={{ "--x": pct(b.x), "--room": pct(b.room), "--w": pct(b.w / b.room), "--line": String(b.line) }} />)}
          </ul>
        )}
        {!any && (note || lane.sure) && <p class="ha-none">{note || "Nothing more today"}</p>}
      </div>
    </li>
  );
}

function Lanes({ lanes, clashes, t, open, size }: Shown & { size: typeof USUAL }) {
  const axis = axisOf(lanes, t);
  return (
    <>
      <div class="ha-lanes">
        <div class="ha-line" aria-hidden="true">
          {hourMarks(axis, size.line, HOUR_PX * size.text).map((h) => <span key={h} class="ha-hour" style={{ "--x": pct(at(axis, h)) }}><span>{hourWords(h)}</span></span>)}
          <span class="ha-now" style={{ "--x": pct(at(axis, t)) }} />
        </div>
        <ul class="ha-list">{lanes.map((l) => <LaneRow key={l.place.key} lane={l} axis={axis} least={size.hit / size.line} clashes={clashes} open={open} />)}</ul>
      </div>
      {clashes.length > 0 && (
        <ul class="ha-clashes">
          {clashes.slice(0, CLASHES_MAX).map((c) => { const words = clashWords(c, t); return <li key={words}><Icon name="warn" size={14} /><span>{words}</span></li>; })}
          {clashes.length > CLASHES_MAX && <li><span>{moreClashes(clashes.length - CLASHES_MAX)}</span></li>}
        </ul>
      )}
    </>
  );
}

function DayList({ lanes, clashes, open }: Shown) {
  const [all, setAll] = useState(false), list = useRef<HTMLUListElement>(null);
  useMoreRows(list, all, ROWS_MAX, "[data-event]");
  const rows = mergedRows(lanes), more = rows.length - ROWS_MAX, due = lanes.filter((l) => l.tasks > 0), notes = lanes.filter((l) => l.note);
  return (
    <>
      {(rows.length > 0 || due.length > 0) && (
        <ul ref={list} class="home-list ha-rows">
          {(all ? rows : rows.slice(0, ROWS_MAX)).map(({ lane, event }) => {
            const overlaps = overlapWords(event, clashes);
            return (
              <li key={`${lane.place.key}/${keyOf(event)}`} data-event="">
                <button type="button" class="home-row" onClick={() => openEvent(lane, event, open)}>
                  <span class="ha-when">{event.allDay ? "All day" : clock(event.start)}</span>
                  <span class="home-row-text">
                    <span class="home-row-title">{event.title} · {lane.place.name}</span>
                    {overlaps && <span class="home-row-sub ha-over"><Icon name="warn" size={12} /><span>{overlaps}</span></span>}
                  </span>
                </button>
              </li>
            );
          })}
          {due.map((l) => (
            <li key={`${l.place.key}/due`}>
              <button type="button" class="home-row" onClick={() => openIn(l.place, TEAMBOARD_APP, undefined, open)}>
                <span class="ha-when">Today</span>
                <span class="home-row-text"><span class="home-row-title">{dueWords(l.tasks)} · {l.place.name}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {more > 0 && <Button size="sm" kind="ghost" class="ha-more" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${more} more`}</Button>}
      {notes.map((l) => <p key={l.place.key} class="ha-none">{l.place.name}: {l.note}</p>)}
    </>
  );
}

function Day({ lanes, open }: { lanes: readonly Lane[]; open: OpenHere }) {
  const box = useRef<HTMLDivElement>(null), size = useMeasure(box), t = now.value, shown = { lanes, clashes: clashesOf(lanes, t), t, open };
  return <div ref={box} class="ha">{size.width < LIST_UNDER * size.text ? <DayList {...shown} /> : <Lanes {...shown} size={size} />}</div>;
}

function Across({ open }: { open: OpenHere }) {
  useAcrossReads();
  const day = acrossDay.value;
  return day && (
    <HomeSection title="Today across your workspaces" name="across">
      <Day lanes={day.lanes} open={open} />
      {day.more > 0 && <p class="ha-none">{moreWorkspaces(day.more)}</p>}
    </HomeSection>
  );
}

export function HomeAcross({ open }: { open: OpenHere }) {
  return labAcrossDay.value ? <Across open={open} /> : null;
}
