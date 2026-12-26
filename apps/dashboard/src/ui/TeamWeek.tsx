// The team's week, in the place of today on Team today's card (TeamToday.tsx): a line for each day. What each says is in
// core/teamWeek.ts. The dates are the list behind Coming up, held only while a week shows.
import { useEffect, useMemo } from "preact/hooks";
import { SCHEDULE_APP, TEAMBOARD_APP } from "../core/briefing";
import { answered, mondayOf, weekOf, type Shows } from "../core/teamWeek";
import { duties } from "../dutiesState";
import type { Store } from "../store";
import { teamDates } from "../teamDatesState";
import type { TeamToday } from "../teamTodayState";
import { showsAll } from "./Redacted";

export function TeamWeek({ store, team, shows, now }: { store: Store; team: TeamToday; shows: Exclude<Shows, "today">; now: number }) {
  const dates = useMemo(() => teamDates(store), [store]), round = useMemo(() => duties(store), [store]);
  useEffect(() => dates.hold(), [dates]);
  useEffect(() => dates.tick(), [dates, now, dates.failed.value]);
  const this_ = mondayOf(now), kept = team.week.value, asks = team.hasSchedule();
  const read = kept && kept.monday === this_ && showsAll(kept.privacy) ? kept.out : null, waits = asks && kept?.monday !== this_;
  const days = weekOf({ monday: this_ + (shows === "next" ? 7 : 0), now, me: team.scope.value?.self?.id, duties: round.rows.value ?? [], dates: dates.rows.value ?? [], schedule: read });
  const none = !waits && days.every((d) => !d.parts.length && !d.events);
  const last = dates.offline.value || round.offline.value ? "Offline. This is as you last saw it." : dates.failed.value || round.failed.value ? "This is as you last saw it." : "";
  const without = asks && !waits && !answered(read) ? "Who is away and what is shared could not be read from Schedule." : "";
  return (
    <>
      {none ? <p class="tt-view">{`Nothing to show for ${shows} week yet.`}</p> : (
        <ul key={shows} class="tt-lines wk-lines" aria-labelledby="tt-title">
          {days.map((d) => (
            <li key={d.day} class={d.over ? "wk-day wk-over" : "wk-day"} aria-current={d.today ? "date" : undefined}>
              <time class={d.today ? "wk-on num cu-near" : "wk-on num"} dateTime={d.day}><span aria-hidden="true">{d.label}</span><span class="sr">{d.today ? `Today, ${d.full}` : d.full}</span></time>
              <span class="wk-what">
                {d.parts.map((p, i) => (
                  <span key={i}>{i > 0 && " · "}{p.head && <><b class="du-name"><bdi>{p.head}</bdi>:</b> </>}<bdi>{p.text}</bdi></span>
                ))}
                {d.events > 0 && <>{d.parts.length > 0 && " · "}<button type="button" class="wk-go num" title="Open Schedule" onClick={() => store.open({ app: SCHEDULE_APP, view: "main" })}>{`${d.events} shared ${d.events === 1 ? "event" : "events"}`}</button></>}
                {!d.parts.length && !d.events && <span class="sr">Nothing to show</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {/* Who is away is half of who could take something on; the tasks are the other half, in Board. */}
      {store.decls.value.some((w) => w.appId === TEAMBOARD_APP) && (
        <p class="wk-foot"><button type="button" class="wk-go" title="Open Board" onClick={() => store.open({ app: TEAMBOARD_APP, view: "main", params: { show: "room" } })}>See who has room</button></p>
      )}
      {(last || without) && <p class="cu-note" role="status">{[last, without].filter(Boolean).join(" ")}</p>}
    </>
  );
}
