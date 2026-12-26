// The last seven days beside the seven before them, by who and by app. Counted by the host over two stretches of the log
// (`GET /activity/stats?windows=`). The newer week is the very one "Last 7 days" lists, so a pressed row shows as many events
// below as it says. Where the log is too short to hold the week before, it says so and shows this week alone.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ActivityStats } from "@mini/types";
import { Button, Icon, Stat, useTooltip } from "@mini/kit";
import { api } from "../../api/client";
import { appWords } from "../../state/askWords";
import type { AppNames } from "../common/actors";
import { plural } from "../common/format";
import { useLoad } from "../common/hooks";
import { AppIcon, ErrorState, Loading } from "../common/ui";
import { dayPlain } from "./day";
import type { Filter } from "./logic";
import { GROUPS, GROUP_NAME, comparable, groupOf, moreWords, seen, trendLines, weekWindows, type TrendLine } from "./dayStory";

const APPS = 5;
const WHO_ICON = { you: "user", agent: "agent", app: "box", system: "cpu" } as const;

export function WeekCard({ names, filter, onPick, tick }: { names: AppNames; filter: Filter; onPick: (n: { actor?: Filter["actor"]; app?: string }) => void; tick: number }) {
  const stats = useLoad<ActivityStats>(() => { const w = weekWindows(Date.now()); return api.activityStats(1, { windows: [w.now, w.before].map((x) => x.join(":")).join(",") }); }, [], { cacheKey: "activity:weeks" });
  const seenTick = useRef(tick);
  useEffect(() => { if (seenTick.current === tick) return; seenTick.current = tick; void stats.reload(); }, [tick]);
  const [allApps, setAllApps] = useState(false);
  const [now, before] = stats.data?.windows ?? [];
  const both = !!now && comparable(stats.data?.oldest, now.until);
  const who = useMemo(() => {
    const lines = trendLines(now?.rows ?? [], both ? before?.rows ?? [] : [], (r) => groupOf(r.actor));
    return GROUPS.flatMap((g) => lines.find((l) => l.key === g) ?? []);
  }, [now, before, both]);
  const apps = useMemo(() => trendLines(now?.rows ?? [], both ? before?.rows ?? [] : [], (r) => r.appId), [now, before, both]);
  if (stats.error && !now) return <section class="card act-week"><ErrorState error={stats.error} cause={stats.cause} onRetry={stats.reload} title="Mini cannot compare the weeks" safe="Nothing was changed. The list below still works." /></section>;
  if (!now) return <section class="card act-week" aria-busy="true"><Loading rows={4} /></section>;
  const total = now.rows.reduce((n, r) => n + seen(r), 0), was = (before?.rows ?? []).reduce((n, r) => n + seen(r), 0);
  const oldest = stats.data?.oldest;
  const here = filter.range === "7d", most = Math.max(1, ...who.map((l) => Math.max(l.now, l.before))), mostApp = Math.max(1, ...apps.map((l) => Math.max(l.now, l.before)));
  return (
    <section class="card act-week" aria-label="This week and last week">
      <div class="act-week-head">
        <Stat n={total.toLocaleString()} unit={total === 1 ? "event" : "events"} label={both ? `In the last 7 days, ${moreWords(total, was)}${total === was ? " as" : " than"} in the 7 days before` : "In the last 7 days"} />
        {both && <ul class="act-legend"><li><i class="act-now" aria-hidden="true" />Last 7 days</li><li><i class="act-was" aria-hidden="true" />The 7 days before</li></ul>}
      </div>
      {!both && <p class="act-short muted" role="note"><Icon name="info" size={14} /><span>{typeof oldest === "number" ? `Mini's log here starts on ${dayPlain(oldest)}. It cannot compare two weeks until it holds two whole ones.` : "The log is empty, so there is nothing to compare yet."}</span></p>}
      {total + (both ? was : 0) > 0 && <div class="act-week-cols">
        <Lines title="By who" lines={who} most={most} both={both} name={(k) => GROUP_NAME[k as keyof typeof GROUP_NAME]} icon={(k) => <span class="act-actor" data-who={k}><Icon name={WHO_ICON[k as keyof typeof WHO_ICON]} size={14} /></span>}
          on={(k) => here && filter.actor === k} onPick={(k) => onPick({ actor: here && filter.actor === k ? "all" : k as Filter["actor"] })} />
        <Lines title="By app" lines={allApps ? apps : apps.slice(0, APPS)} most={mostApp} both={both} name={(k) => names[k] ?? appWords(k)} icon={(k) => <AppIcon appId={k} name={names[k] ?? appWords(k)} size={24} />}
          on={(k) => here && filter.app === k} onPick={(k) => onPick({ app: here && filter.app === k ? "" : k })}
          more={apps.length > APPS && <Button size="sm" kind="ghost" onClick={() => setAllApps(!allApps)}>{allApps ? "Show fewer" : `Show ${apps.length - APPS} more`}</Button>} />
      </div>}
    </section>
  );
}

function Lines({ title, lines, most, both, name, icon, on, onPick, more }: { title: string; lines: readonly TrendLine[]; most: number; both: boolean; name: (key: string) => string; icon: (key: string) => ComponentChildren; on: (key: string) => boolean; onPick: (key: string) => void; more?: ComponentChildren }) {
  return (
    <div>
      <h3 class="cap">{title}</h3>
      {lines.length ? <ul class="act-lines" aria-label={title}>{lines.map((l) => <li key={l.key}><Line line={l} most={most} both={both} name={name(l.key)} icon={icon(l.key)} on={on(l.key)} onPress={() => onPick(l.key)} /></li>)}</ul>
        : <p class="muted act-short">No app did anything in these weeks.</p>}
      {more}
    </div>
  );
}

function Line({ line: l, most, both, name, icon, on, onPress }: { line: TrendLine; most: number; both: boolean; name: string; icon: ComponentChildren; on: boolean; onPress: () => void }) {
  const label = both ? `${name}: ${plural(l.now, "event")} in the last 7 days, ${l.before.toLocaleString()} in the 7 days before, ${moreWords(l.now, l.before)}` : `${name}: ${plural(l.now, "event")} in the last 7 days`;
  const { anchor, tip } = useTooltip({ label, always: true, above: true });
  delete anchor["aria-describedby"];
  delete anchor.title;
  const share = (n: number) => ({ "--share": `${(n / most) * 100}%` }) as JSX.CSSProperties;
  return (
    <>
      <button type="button" {...anchor} aria-label={label} aria-pressed={on} onClick={onPress}>
        {icon}
        <span class="name">{name}</span>
        <span class="count num">{l.now.toLocaleString()}</span>
        {both && <span class="change num">{moreWords(l.now, l.before)}</span>}
        <span class="act-pairbar" aria-hidden="true"><i class="act-now" style={share(l.now)} />{both && <i class="act-was" style={share(l.before)} />}</span>
      </button>
      {tip}
    </>
  );
}
