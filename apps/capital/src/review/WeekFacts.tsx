// What a week held, as a picture of its own: one block for every hour under its day, and where the time went beside the week before.
// A category pressed in the list keeps its blocks and lets the others fade, so the two are read together.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { categoryName, type Row } from "../core";
import { Shares } from "../projects/Shares";
import type { ShareLine } from "../projects/projectModel";
import { clockWord } from "../planTimes";
import { headline, hoursWord, isEmptyWeek, lineOf, valueWords, versusWords, type WeekFacts as Facts } from "./reviewModel";

/** The most blocks one day draws; what is over is said as a number. */
const BLOCKS = 12;
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const dayName = (date: string, weekday: "long" | "narrow" | "short") => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday });

function Block({ hour, faded }: { hour: Row; faded: boolean }) {
  const closed = hour.status === "completed";
  return <span class={`rv-block${closed ? "" : " is-open"}${faded ? " is-faded" : ""}`} title={`${clockWord(hour.startTime)} ${text(hour.intention)}, ${closed ? "closed" : "still open"}`.trim()}/>;
}

export function WeekFacts({ facts, today, head, projects = [] }: { /** Where the hours went by project. */ projects?: ShareLine[]; facts: Facts; today: string; /** Which week it is, and what can be done with the page. */ head: ComponentChildren }) {
  const { now, before, open, days, went } = facts, over = facts.to < today, [lit, setLit] = useState("");
  const value = valueWords(now.averageValue, before.averageValue), shown = went.some(c => c.category === lit) ? lit : "";
  const most = Math.max(1, ...went.map(c => Math.max(c.hours, c.before)));
  if (isEmptyWeek(facts)) return <section class="rv-facts" aria-labelledby="rv-week">{head}
    <p id="rv-week" class="mini-home-figure">{headline(facts, over)}</p>
    <p class="quiet rv-sub">There is nothing to count for this week. You can still write down how it went.</p>
  </section>;
  return <section class="rv-facts" aria-labelledby="rv-week">{head}
    <p id="rv-week" class="mini-home-figure">{headline(facts, over)}</p>
    <p class="quiet rv-sub">{versusWords(now.count, before.count)}{over ? "" : ", which is counted in full"}.</p>
    <ol class="rv-days" aria-label="Hours of each day">{days.map(({ date, hours }) => {
      const closed = hours.filter(h => h.status === "completed").length, left = hours.length - closed;
      return <li key={date} class={date === today ? "is-today" : undefined}>
        <span class="rv-stack" aria-hidden="true">{hours.length > BLOCKS && <span class="rv-more">+{hours.length - BLOCKS}</span>}{hours.slice(0, BLOCKS).reverse().map(h => <Block key={h.id} hour={h} faded={shown !== "" && lineOf(h) !== shown}/>)}</span>
        <span class="rv-day" aria-hidden="true"><span class="rv-day-long">{dayName(date, "short")}</span><span class="rv-day-short">{dayName(date, "narrow")}</span></span>
        <span class="sr-only">{`${dayName(date, "long")}: ${closed} closed${left ? `, ${left} still open` : ""}`}</span>
      </li>;
    })}</ol>
    {open.length > 0 && <p class="rv-key" aria-hidden="true"><span><span class="rv-block"/>Closed</span><span><span class="rv-block is-open"/>Still open</span></p>}
    <dl class="kpis" aria-label="The week in numbers">
      <div class="kpi"><dt class="kpi-l">Average value</dt><dd class="kpi-v">{now.averageValue === null ? <><span aria-hidden="true">–</span><span class="sr-only">No value yet</span></> : <>{now.averageValue.toFixed(1)}<span class="pt-of"> of 5</span></>}</dd>{value && <dd class="pt-vs">{value}</dd>}</div>
      <div class="kpi"><dt class="kpi-l">With an output</dt><dd class="kpi-v">{now.outputCount}{now.count > 0 && <span class="pt-of"> of {now.count}</span>}</dd></div>
      <div class="kpi"><dt class="kpi-l">Interruptions</dt><dd class="kpi-v">{now.interruptions}</dd>{before.count > 0 && <dd class="pt-vs">{before.interruptions} the week before</dd>}</div>
    </dl>
    {went.length > 0 && <><h3>Where your time went</h3>
    <ul class="rv-went">{went.map(c => {
      const name = categoryName(c.category), d = c.hours - c.before;
      return <li key={c.category}><button type="button" class="rv-line" aria-pressed={shown === c.category} title={`Show the hours of ${name}`} disabled={c.hours === 0} onClick={() => setLit(shown === c.category ? "" : c.category)}>
        <span class="rv-name">{name}</span>
        <span class="rv-nums"><b>{hoursWord(c.hours)}</b><span class="rv-diff">{d === 0 ? "as before" : `${d > 0 ? "+" : "\u2212"}${Math.abs(d)}`}<span class="sr-only">{d === 0 ? "" : " against the week before"}</span></span></span>
        <span class="rv-bar" aria-hidden="true"><span style={{ width: `${(c.hours / most) * 100}%` }}/>{c.before > 0 && <i style={{ insetInlineStart: `${(c.before / most) * 100}%` }}/>}</span>
      </button></li>;
    })}</ul>
    <Shares lines={projects}/>
    {before.count > 0 && <p class="rv-key" aria-hidden="true"><span><i class="rv-mark"/>The week before</span></p>}</>}
  </section>;
}
