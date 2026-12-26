// The year: twelve small months, each day shaded by how many events are on it (year.ts). One day is picked, today to begin with, and
// what is on it stands beside the months; the pointer resting on another day shows that one for a moment. A press on a day picks it, a
// second one opens it, and so does its button. Nothing is changed here: the week and the day are for that.
// From the keyboard the year is one Tab stop: the arrows go by day and by week, also into the next month and year, and Enter opens the day.
import type { ComponentChildren, Ref } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, HoverCard, Icon, Pill, useSettle } from "@mini/kit";
import { BY_KEY } from "@mini/kit/src/rowStops";
import { iconFor, kindSaid } from "./about";
import { AwayMonthRow, ClashMark, type OpenAway } from "./AwayEvents";
import type { Away } from "./away";
import { dayLabel } from "./freeTime";
import { REPLACED } from "./gridMotion";
import { shortLength } from "./lengths";
import { MINUTE, addDays, dayFromKey, dayKey, startOfDay, statusOf, type Occurrence, type Span, type WeekStart } from "./model";
import { awayOnDay, type AwayItem } from "./otherPlaces";
import { overlayApp, overlayIcon, overlaysOnDay, type OverlayItem } from "./overlays";
import type { TimeMark } from "./whichTime";
import { isWholeDays, lastDayOf } from "./wholeDays";
import { LEVEL_SAID, amountOf, blanksBefore, bookedOn, countYear, daySaid, eventsCount, levelOf, matchesCount, monthTotals, startOfYear, stepDay, stepSaid, stepsOf, wholeAhead, yearSum, type Level, type Step, type YearDay } from "./year";

/** How many events of the picked day are listed before "N more", how many while the pointer rests on a day, and how many whole days ahead. */
const LISTED = 8, PEEKED = 4, AHEAD = 5;
/** The pointer rests this long on a first day before its card shows; from one day to the next it goes at once. */
const REST_MS = 160;

export interface YearViewProps {
  /** Every midnight of the year shown. */
  days: readonly number[];
  /** The day that is picked: the one the whole schedule stands on. */
  picked: number;
  onPick(day: number): void;
  weekStart: WeekStart;
  /** What is on in the year, as the search and the project leave it. */
  entries: readonly Occurrence[];
  overlays: OverlayItem[];
  /** Times someone asks about, which are no events yet (whichTime.ts). */
  marks: readonly TimeMark[];
  onOpenMark(question: string): void;
  /** The person's own events in their other workspaces (Labs): only known around the picked day, so they are listed there and never shaded. */
  elsewhere: readonly AwayItem[];
  onOpenElsewhere: OpenAway;
  clash: ReadonlyMap<string, string>;
  /** Who said they are away, and what is said of one day (AwayView.tsx, OpenHoursView.tsx); null when nothing is. */
  away: readonly Away[];
  says: ComponentChildren;
  now: number;
  hour12: boolean;
  /** An event's time in the words of the Agenda. */
  timeSaid(at: Span, day: number): string;
  onOpen(o: Occurrence): void;
  onOpenItem(it: OverlayItem, at: HTMLElement): void;
  onOpenDay(day: number): void;
  onOpenMonth(day: number): void;
  /** Everything has been read: until then no day is said to have nothing on it. */
  read: boolean;
  search: string;
  rootRef?: Ref<HTMLElement>;
}

const LONG = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });
const MONTH = new Intl.DateTimeFormat(undefined, { month: "long" });
const LETTER = new Intl.DateTimeFormat(undefined, { weekday: "narrow" });
const SHORT = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const LIST = new Intl.ListFormat(undefined, { type: "conjunction" });

/** What stands on a day, in the order it is listed: whole days first, then by the clock. */
const onDay = (entries: readonly Occurrence[], day: number): Occurrence[] => {
  const next = addDays(day, 1);
  return entries.filter((o) => o.value.start < next && o.value.end > day)
    .sort((a, b) => Number(isWholeDays(b.value)) - Number(isWholeDays(a.value)) || a.value.start - b.value.start || (a.id < b.id ? -1 : 1));
};
/** "Busy, 4 events, 5 h", the line under a day's name. */
function loadSaid(on: readonly Occurrence[], day: number, level: Level, search: string): string {
  const timed = on.filter((o) => !isWholeDays(o.value)), booked = bookedOn(timed.map((o) => o.value), day);
  if (search) return on.length > 0 ? matchesCount(on.length) : "No match";
  if (timed.length === 0) return on.length > 0 ? "Nothing at a set time" : LEVEL_SAID[0];
  return [LEVEL_SAID[level], eventsCount(timed.length), booked >= MINUTE ? shortLength(booked) : ""].filter(Boolean).join(" · ");
}

export function YearView(p: YearViewProps) {
  const { days, picked, onPick, weekStart, entries, now, search, read } = p;
  const first = days[0] ?? startOfYear(picked), year = new Date(first).getFullYear(), today = startOfDay(now);
  const counts = useMemo(() => countYear(entries, days), [entries, days]);
  const searching = search !== "", steps = useMemo(() => stepsOf(counts, searching), [counts, searching]);
  /** The shade of the picked day, and of one the pointer rests on. */
  const levelAt = (day: number): Level => { const d = counts.find((x) => x.day === day); return d ? levelOf(amountOf(d, searching), steps) : 0; };
  const totals = useMemo(() => monthTotals(entries, first), [entries, first]);
  const ahead = useMemo(() => wholeAhead(entries, !searching && today > first && today <= (days.at(-1) ?? first) ? today : first), [entries, first, days, today, searching]);
  // The names of who is away, by day.
  const awayBy = useMemo(() => {
    const by = new Map<number, string[]>(), last = days.at(-1) ?? first;
    for (const a of p.away) {
      const from = dayFromKey(a.from), to = dayFromKey(a.to);
      if (from === null || to === null) continue;
      for (let d = Math.max(from, first); d <= Math.min(to, last); d = addDays(d, 1)) {
        const names = by.get(d) ?? [], name = a.mine ? "you" : a.person.name;
        if (!names.includes(name)) by.set(d, a.mine ? [name, ...names] : [...names, name]);
      }
    }
    return by;
  }, [p.away, days, first]);

  const body = useRef<HTMLDivElement>(null);
  useSettle(body, year, REPLACED);
  // A key moved the pick: the keyboard goes along, also to a year that was not drawn yet.
  const byKey = useRef(false);
  useLayoutEffect(() => {
    const cell = body.current?.querySelector<HTMLElement>(`.year-day[data-day="${dayKey(picked)}"]`);
    // So it does when today is asked for while it is on a day.
    const inside = document.activeElement !== cell && !!document.activeElement?.closest(".year-days");
    if (byKey.current || inside) { byKey.current = false; cell?.focus(BY_KEY); }
    // Its month first, so that its name is in sight too where there is room for it.
    cell?.closest(".year-month")?.scrollIntoView?.({ block: "nearest" });
    cell?.scrollIntoView?.({ block: "nearest" });
  }, [picked]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.altKey || e.shiftKey) return;
    const day = dayFromKey((e.target as HTMLElement).closest<HTMLElement>(".year-day")?.dataset.day ?? "");
    const to = day === null ? null : stepDay(e, day, weekStart, getComputedStyle(e.currentTarget as HTMLElement).direction === "rtl");
    if (to === null) return;
    e.preventDefault();
    if (to === picked) return;
    byKey.current = true;
    onPick(to);
  };
  /** The day that was picked before this press began: a press on it opens it. */
  const wasPicked = useRef<number | null>(null);
  const latest = useRef(p);
  latest.current = p;
  // 365 days are drawn again only when something on them changes, not with every tick of the clock.
  const months = useMemo(() => {
    const act = (e: MouseEvent, day: number) => {
      // From the keyboard the day was picked as it got the focus, so Enter opens it. A finger or a mouse picks first.
      if (e.detail === 0 || wasPicked.current === day) latest.current.onOpenDay(day);
      else latest.current.onPick(day);
    };
    return Array.from({ length: 12 }, (_, m) => {
      const start = new Date(year, m, 1).getTime(), blanks = blanksBefore(start, weekStart), total = totals[m] ?? 0, here = picked >= start && picked < new Date(year, m + 1, 1).getTime();
      const name = MONTH.format(start), inMonth = counts.filter((d) => new Date(d.day).getMonth() === m);
      return (
        <section key={m} class={`year-month${start <= today && today < new Date(year, m + 1, 1).getTime() ? " this-month" : ""}`} aria-label={`${name} ${year}`}>
          <h2><button type="button" class="year-name" tabIndex={here ? 0 : -1} title={`Open ${name}`} aria-label={`Open ${name} ${year}${read ? `, ${total > 0 ? eventsCount(total) : "nothing planned"}` : ""}`} onClick={() => latest.current.onOpenMonth(here ? latest.current.picked : start)}>
            <span>{name}</span>{total > 0 && <span class="year-total" aria-hidden="true">{total}</span>}
          </button></h2>
          <div class="year-week" aria-hidden="true">{Array.from({ length: 7 }, (_, i) => <span key={i}>{LETTER.format(new Date(2024, 0, 7 + weekStart + i))}</span>)}</div>
          <div class="year-days">
            {inMonth.map((d, i) => <DayCell key={i} d={d} col={(blanks + i) % 7} blanks={i === 0 ? blanks : 0} level={levelOf(amountOf(d, searching), steps)} searching={searching} today={d.day === today} picked={d.day === picked}
              away={awayBy.get(d.day)} read={read} joins={(by) => ({ before: i > 0 && by(inMonth[i - 1]), after: i < inMonth.length - 1 && by(inMonth[i + 1]) })} awayBy={awayBy} onPress={act} />)}
          </div>
        </section>
      );
    });
  }, [counts, steps, totals, awayBy, picked, today, year, weekStart, read, searching]);
  const hasWhole = counts.some((d) => d.whole.length > 0);
  return (
    <section class="year" aria-label={`Year ${year}`} ref={p.rootRef}>
      <div class="year-main">
        <div class="year-top">
          {read && <p class="year-sum">{sumSaid(p, year, counts, totals, today)}</p>}
          <Legend steps={steps} searching={searching} whole={hasWhole} away={awayBy.size > 0} today={today >= first && today <= (days.at(-1) ?? first)} />
        </div>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: hears the arrows of the days in it, which are buttons */}
        <div class="year-months" ref={body} onKeyDown={onKeyDown} onPointerDown={() => { wasPicked.current = picked; }}>{months}</div>
      </div>
      <PickedDay {...p} level={levelAt(picked)} today={today} ahead={ahead} />
      <Peek root={body} props={latest} level={levelAt} awayBy={awayBy} />
    </section>
  );
}

interface DayCellProps {
  d: YearDay; col: number; blanks: number; level: Level; searching: boolean; today: boolean; picked: boolean; away: string[] | undefined; read: boolean;
  /** Whether what is true of this day is also true of the ones beside it: a span is drawn as one line over them. */
  joins: (by: (d: YearDay | undefined) => boolean) => { before: boolean; after: boolean };
  awayBy: ReadonlyMap<number, string[]>;
  onPress: (e: MouseEvent, day: number) => void;
}
function DayCell({ d, col, blanks, level, searching, today, picked, away, read, joins, awayBy, onPress }: DayCellProps) {
  const said = [LONG.format(d.day), today ? "today" : "", read || d.events > 0 || d.whole.length > 0 ? daySaid(d, level, searching) : "", away ? `${LIST.format(away)} away` : ""].filter(Boolean).join(", ");
  const line = (kind: string, by: (x: YearDay | undefined) => boolean) => {
    const { before, after } = joins(by);
    return <i class={`${kind}${before && col > 0 ? " on" : ""}${after && col < 6 ? " goes" : ""}`} />;
  };
  return (
    <button type="button" class="year-day" data-day={dayKey(d.day)} data-level={level} data-today={today ? "" : undefined} data-picked={picked ? "" : undefined} tabIndex={picked ? 0 : -1}
      aria-current={today ? "date" : undefined} aria-label={said} style={blanks > 0 ? { gridColumnStart: blanks + 1 } : undefined} onClick={(e) => onPress(e, d.day)}>
      <span class="year-num">{new Date(d.day).getDate()}</span>
      {(d.whole.length > 0 || away) && <span class="year-lines">
        {d.whole.length > 0 && line("whole", (x) => !!x && x.whole.some((t) => d.whole.includes(t)))}
        {away && line("away", (x) => !!x && (awayBy.get(x.day) ?? []).some((n) => away.includes(n)))}
      </span>}
    </button>
  );
}

/** One or two sentences about the year: the busiest month, and the days that are still open. */
function sumSaid({ entries, days, search }: YearViewProps, year: number, counts: readonly YearDay[], totals: readonly number[], today: number): string {
  if (search) {
    const n = counts.filter((d) => d.events > 0 || d.whole.length > 0).length;
    return n === 0 ? `No event in ${year} matches “${search}”.` : `“${search}” matches on ${n} ${n === 1 ? "day" : "days"} in ${year}.`;
  }
  if (entries.length === 0) return `Nothing is planned in ${year}.`;
  const first = days[0] ?? today, last = days.at(-1) ?? today, going = today > first && today <= last, over = last < today;
  const { busiest, most, open, run } = yearSum(counts, totals, going ? today : first);
  const names = busiest.map((m) => MONTH.format(new Date(year, m, 1)));
  const busy = names.length === 0 ? "" : names.length === 1 ? `${names[0]} is the busiest month, with ${eventsCount(most)}.` : `${LIST.format(names)} are the busiest months, with ${eventsCount(most)} each.`;
  const rest = open === 0 ? (going ? "Every day left has something planned." : "Every day has something planned.")
    : `${open} ${open === 1 ? "day" : "days"}${going ? " from today" : ""} ${over ? "had" : open === 1 ? "has" : "have"} nothing planned${run ? `, the longest stretch ${SHORT.formatRange(run.start, run.end)}` : ""}.`;
  return [busy, rest].filter(Boolean).join(" ");
}

function Legend({ steps, searching, whole, away, today }: { steps: readonly Step[]; searching: boolean; whole: boolean; away: boolean; today: boolean }) {
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets.
    <ul role="list" class="year-legend" aria-label="What the shades mean">
      {steps.map((s) => <li key={s.level}><span class="year-day swatch" data-level={s.level} aria-hidden="true" /><span>{searching ? (steps.length === 1 ? "Match" : <span class="year-range">{stepSaid(s)}{s.to === 1 ? " match" : " matches"}</span>) : <>{LEVEL_SAID[s.level]}<span class="year-range"> {stepSaid(s)}</span></>}</span></li>)}
      {whole && <li><span class="year-day swatch" data-level="0" aria-hidden="true"><span class="year-lines"><i class="whole" /></span></span>All day</li>}
      {away && <li><span class="year-day swatch" data-level="0" aria-hidden="true"><span class="year-lines"><i class="away" /></span></span>Away</li>}
      {today && <li><span class="year-day swatch" data-level="0" data-today="" aria-hidden="true" />Today</li>}
    </ul>
  );
}

/** What is on the picked day, with the way into it, and under it the whole days still to come. */
function PickedDay({ picked, today, level, ahead, entries, overlays, marks, elsewhere, clash, says, search, now, hour12, read, timeSaid, onOpen, onOpenItem, onOpenMark, onOpenElsewhere, onOpenDay, onPick }: YearViewProps & { level: Level; today: number; ahead: Occurrence[] }) {
  const on = useMemo(() => onDay(entries, picked), [entries, picked]);
  const others = useMemo(() => { const o = overlaysOnDay(overlays, picked); return [...o.allDay, ...o.timed]; }, [overlays, picked]);
  const asked = marks.filter((m) => m.start < addDays(picked, 1) && m.end > picked), away = awayOnDay(elsewhere, picked);
  // The same list never runs away: the day itself shows all of it.
  const rows = [...on.map((o) => ({ o })), ...away.map((a) => ({ a })), ...asked.map((m) => ({ m })), ...others.map((it) => ({ it }))];
  const shown = rows.length === LISTED + 1 ? rows : rows.slice(0, LISTED), more = rows.length - shown.length;
  const soon = ahead.filter((o) => !on.some((x) => x.id === o.id)).slice(0, AHEAD), title = LONG.format(picked);
  return (
    <aside class="year-side" aria-label="The day picked">
      <section class="year-picked" data-day={dayKey(picked)} aria-label={title}>
        <header>
          <div class="year-about">
            <div class="year-picked-name"><h2>{title}</h2>{picked === today && <Pill kind="progress">Today</Pill>}</div>
            {(read || on.length > 0) && <p class="year-load"><span class="year-day swatch" data-level={level} aria-hidden="true" />{loadSaid(on, picked, level, search)}</p>}
          </div>
          <Button size="sm" class="year-open" title="Open this day (D)" label={`Open ${title}`} onClick={() => onOpenDay(picked)}>Open day</Button>
        </header>
        {says && <div class="agenda-says">{says}</div>}
        {rows.length > 0 && <ul>
          {shown.map((row) => {
            if ("a" in row) return <li key={row.a.key}><AwayMonthRow item={row.a} day={picked} now={now} hour12={hour12} clash={clash.get(row.a.key)} tabIndex={0} onOpen={onOpenElsewhere} /></li>;
            if ("m" in row) return (
              <li key={row.m.id}><button type="button" class="year-ev ov" data-event={row.m.question} onClick={() => onOpenMark(row.m.question)}>
                <span class="year-tile"><Icon name="cal" size={13} /></span><span class="year-words"><span class="t">{row.m.title}?</span><span class="year-when">{timeSaid(row.m, picked)}<span class="sr-only">, {row.m.spoken}</span></span></span>
              </button></li>
            );
            if ("it" in row) return (
              <li key={row.it.id}><button type="button" class={`year-ev ov ${row.it.source}`} title={`Open in ${overlayApp(row.it)}`} onClick={(e) => onOpenItem(row.it, e.currentTarget)}>
                <span class="year-tile"><Icon name={overlayIcon(row.it)} size={13} /></span><span class="year-words"><span class="t">{row.it.title}</span><span class="year-when">{overlayApp(row.it)}{row.it.detail ? ` · ${row.it.detail}` : ""}</span></span>
              </button></li>
            );
            const o = row.o, v = o.value, clashes = clash.get(o.id);
            return (
              <li key={o.id}><button type="button" class={`year-ev ${v.kind} ${statusOf(v, now)}`} data-event={o.eventId} data-occ={o.id} title={clashes} onClick={() => onOpen(o)}>
                <span class="year-tile" title={kindSaid(v)}><Icon name={iconFor(v)} size={13} /></span>
                <span class="year-words"><span class="sr-only">{kindSaid(v)}, </span><span class="t">{v.title}</span><span class="year-when">{timeSaid(v, picked)}{o.private ? " · Only me" : ""}</span></span>
                {clashes && <><ClashMark words={clashes} /><span class="sr-only">, {clashes}</span></>}
              </button></li>
            );
          })}
        </ul>}
        {more > 0 && <button type="button" class="year-more" aria-label={`${more} more on ${title}`} onClick={() => onOpenDay(picked)}>{more} more</button>}
      </section>
      {soon.length > 0 && <section class="year-ahead" aria-label={search ? "Whole days that match" : "Whole days ahead"}>
        <h3>{search ? "Whole days that match" : "Whole days ahead"}</h3>
        <ul>{soon.map((o) => {
          const last = lastDayOf(o.value);
          return <li key={o.id}><button type="button" onClick={() => onPick(Math.max(startOfDay(o.value.start), startOfYear(picked)))}>
            <span class="t">{o.value.title}</span><span class="year-when">{last > o.value.start ? SHORT.formatRange(o.value.start, last) : dayLabel(o.value.start)}</span>
          </button></li>;
        })}</ul>
      </section>}
    </aside>
  );
}

/** What is on a day the pointer rests on. The picked day has its list already, and a finger picks. */
function Peek({ root, props, level, awayBy }: { root: { current: HTMLElement | null }; props: { current: YearViewProps }; level: (day: number) => Level; awayBy: ReadonlyMap<number, string[]> }) {
  const [at, setAt] = useState<{ el: HTMLElement; day: number } | null>(null);
  useEffect(() => {
    const box = root.current;
    if (!box) return;
    let timer = 0, open = false;
    const hide = () => { window.clearTimeout(timer); timer = 0; if (open) { open = false; setAt(null); } };
    const over = (e: PointerEvent) => {
      if (e.pointerType === "touch" || e.buttons > 0) return;
      const el = (e.target as Element).closest<HTMLElement>(".year-day"), day = dayFromKey(el?.dataset.day ?? "");
      window.clearTimeout(timer);
      // Between two days: the card waits a moment before it goes, and does not flicker over the gaps.
      if (!el || day === null || day === props.current.picked) { timer = window.setTimeout(hide, 80); return; }
      timer = window.setTimeout(() => { open = true; setAt({ el, day }); }, open ? 0 : REST_MS);
    };
    box.addEventListener("pointerover", over);
    box.addEventListener("pointerleave", hide);
    box.addEventListener("pointerdown", hide);
    window.addEventListener("keydown", hide, true);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      hide();
      box.removeEventListener("pointerover", over); box.removeEventListener("pointerleave", hide); box.removeEventListener("pointerdown", hide);
      window.removeEventListener("keydown", hide, true); window.removeEventListener("scroll", hide, true); window.removeEventListener("blur", hide);
    };
  }, []);
  // Another year, or a pick from elsewhere, leaves nothing to say about the old day.
  if (!at?.el.isConnected || at.el.dataset.day !== dayKey(at.day)) return null;
  const { entries, overlays, search, read, timeSaid } = props.current;
  const on = onDay(entries, at.day), dated = overlaysOnDay(overlays, at.day), others = dated.allDay.length + dated.timed.length, names = awayBy.get(at.day);
  const shown = on.length === PEEKED + 1 ? on : on.slice(0, PEEKED), more = on.length - shown.length;
  return (
    <HoverCard anchor={at.el} id="year-peek" fits={`${on.length}/${others}`}>
      <div class="year-peek">
        <span class="mini-hovercard-title">{LONG.format(at.day)}</span>
        {(read || on.length > 0) && <span class="year-when">{loadSaid(on, at.day, level(at.day), search)}</span>}
        {shown.map((o) => <span key={o.id} class={`year-peek-ev ${o.value.kind}`}><span class="t">{o.value.title}</span><span class="year-when">{timeSaid(o.value, at.day)}</span></span>)}
        {more > 0 && <span class="year-when">{more} more</span>}
        {others > 0 && <span class="year-when">{others === 1 ? "1 item from another app" : `${others} items from other apps`}</span>}
        {names && <span class="year-when">{LIST.format(names)} away</span>}
      </div>
    </HoverCard>
  );
}
