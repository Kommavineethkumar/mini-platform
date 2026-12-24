import { useState } from "preact/hooks";
import type { Row } from "./core";
import { MoreMenu, type MoreItem } from "./MoreMenu";
import { clockWord, comingUp, dayWord, leftOpen } from "./planTimes";

/** Rows shown before "Show all". */
const FIRST = 3;

/** Planned hours that are not today's: the ones still open from earlier days, and the ones coming up. Nothing shows for neither. */
export function OtherDays({ hours, today, onClose, items }: {
  hours: Row[]; today: string;
  onClose: (hour: Row) => void;
  /** What an hour's menu offers. */
  items: (hour: Row) => MoreItem[];
}) {
  return <>
    <DayList title="Still open from earlier days" rows={leftOpen(hours, today)} today={today} items={items} onClose={onClose}/>
    <DayList title="Coming up" rows={comingUp(hours, today)} today={today} items={items}/>
  </>;
}

function DayList({ title, rows, today, items, onClose }: { title: string; rows: Row[]; today: string; items: (hour: Row) => MoreItem[]; onClose?: (hour: Row) => void }) {
  const [all, setAll] = useState(false);
  if (rows.length === 0) return null;
  const shown = all ? rows : rows.slice(0, FIRST);
  return <section class="other-days"><h2>{title}<span class="timeline-count" aria-label={`${rows.length} ${rows.length === 1 ? "hour" : "hours"}`}>{rows.length}</span></h2>
    {shown.map(h => <article key={h.id} class="cap-row"><div class="row-main">
      <strong><span class="time">{dayWord(String(h.date), today)} {clockWord(h.startTime)}</span> · {String(h.intention)}</strong>
      <p>{String(h.category ?? "")}</p></div>
      <div class="row-acts">{onClose && <button type="button" aria-label={`Close out ${String(h.intention)}`} data-close-out="" onClick={() => onClose(h)}>Close out</button>}
      <MoreMenu label={`More for ${String(h.intention)}`} items={items(h)}/></div>
    </article>)}
    {rows.length > FIRST && <button type="button" class="other-days-all" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${rows.length}`}</button>}
  </section>;
}
