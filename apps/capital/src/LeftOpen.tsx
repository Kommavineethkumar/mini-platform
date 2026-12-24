// Hours from earlier days that were never closed: one quiet line, and a short list where each takes one press.
import { LinkButton, Segmented } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import type { Act, ActAll } from "./actions";
import type { Row } from "./core";
import { clock, clockOf, minutesOf, nextFree, takenStarts, toTime } from "./dayTime";
import { focusSoon } from "./focusSoon";
import { closedAsPlanned, dayName, leftOpen } from "./openHours";
import "./leftOpen.css";

/** How many rows show before "Show more". */
const FIRST = 6;
const VALUES = (["1", "2", "3", "4", "5"] as const).map(value => ({ value, label: value }));
type Value = (typeof VALUES)[number]["value"];

export function LeftOpen({ hours, today, now, act, actAll }: { hours: Row[]; today: string; now: Date; act: Act; actAll: ActAll }) {
  const [shown, setShown] = useState(false), [all, setAll] = useState(false), [value, setValue] = useState<Value>("3");
  const busy = useRef(false), list = useRef<HTMLUListElement>(null);
  const rows = leftOpen(hours, today);
  if (rows.length === 0) return null;
  const line = rows.length === 1 ? "1 hour from an earlier day was never closed." : `${rows.length} hours from earlier days were never closed.`;
  if (!shown) return <p class="left-line quiet">{line} <LinkButton size="inline" expanded={false} onClick={() => { setShown(true); focusSoon(() => list.current?.querySelector("button")); }}>Go through them</LinkButton></p>;

  /** One answer at a time; then on to the row that took its place, or the plan form when it was the last. */
  const answer = async (at: number, run: () => Promise<unknown>) => {
    if (busy.current) return;
    busy.current = true;
    try { await run(); } finally { busy.current = false; }
    focusSoon(() => { const left = list.current?.querySelectorAll("li"); return left?.[Math.min(at, left.length - 1)]?.querySelector<HTMLElement>("button") ?? document.getElementById("intention"); });
  };
  const free = nextFree(takenStarts(hours, today), minutesOf(now));
  const visible = all ? rows : rows.slice(0, FIRST);
  return <section class="left-open" aria-labelledby="left-open-h">
    <div class="card-head"><h2 id="left-open-h">Hours left open</h2><LinkButton tone="muted" expanded onClick={() => { setShown(false); focusSoon(() => document.querySelector<HTMLElement>(".left-line button")); }}>Hide</LinkButton></div>
    <p class="quiet">{line} Your 7-day patterns only count closed ones.</p>
    <div class="left-value"><span>Value of an hour that happened (1–5)</span><Segmented kind="choice" label="Value of an hour that happened, 1 low to 5 high" items={VALUES} value={value} onChange={setValue}/></div>
    <ul ref={list}>
      {visible.map((h, at) => {
        const name = String(h.intention);
        return <li key={h.id}>
          <div class="left-what"><strong>{name}</strong><span class="quiet">{dayName(String(h.date), today)}, {clockOf(h.startTime)}</span></div>
          <div class="left-acts">
            <button type="button" aria-label={`Happened: ${name}`} onClick={() => void answer(at, () => act("hour.close", closedAsPlanned(h, Number(value)), `“${name}” closed with value ${value}.`))}>Happened</button>
            <button type="button" aria-label={`Did not happen: ${name}`} onClick={() => void answer(at, () => act("hour.delete", { id: h.id }, `“${name}” deleted.`))}>Did not happen</button>
            {free !== null && <button type="button" aria-label={`Move to today: ${name}`} title={`Moves it to ${clock(free)} today`} onClick={() => void answer(at, () => act("hour.update", { id: h.id, date: today, startTime: toTime(free) }, `“${name}” moved to today at ${clock(free)}.`))}>Move to today</button>}
          </div>
        </li>;
      })}
    </ul>
    {(rows.length > 1) && <div class="actions left-all">
      <button type="button" onClick={() => void answer(0, () => actAll(rows.map(h => ({ action: "hour.close", input: closedAsPlanned(h, Number(value)) })), `${rows.length} hours closed with value ${value}.`))}>Happened, all {rows.length} of them</button>
      {rows.length > visible.length && <LinkButton tone="muted" onClick={() => { setAll(true); requestAnimationFrame(() => list.current?.querySelectorAll("li")[FIRST]?.querySelector<HTMLElement>("button")?.focus()); }}>Show {rows.length - visible.length} more</LinkButton>}
    </div>}
  </section>;
}
