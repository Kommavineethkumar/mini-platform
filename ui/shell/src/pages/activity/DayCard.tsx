// One day of Activity: a strip of its 24 hours with who acted in each, and the day in a few plain sentences (dayStory.ts). The host
// counts it (`GET /activity/stats?windows=`), so a day of thousands of events reads none of them here. An hour and a sentence are
// buttons that narrow the list below to just the events they are about; a second press lets go.
import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ActivityStats } from "@mini/types";
import { Button, Chip, DateField, Icon, IconButton, useTooltip } from "@mini/kit";
import { api } from "../../api/client";
import type { AppNames } from "../common/actors";
import { ErrorState } from "../common/ui";
import { plural } from "../common/format";
import { useLoad } from "../common/hooks";
import { clockParam, dayKey, dayPlain, dayStart, dayTitle, hourName, readDay, stepDay } from "./day";
import type { Filter } from "./logic";
import { GROUPS, GROUP_NAME, hoursOf, hourWords, isNarrowed, seen, storyOf, type Hour, type Narrow, type Sentence } from "./dayStory";

/** Sentences in sight: a few over are shown too, since a row to show two more takes the room of one. */
const SENTENCES = 6, OVER = 2;
const ICONS: Record<Sentence["who"], string> = { you: "user", agent: "agent", app: "box", system: "cpu", denied: "shield", failed: "warn" };

export function DayCard({ day, onDay, names, filter, onNarrow, tick, takeFocus }: { day: string; onDay: (day: string) => void; names: AppNames; filter: Filter; onNarrow: (n: Narrow) => void; /** Goes up when the log got new events. */ tick: number; /** Pressed in the grid, which this takes the place of: the keyboard goes on from the day's name. */ takeFocus?: boolean }) {
  const start = dayStart(day), end = dayStart(stepDay(day, 1)), today = dayKey(Date.now());
  const stats = useLoad<ActivityStats>(() => api.activityStats(1, { tz: clockParam(start, end), by: "hour", windows: `${start}:${end}` }), [day], { cacheKey: `activity:day:${day}` });
  const seenTick = useRef(tick);
  // Only today can still get events.
  useEffect(() => { if (seenTick.current === tick) return; seenTick.current = tick; if (day === today) void stats.reload(); }, [tick]);
  const got = stats.data?.windows?.[0], rows = got?.since === start ? got.rows : undefined;
  const hours = useMemo(() => hoursOf(rows ?? []), [rows]);
  const story = useMemo(() => storyOf(rows ?? [], names), [rows, names]);
  const [all, setAll] = useState(false);
  useEffect(() => setAll(false), [day]);
  const total = (rows ?? []).reduce((n, r) => n + seen(r), 0), lookUps = (rows ?? []).reduce((n, r) => n + r.lookUps, 0);
  const oldest = stats.data?.oldest, first = typeof oldest === "number" ? dayKey(oldest) : undefined;
  const narrow = (n: Narrow) => onNarrow(isNarrowed(filter, n) ? { actor: "all", app: "", result: "all" } : n);
  const pick = (v: string) => { const d = readDay(v); if (d && d <= today && (!first || d >= first)) onDay(d); };
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (takeFocus) title.current?.focus(); }, []);
  const nav = useRef<HTMLDivElement>(null);
  // The button goes with its press, so the keyboard goes to the one beside it.
  const goToday = () => { onDay(today); nav.current?.querySelector("button")?.focus(); };

  return (
    <section class="card act-one" aria-label={dayTitle(day)}>
      <div class="act-one-head">
        <div class="act-one-title">
          <h2 ref={title} tabIndex={-1}>{dayTitle(day)}</h2>
          <span class="muted" aria-live="polite">{rows ? `${total ? plural(total, "event") : "No events"}${lookUps ? `, and ${plural(lookUps, "look-up")} made for you` : ""}` : "Reading the day…"}</span>
        </div>
        <div ref={nav} class="act-one-nav">
          <IconButton icon="left" label="Previous day" disabled={!!first && day <= first} onClick={() => onDay(stepDay(day, -1))} />
          <DateField ariaLabel="Day" value={day} min={first} max={today} onInput={pick} />
          <IconButton icon="right" label="Next day" disabled={day >= today} onClick={() => onDay(stepDay(day, 1))} />
          {day !== today && <Button onClick={goToday}>Today</Button>}
        </div>
      </div>
      {!rows && stats.error ? <ErrorState error={stats.error} cause={stats.cause} onRetry={stats.reload} title="Mini cannot read this day" safe="Nothing was changed. The list below still works." />
        : rows && !total ? <p class="act-one-none muted">{first && day < first ? `Mini's log here starts on ${dayPlain(oldest as number)}, so there is nothing to tell of this day.` : lookUps ? "Nothing but look-ups, such as a search asking each app. They changed nothing." : day === today ? "Nothing has happened in Mini yet today." : "Nothing happened in Mini on this day."}</p>
        : <div class="act-one-body" data-reading={rows ? undefined : ""}>
            <Strip hours={hours} picked={filter.hours} onHour={(h) => narrow({ actor: "all", app: "", result: "all", hours: [h, h + 1] })} />
            {filter.hours && <div><Chip icon="clock" removeLabel="Show the whole day again" onRemove={() => onNarrow({ actor: filter.actor, app: filter.app, result: filter.result })}>{`${hourName(filter.hours[0])} to ${hourName(filter.hours[1])}`}</Chip></div>}
            {story.length > 0 && <ul class="act-story" aria-label="The day in short">
              {(all || story.length <= SENTENCES + OVER ? story : story.slice(0, SENTENCES)).map((s) => <li key={s.id}>
                <button type="button" aria-pressed={isNarrowed(filter, s.narrow)} title={isNarrowed(filter, s.narrow) ? "Show the whole day again" : "Show only these below"} onClick={() => narrow(s.narrow)}>
                  <span class="act-story-ic" data-who={s.who}><Icon name={ICONS[s.who]} size={14} /></span>
                  <span>{s.text}</span>
                </button>
              </li>)}
              {!all && story.length > SENTENCES + OVER && <li><Button size="sm" kind="ghost" onClick={() => setAll(true)}>{`Show ${story.length - SENTENCES} more`}</Button></li>}
            </ul>}
          </div>}
    </section>
  );
}

/** The 24 hours, each a stack of who acted. One Tab stop; Left and Right go to the next hour with something in it. */
function Strip({ hours, picked, onHour }: { hours: readonly Hour[]; picked?: readonly [number, number]; onHour: (hour: number) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const max = Math.max(1, ...hours.map((h) => h.total));
  const busy = hours.filter((h) => h.total > 0).map((h) => h.hour);
  const [at, setAt] = useState<number | undefined>();
  const stop = at !== undefined && busy.includes(at) ? at : picked && busy.includes(picked[0]) ? picked[0] : busy[0];
  const groups = GROUPS.filter((g) => hours.some((h) => h.by[g] > 0));
  const trouble = hours.some((h) => h.denied || h.failed);
  const keys = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const i = busy.indexOf(stop ?? -1);
    const to = e.key === "ArrowRight" ? busy[i + 1] : e.key === "ArrowLeft" ? busy[i - 1] : e.key === "Home" ? busy[0] : e.key === "End" ? busy[busy.length - 1] : undefined;
    if (to === undefined) return;
    e.preventDefault();
    setAt(to);
    row.current?.querySelector<HTMLElement>(`[data-hour="${to}"]`)?.focus();
  };
  return (
    <div class="act-clock">
      <div class="act-clock-top" aria-hidden="true"><span class="num">{max.toLocaleString()}</span></div>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would draw a form's frame round a chart */}
      <div ref={row} class="act-hours" role="group" aria-label="Who acted, hour by hour" onKeyDown={keys}>
        {hours.map((h) => <HourBar key={h.hour} hour={h} max={max} stop={h.hour === stop} on={!!picked && h.hour >= picked[0] && h.hour < picked[1]} dim={!!picked} onPress={() => { setAt(h.hour); onHour(h.hour); }} />)}
      </div>
      <div class="act-axis num" aria-hidden="true">{[0, 6, 12, 18, 24].map((h) => <span key={h}>{hourName(h)}</span>)}</div>
      <ul class="act-legend">
        {groups.map((g) => <li key={g}><i data-who={g} aria-hidden="true" />{GROUP_NAME[g]}</li>)}
        {trouble && <li><span class="act-mark" aria-hidden="true">!</span>Not allowed or failed</li>}
      </ul>
    </div>
  );
}

function HourBar({ hour: h, max, stop, on, dim, onPress }: { hour: Hour; max: number; stop: boolean; on: boolean; dim: boolean; onPress: () => void }) {
  const label = `${hourName(h.hour)} to ${hourName(h.hour + 1)}: ${hourWords(h)}`;
  const { anchor, tip } = useTooltip({ label, always: true, above: true, disabled: !h.total });
  if (!h.total) return <span class="act-hour" />;
  delete anchor["aria-describedby"];
  delete anchor.title;
  return (
    <>
      <button type="button" class="act-hour" data-hour={h.hour} {...anchor} aria-label={label} aria-pressed={on} data-dim={dim && !on ? "" : undefined} tabIndex={stop ? 0 : -1} onClick={onPress}>
        {(h.denied > 0 || h.failed > 0) && <span class="act-mark" aria-hidden="true">!</span>}
        <span class="act-stack" aria-hidden="true" style={{ "--h": `${Math.max(4, (h.total / max) * 100)}%` } as JSX.CSSProperties}>
          {[...GROUPS].reverse().filter((g) => h.by[g] > 0).map((g) => <i key={g} data-who={g} style={{ flexGrow: h.by[g] }} />)}
        </span>
      </button>
      {tip}
    </>
  );
}
