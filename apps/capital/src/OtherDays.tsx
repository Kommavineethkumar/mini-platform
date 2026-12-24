import { Segmented } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { type Act, type ActAll, categories, categoryLabel, type Row } from "./core";
import { focusSoon } from "./focusSoon";
import { MoreMenu, type MoreItem } from "./MoreMenu";
import { clockWord, closedAsPlanned, comingUp, dayWord, leftOpen } from "./planTimes";

/** Rows shown before "Show all". */
const FIRST = 3;
const VALUES = (["1", "2", "3", "4", "5"] as const).map(value => ({ value, label: value }));
type Value = (typeof VALUES)[number]["value"];

interface Shared {
  hours: Row[]; today: string;
  /** What an hour's menu offers. */
  items: (hour: Row) => MoreItem[];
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
  <h2>{title}<span class="timeline-count" aria-label={`${count} ${count === 1 ? "hour" : "hours"}`}>{count}</span></h2>;

function DayRow({ hour, today, edit, children }: { hour: Row; children: ComponentChildren } & Pick<Shared, "today" | "edit">) {
  return <article data-row={String(hour.id)} class="cap-row">{edit(hour) || <>
    <div class="row-main"><strong><span class="time">{dayWord(String(hour.date), today)} {clockWord(hour.startTime)}</span> · {String(hour.intention)}</strong>
      {hour.category !== categories[0] && <p>{categoryLabel(hour.category)}</p>}</div>
    <div class="row-acts">{children}</div>
  </>}</article>;
}

const ShowAll = ({ count, all, setAll }: { count: number; all: boolean; setAll: (all: boolean) => void }) => (count <= FIRST ? null
  : <button type="button" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${count}`}</button>);

function ComingUp({ hours, today, items, edit }: Shared) {
  const [all, setAll] = useState(false);
  const rows = comingUp(hours, today);
  if (rows.length === 0) return null;
  return <section class="other-days"><Heading title="Coming up" count={rows.length}/>
    {(all ? rows : rows.slice(0, FIRST)).map(h => <DayRow key={h.id} hour={h} today={today} edit={edit}><MoreMenu label={`More for ${String(h.intention)}`} items={items(h)}/></DayRow>)}
    <div class="other-days-foot"><ShowAll count={rows.length} all={all} setAll={setAll}/></div>
  </section>;
}

/** Hours of earlier days nobody closed: each is answered with one press, or all of them at once. */
function StillOpen({ hours, today, items, edit, act, actAll, remove, toToday }: Shared & Answers) {
  const [all, setAll] = useState(false), [value, setValue] = useState<Value>("3");
  const busy = useRef(false), list = useRef<HTMLElement>(null);
  const rows = leftOpen(hours, today);
  if (rows.length === 0) return null;
  /** One answer at a time; then on to the row that took its place, or the plan form when it was the last. */
  const answer = async (at: number, run: () => Promise<unknown>) => {
    if (busy.current) return;
    busy.current = true;
    try { await run(); } finally { busy.current = false; }
    focusSoon(() => { const left = list.current?.querySelectorAll("article"); return left?.[Math.min(at, left.length - 1)]?.querySelector<HTMLElement>("button") ?? document.getElementById("intention"); });
  };
  return <section ref={list} class="other-days"><Heading title="Still open from earlier days" count={rows.length}/>
    <div class="open-value"><span class="quiet">Value of an hour that happened, 1 low to 5 high</span><Segmented kind="choice" label="Value of an hour that happened, 1 low to 5 high" items={VALUES} value={value} onChange={setValue}/></div>
    {(all ? rows : rows.slice(0, FIRST)).map((h, at) => {
      const name = String(h.intention), move = toToday(h);
      return <DayRow key={h.id} hour={h} today={today} edit={edit}>
        <button type="button" aria-label={`Happened: ${name}`} onClick={() => void answer(at, () => act("hour.close", closedAsPlanned(h, Number(value)), `Finished “${name}” with value ${value}`))}>Happened</button>
        <button type="button" aria-label={`Did not happen: ${name}`} onClick={() => void answer(at, () => remove(h))}>Did not happen</button>
        {move && <button type="button" aria-label={`Move to today: ${name}`} title={`Moves it to ${clockWord(move.time)} today`} onClick={() => void answer(at, move.run)}>Move to today</button>}
        <MoreMenu label={`More for ${name}`} items={items(h)}/>
      </DayRow>;
    })}
    {rows.length > 1 && <div class="other-days-foot">
      <button type="button" onClick={() => void answer(0, () => actAll(rows.map(h => ({ action: "hour.close", input: closedAsPlanned(h, Number(value)) })), `Finished ${rows.length} hours with value ${value}`))}>Happened, all {rows.length} of them</button>
      <ShowAll count={rows.length} all={all} setAll={setAll}/>
    </div>}
  </section>;
}
