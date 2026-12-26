// Under a habit's calendar: how far its run is from the next length, how it went month by month, its weekdays and its longest runs.
import { homeWeek } from "@mini/types/region";
import { Panel, RunBar, TrendPanel, WeekdayPanel } from "./charts";
import type { HabitView } from "./core";
import { parseDate, shortDate } from "./days";
import { useInsights } from "./InsightsPage";

/** Less than two weeks of it is all in the calendar already. */
const ENOUGH = 14;

export function HabitTrends({ habit, version, today }: { habit: HabitView; version: number; today: number }) {
  const { data } = useInsights({ id: habit.id, range: "year" }, version), own = data?.habits[0];
  if (!data || !own || own.of < ENOUGH) return null;
  const day = (v: string) => shortDate(parseDate(v) ?? today, today), { runs = [] } = data;
  return (
    <div class="panels">
      <TrendPanel data={data} title="Month by month" today={today} />
      <div class="panel-pair">
        {habit.every === "day" && <WeekdayPanel data={data} first={homeWeek().first} />}
        {runs.length > 0 && <Panel title="Longest runs">
          <ol class="run-rows">
            {runs.map((r) => <li key={r.from} class="run-row"><span class="run-top"><span class="run-name num">{r.text}</span><span class="run-n num">{r.now ? `since ${day(r.from)}` : `${day(r.from)} to ${day(r.to)}`}</span></span>{r.now && <RunBar count={r.count} next={own.next} />}</li>)}
          </ol>
        </Panel>}
      </div>
    </div>
  );
}
