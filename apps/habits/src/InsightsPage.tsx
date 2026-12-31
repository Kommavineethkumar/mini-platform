// How it is going, for all habits together: the share done and whether it is more than before, week by week, by weekday, day by day
// for a year, the runs that are on, and each habit in one line. What helps to keep a run, days off, is planned from here too.
import { mini } from "@mini/sdk";
import { Button, Chip, EmptyPanel, ErrorNote, Icon, IconButton, KindTile, RollingTally, Segmented, Skeleton, useDelayed, Waiting } from "@mini/kit";
import { homeWeek } from "@mini/types/region";
import { useEffect, useState } from "preact/hooks";
import { Line, Panel, RunBar, TrendPanel, WeekdayPanel, YearPanel } from "./charts";
import type { DaysOffView } from "./daysOff";
import { habitPicture } from "./habitPicture";
import { changeText, comparedTo, type HabitShare, type Insights, type Range, rangeText } from "./insights";
import { explain } from "./useHabits";
import type { Actions } from "./worker";

const actions = mini.typed<Actions>();
const RANGE_ITEMS: { value: Range; label: string }[] = [{ value: "month", label: "Month" }, { value: "quarter", label: "3 months" }, { value: "year", label: "Year" }];
const TITLES: Record<Range, string> = { month: "Day by day", quarter: "Week by week", year: "Month by month" };
/** Fewer than this says nothing about how it goes. */
const ENOUGH = 5, RUNS = 4;

/** Up or down, in words and with an arrow, never by colour alone. */
export function Change({ by }: { by: number }) {
  return <span class="change num" data-way={by > 0 ? "up" : by < 0 ? "down" : undefined}>{by !== 0 && <Icon name={by > 0 ? "up" : "down"} size={12} stroke={2.2} />}{changeText(by)}</span>;
}

/** Reads it again after every change, here or elsewhere. What was there stays on screen until the new answer is. */
export function useInsights(input: Actions["habits.insights.v1"]["input"], version: number): { data: Insights | null; error: string } {
  const [data, setData] = useState<Insights | null>(null), [error, setError] = useState(""), key = JSON.stringify(input);
  useEffect(() => {
    let gone = false;
    actions.call("habits.insights.v1", input).then((d) => { if (!gone) { setData(d); setError(""); } }, (e) => { if (!gone) setError(explain(e)); });
    return () => { gone = true; };
  }, [key, version]);
  return { data, error };
}

export function InsightsPage({ range, onRange, version, today, daysOff, onBack, onHabit, onDay, onDaysOff }: { range: Range; onRange: (r: Range) => void; version: number; today: number; daysOff: DaysOffView[]; onBack: () => void; onHabit: (id: string) => void; onDay: (date: string) => void; /** Opens the days off, or the form for new ones. */ onDaysOff: (add: boolean) => void }) {
  const { data, error } = useInsights({ range, map: true }, version), slow = useDelayed(!data), { first } = homeWeek(), [chose, setChose] = useState(false);
  const runs = data ? data.habits.filter((h) => h.run.count > 1).sort((a, b) => b.run.count * (b.run.unit === "weeks" ? 7 : 1) - a.run.count * (a.run.unit === "weeks" ? 7 : 1)).slice(0, RUNS) : [];
  const begun = !!data?.map?.length && data.map.reduce((n, d) => n + d.of, 0) >= ENOUGH;
  const back = <IconButton icon="left" label="Back" onClick={onBack} />;
  if (!data || !begun) {
    return (
      <>
        <header class="head">{back}<div class="head-text"><h1 class="mini-home-figure" tabIndex={-1}>How it is going</h1></div></header>
        <ErrorNote error={error} />
        {data ? <EmptyPanel kind="empty" icon="chart" title="Nothing to look back on yet" body="Tick your habits for a few days, and see here how they go." action={{ label: "Back to today", onClick: onBack }} />
          : slow && !error && <Waiting class="loading" aria-hidden="true"><Skeleton height={190} radius={14} /><Skeleton height={150} radius={14} /></Waiting>}
      </>
    );
  }
  return (
    <>
      <header class="head insights-head">
        {back}
        <div class="head-text">
          <h1 class="mini-home-figure num" tabIndex={-1}>{data.percent === undefined ? "Nothing was due" : <><RollingTally value={data.percent} />% done</>}</h1>
          <p class="muted">Of what was due in {rangeText(data.range)}{data.change !== undefined && <> · <Change by={data.change} /> {data.change === 0 ? "as in" : "on"} {comparedTo(data.range)}</>}</p>
        </div>
        <span class="head-acts"><Segmented kind="choice" label="How far back" items={RANGE_ITEMS} value={range} onChange={(r) => { setChose(true); onRange(r); }} /></span>
      </header>
      {/* The keyboard stays on the choice, so what it came to is said. */}
      <p class="sr-only" role="status">{chose && data.range === range ? `${data.percent === undefined ? "Nothing was due" : `${data.percent}% done`} in ${rangeText(data.range)}` : ""}</p>
      <ErrorNote error={error} />
      <div class="panels">
        <TrendPanel data={data} title={TITLES[data.range]} today={today} />
        <div class="panel-pair">
          {data.weekdays.some((d) => d.of > 0) && <WeekdayPanel data={data} first={first} />}
          <Panel title="Runs that are on">
            {runs.length ? (
              // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
              <ul class="run-rows" role="list">
                {runs.map((h) => <li key={h.id}><button type="button" class="run-row" onClick={() => onHabit(h.id)}><span class="run-top"><span class="run-name">{h.name}</span><span class="run-n num">{h.run.text}</span></span><RunBar count={h.run.count} next={h.next} /></button></li>)}
              </ul>
            ) : <p class="muted panel-none">Two days in a row begin one.</p>}
          </Panel>
        </div>
        {data.map && <YearPanel days={data.map} today={today} first={first} onOpen={onDay} />}
        <Panel title="Each habit" says={rangeText(data.range).replace(/^./, (c) => c.toUpperCase())}>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul class="each" role="list">{[...data.habits].sort((a, b) => (b.percent ?? -1) - (a.percent ?? -1)).map((h) => <EachRow key={h.id} h={h} onOpen={() => onHabit(h.id)} />)}</ul>
        </Panel>
        <Panel title="Days off" action={<Button size="sm" icon="plus" onClick={() => onDaysOff(true)}>Plan days off</Button>}>
          {daysOff.length ? (
            // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
            <ul class="off-rows" role="list">{daysOff.slice(0, 3).map((d) => <li key={d.id}><button type="button" class="off-row" onClick={() => onDaysOff(false)}><span>{d.text}</span>{d.when === "now" && <Chip tone="ok" size="sm">Now</Chip>}</button></li>)}</ul>
          ) : <p class="muted panel-none">Going away or not well? Nothing is asked on a day off, and every run stays as it is.</p>}
        </Panel>
      </div>
    </>
  );
}

function EachRow({ h, onOpen }: { h: HabitShare; onOpen: () => void }) {
  return (
    <li>
      <button type="button" class="each-row" onClick={onOpen}>
        <KindTile {...habitPicture(h.name)} />
        <span class="each-name"><span>{h.name}</span><span class="muted num">{h.percent === undefined ? "Nothing was due" : `${h.done} of ${h.of}`}{h.best.count > 1 && ` · best ${h.best.text}`}</span></span>
        <Line values={h.line} />
        <span class="each-n num"><b>{h.percent === undefined ? "–" : `${h.percent}%`}</b>{h.change !== undefined && <Change by={h.change} />}</span>
      </button>
    </li>
  );
}
