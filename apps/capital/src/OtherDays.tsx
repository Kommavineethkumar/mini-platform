import { RollingNumber, Segmented, useListMotion } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { type Act, type ActAll, categoryName, type Row } from "./core";
import { focusSoon } from "./focusSoon";
import { ProjectTag } from "./projects/parts";
import { ItemRow } from "./ItemRow";
import { MoreMenu, type MoreItem } from "./MoreMenu";
import { nextOfEach } from "./usual/model";
import { clockWord, closedAsPlanned, comingUp, dayWord, leftOpen } from "./planTimes";

/** Rows shown before "Show all". One more than that is shown too: a button for a single row saves nothing. */
const FIRST = 3;
const few = (count: number, all: boolean) => (all || count <= FIRST + 1 ? count : FIRST);
const VALUES = (["1", "2", "3", "4", "5"] as const).map(value => ({ value, label: value }));
type Value = (typeof VALUES)[number]["value"];

interface Shared {
  hours: Row[]; today: string;
  /** Whether the hours have been read. */
  loaded: boolean;
  /** What an hour's menu offers. */
  items: (hour: Row) => MoreItem[];
  /** How an hour repeats, in a few words; "" for one that does not. */
  repeats?: (hour: Row) => string;
  /** The hour as a form, while it is being changed. */
  edit: (hour: Row) => ComponentChildren;
}
interface Answers {
  act: Act; actAll: ActAll;
  /** Take an hour off the plan. */
  remove: (hour: Row) => Promise<unknown>;
  /** The move to today, when today has room and the hour can be moved. */
  toToday: (hour: Row) => { time: string; run: () => Promise<unknown> } | null;
}

/** Planned hours that are not today's: the ones still open from earlier days, and the ones coming up. Nothing shows for neither. */
export function OtherDays({ act, actAll, remove, toToday, ...shared }: Shared & Answers) {
  return <>
    <StillOpen {...shared} act={act} actAll={actAll} remove={remove} toToday={toToday}/>
    <ComingUp {...shared}/>
  </>;
}

const Heading = ({ title, count }: { title: string; count: number }) =>
  <h2>{title}<span class="timeline-count" aria-label={`${count} ${count === 1 ? "hour" : "hours"}`}><RollingNumber value={count}/></span></h2>;

function DayRow({ hour, today, edit, note = "", children }: { hour: Row; note?: string; children: ComponentChildren } & Pick<Shared, "today" | "edit">) {
  const form = edit(hour);
  return <ItemRow editing={!!form} data-row={String(hour.id)} data-flip-key={String(hour.id)} class="cap-row">{form || <>
    <div class="row-main"><strong><span class="time">{dayWord(String(hour.date), today)} {clockWord(hour.startTime)}</span> · {String(hour.intention)}</strong>
      <p>{categoryName(hour.category)}{note && ` · ${note}`}<ProjectTag row={hour}/></p></div>
    <div class="row-acts">{children}</div>
  </>}</ItemRow>;
}

const ShowAll = ({ count, all, setAll }: { count: number; all: boolean; setAll: (all: boolean) => void }) => (count <= FIRST + 1 ? null
  : <button type="button" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${count}`}</button>);

function ComingUp({ hours, today, items, edit, loaded, repeats = () => "" }: Shared) {
  const [all, setAll] = useState(false);
  // Of an hour that repeats only the next one: its line says how many follow.
  const rows = nextOfEach(comingUp(hours, today)), shown = rows.slice(0, few(rows.length, all));
  const box = useRef<HTMLElement>(null);
  useListMotion(box, shown.map(h => String(h.id)), { ready: loaded });
  if (rows.length === 0) return null;
  return <section ref={box} data-flip-key="coming" class="other-days"><Heading title="Coming up" count={rows.length}/>
    {shown.map(h => <DayRow key={h.id} hour={h} today={today} edit={edit} note={repeats(h)}><MoreMenu label={`More for ${String(h.intention)}`} items={items(h)}/></DayRow>)}
    <div class="other-days-foot"><ShowAll count={rows.length} all={all} setAll={setAll}/></div>
  </section>;
}

/** Hours of earlier days nobody closed: each is answered with one press, or all of them at once. */
function StillOpen({ hours, today, items, edit, act, actAll, remove, toToday, loaded }: Shared & Answers) {
  const [all, setAll] = useState(false), [value, setValue] = useState<Value>("3");
  const busy = useRef(false), list = useRef<HTMLElement>(null);
  const rows = leftOpen(hours, today), shown = rows.slice(0, few(rows.length, all));
  useListMotion(list, shown.map(h => String(h.id)), { ready: loaded });
  if (rows.length === 0) return null;
  /** One answer at a time; then on to the row that took its place, or the plan form when it was the last. */
  const answer = async (at: number, run: () => Promise<unknown>) => {
    if (busy.current) return;
    busy.current = true;
    try { await run(); } finally { busy.current = false; }
    focusSoon(() => { const left = list.current?.querySelectorAll("article"); return left?.[Math.min(at, left.length - 1)]?.querySelector<HTMLElement>("button") ?? document.getElementById("intention"); });
  };
  return <section ref={list} data-flip-key="earlier" class="other-days"><Heading title="Still open from earlier days" count={rows.length}/>
    <div class="open-value"><span class="quiet">Value of an hour that happened, 1 low to 5 high</span><Segmented kind="choice" label="Value of an hour that happened, 1 low to 5 high" items={VALUES} value={value} onChange={setValue}/></div>
    {shown.map((h, at) => {
      const name = String(h.intention), move = toToday(h);
      return <DayRow key={h.id} hour={h} today={today} edit={edit}>
        <button type="button" aria-label={`Happened: ${name}`} onClick={() => void answer(at, () => act("hour.close", closedAsPlanned(h, Number(value)), `Closed “${name}” with value ${value}`))}>Happened</button>
        <button type="button" aria-label={`Did not happen: ${name}`} onClick={() => void answer(at, () => remove(h))}>Did not happen</button>
        {move && <button type="button" aria-label={`Move to today: ${name}`} title={`Moves it to ${clockWord(move.time)} today`} onClick={() => void answer(at, move.run)}>Move to today</button>}
        <MoreMenu label={`More for ${name}`} items={items(h)}/>
      </DayRow>;
    })}
    {rows.length > 1 && <div class="other-days-foot">
      <button type="button" onClick={() => void answer(0, () => actAll(rows.map(h => ({ action: "hour.close", input: closedAsPlanned(h, Number(value)) })), `Closed ${rows.length} hours with value ${value}`))}>Happened, all {rows.length} of them</button>
      <ShowAll count={rows.length} all={all} setAll={setAll}/>
    </div>}
  </section>;
}
