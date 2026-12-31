// Months and year: a month as a calendar or a year as its weeks, what it comes to beside the time before it, and the hours of the day
// or week that is pressed. A page of its own over the section it was opened from (App.tsx); it changes nothing but an hour the person
// puts right here.
import { Button, Chip, ChipGroup, Empty, ErrorNote, IconButton, Segmented } from "@mini/kit";
import { homeWeek } from "@mini/types/region";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { download } from "../BackupView";
import { type ActAll, categoryName, type Row } from "../core";
import { focusSoon } from "../focusSoon";
import { hoursToCsv } from "../hoursCsv";
import { useProjects } from "../projects/useProjects";
import { MoreMenu } from "../MoreMenu";
import { addDays, dayWord } from "../planTimes";
import { earlierOf, weekStart } from "../review/reviewModel";
import { isTyping } from "../shortcuts";
import { dayOf } from "../todayGlanceModel";
import { colourOf, hoursWord } from "../usual/model";
import { HourList, Value } from "./HourList";
import { MonthGrid, useGoTo } from "./MonthGrid";
import { average, between, bounds, byDay, countsOf, daysWord, firstDay, headline, isClosed, isYear, laterOf, look, lookText, type Look, moved, type Period, periodName, periodOf, quietWords, resultOf, scoreOf, spanWords, stepPeriod, valueVersus, valueWord, versus, yearQuarters } from "./monthsModel";
import { YearGrid } from "./YearGrid";
import "../patterns.css";
import "../patterns-compare.css";
import "../usual/usual.css";
import "./months.css";

/** From this many closed hours on, a month beside another one says something. */
const ENOUGH = 3;
const COPIED_MS = 1500;

export interface MonthsProps {
  period: Period; setPeriod: (period: Period) => void;
  loaded: boolean; /** Why the hours could not be read. */ error: string; onAgain: () => void;
  hours: Row[]; /** The most hours App reads at once; the ones before them are read here. */ limit: number; call: <T>(action: string, input?: object) => Promise<T>;
  now: Date; workspace: string | undefined; backTo: string; onBack: () => void; onReview: (week: string) => void; onToday: () => void; actAll: ActAll;
}

/** The hours before the ones App holds, for someone with years of them. */
function useOlder(hours: Row[], limit: number, call: MonthsProps["call"]): { hours: Row[]; reading: boolean; failed: boolean } {
  const [older, setOlder] = useState<{ of: Row[]; rows: Row[]; failed?: boolean } | null>(null), many = hours.length >= limit;
  useEffect(() => {
    if (!many) return;
    let on = true;
    void (async () => {
      const rows = new Map<string, Row>(), known = new Set(hours.map((h) => h.id));
      try {
        for (let to = String(hours[hours.length - 1]?.date ?? ""); to;) {
          const { hours: some } = await call<{ hours: Row[] }>("hour.list", { to, limit }), last = String(some[some.length - 1]?.date ?? ""), had = rows.size;
          for (const h of some) if (!known.has(h.id)) rows.set(h.id, h);
          to = some.length >= limit && last < to && rows.size > had ? last : "";
        }
        if (on) setOlder({ of: hours, rows: [...rows.values()] });
      } catch { if (on) setOlder({ of: hours, rows: [...rows.values()], failed: true }); }
    })();
    return () => { on = false; };
  }, [hours, many]);
  const all = useMemo(() => {
    if (!many || !older) return hours;
    const known = new Set(hours.map((h) => h.id));
    return [...hours, ...older.rows.filter((r) => !known.has(r.id))];
  }, [hours, older, many]);
  return { hours: all, reading: many && older?.of !== hours && !older, failed: !!older?.failed };
}

export function MonthsPage(props: MonthsProps) {
  const { loaded, error, onAgain, backTo, onBack } = props, top = useRef<HTMLDivElement>(null);
  useEffect(() => focusSoon(() => top.current?.querySelector<HTMLElement>("button")), []);
  return <div class="mo">
    <div class="mo-back" ref={top}><Button size="sm" kind="ghost" icon="left" onClick={onBack}>Back to {backTo}</Button></div>
    {loaded ? <Months {...props}/> : <section>{error
      ? <div class="mo-trouble"><h2>Months and year</h2><p>Your hours could not be read, so there is nothing to show yet. None of them was changed.</p><Button onClick={onAgain}>Try again</Button></div>
      : <p class="quiet" aria-busy="true">Reading your hours…</p>}</section>}
  </div>;
}

function Months({ period, setPeriod, hours: held, limit, call, now, onBack, onReview, onToday, actAll }: MonthsProps) {
  const today = dayOf(now), { first, off } = homeWeek(), year = isYear(period), older = useOlder(held, limit, call);
  const days = useMemo(() => byDay(older.hours), [older.hours]), begin = useMemo(() => firstDay(days), [days]);
  const [picked, setPicked] = useState(""), [open, setOpen] = useState(""), [stop, setStopDay] = useState("");
  const box = useRef<HTMLDivElement>(null), side = useRef<HTMLElement>(null), asked = useRef(false);
  const { from, to } = bounds(period), whole = useMemo(() => countsOf(between(days, from, to).filter(isClosed)), [days, from, to]);
  const category = picked, l = useMemo(() => look(days, period, today, category), [days, period, today, category]);
  const quarters = useMemo(() => (year ? yearQuarters(days, period, first, category) : []), [days, period, year, first, category]);

  // Where Tab comes to: the day last looked at, else today, else the last day of the month that has an hour.
  const usual = today >= from && today <= to ? today : l.closed.length ? String(l.closed[l.closed.length - 1]?.date) : from;
  const day = stop >= from && stop <= to ? stop : usual, week = year && quarters.some((q) => q.weeks.some((w) => w.start === stop)) ? stop : weekStart(day, first);
  const setStop = (at: string, focus: boolean) => {
    asked.current = focus; setStopDay(at);
    if (!year && periodOf(at, false) !== period) { setOpen(""); setPeriod(periodOf(at, false)); }
  };
  useGoTo(box, year ? "data-week" : "data-date", year ? week : day, asked);
  const latest = period >= periodOf(today, year), earliest = !begin || period <= periodOf(begin, year);
  const turn = (n: number, focus = false) => {
    if ((n > 0 && latest) || (n < 0 && earliest)) return;
    const next = stepPeriod(period, n), end = bounds(next);
    // The same day of the other month, as far as it has one.
    const same = year ? weekStart(end.from, first) : earlierOf(`${next}-${day.slice(8)}`, end.to);
    asked.current = focus; setStopDay(earlierOf(same, today)); setOpen(""); setPeriod(next);
  };
  const view = (v: string) => { setOpen(""); if (v === "year") { setStopDay(weekStart(day, first)); setPeriod(period.slice(0, 4)); } else toMonth(laterOf(week, from)); };
  const toMonth = (date: string) => { const at = earlierOf(date, today); setOpen(""); setStopDay(at); setPeriod(periodOf(at, false)); };
  const show = (at: string) => { setOpen(open === at ? "" : at); if (open !== at) requestAnimationFrame(() => side.current?.scrollIntoView?.({ block: "nearest" })); };
  const close = () => { setOpen(""); asked.current = true; };

  const keys = useRef({ turn, onBack, close, open });
  keys.current = { turn, onBack, close, open };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || isTyping(e.target) || document.querySelector("dialog[open], [role=menu]")) return;
      // These use the arrows themselves.
      if (e.key !== "Escape" && e.target instanceof Element && e.target.closest("[role=radiogroup], .sections")) return;
      const k = keys.current;
      if (e.key === "Escape") { if (k.open) k.close(); else k.onBack(); }
      else if (e.key === "ArrowLeft") k.turn(-1);
      else if (e.key === "ArrowRight") k.turn(1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const { of } = useProjects(), [copied, setCopied] = useState<"" | "yes" | "no">("");
  useEffect(() => { if (!copied) return; const t = setTimeout(() => setCopied(""), copied === "yes" ? COPIED_MS : 6000); return () => clearTimeout(t); }, [copied]);
  const copy = () => {
    if (!navigator.clipboard?.writeText) { setCopied("no"); return; }
    navigator.clipboard.writeText(lookText(l, today, category, off)).then(() => setCopied("yes"), () => setCopied("no"));
  };
  const save = () => download(`capital-${period}${category ? `-${categoryName(category).toLowerCase().replace(/[^a-z]+/g, "-")}` : ""}.csv`, hoursToCsv(between(days, from, to, category), (h) => of(h)?.name), "text/csv;charset=utf-8");

  if (!begin && !older.reading) return <section><Empty icon="cal" title="Your months fill up as you close hours" sub="Each closed hour shows here on its day, with what it was for and the value you gave it." action={<button type="button" class="primary" onClick={onToday}>Go to Today</button>}/></section>;

  const here = periodName(period), kinds = [...whole, ...(category && !whole.some((c) => c.category === category) ? [{ category, hours: 0 }] : [])];
  const openTo = year ? addDays(open, 6) : open, openRows = open ? between(days, laterOf(open, from), earlierOf(openTo, to), category) : [];
  return <div ref={box}>
    <section class="mo-head" aria-labelledby="mo-h">
      <div class="card-head">
        <div class="week-nav"><IconButton icon="left" label={year ? "Earlier year" : "Earlier month"} disabled={earliest} onClick={() => turn(-1)}/><IconButton icon="right" label={year ? "Later year" : "Later month"} disabled={latest} onClick={() => turn(1)}/>
          <h2 id="mo-h" aria-live="polite">{here}</h2>{!latest && <Button size="sm" onClick={() => { setOpen(""); setStopDay(year ? weekStart(today, first) : today); setPeriod(periodOf(today, year)); }}>{year ? "This year" : "This month"}</Button>}</div>
        <div class="mo-acts"><Segmented kind="choice" label="Show a month or a year" items={[{ value: "month", label: "Month" }, { value: "year", label: "Year" }]} value={year ? "year" : "month"} onChange={view}/>
          {l.closed.length > 0 && <Button size="sm" icon={copied === "yes" ? "check" : "copy"} onClick={copy}>{copied === "yes" ? "Copied" : "Copy as text"}</Button>}
          {l.closed.length + l.open.length > 0 && <MoreMenu label={`More for ${here}`} items={[{ label: "Save these hours as CSV", onSelect: save }]}/>}</div>
      </div>
      <p class="sr-only" role="status">{copied === "yes" ? `${here} copied.` : ""}</p>
      {copied === "no" && <ErrorNote error="Copying was not possible here. Save the hours as CSV from the menu beside it."/>}
      <p class="mini-home-figure">{headline(l)}{category && <span class="mo-only"> · {categoryName(category)}</span>}</p>
      <Sum l={l} few={l.closed.length > 0 && l.closed.length < ENOUGH && !category} category={category} going={<Going days={days} period={period} go={toMonth}/>}/>
      {(older.reading || older.failed) && <p class="quiet mo-sub" role="status">{older.reading ? "Reading your earlier hours…" : "Your earliest hours could not be read, so the first months may be short."}</p>}
    </section>
    <section class="mo-cal" aria-label={year ? `The weeks of ${here}` : `The days of ${here}`}>
      {(kinds.length > 1 || category) && <ChipGroup label="Show one category">
        <Chip pressed={!category} count={whole.reduce((n, c) => n + c.hours, 0)} onClick={() => setPicked("")}>All</Chip>
        {kinds.map((c) => <Chip key={c.category} pressed={category === c.category} count={c.hours} lead={<i class="mo-dot" data-cat={colourOf(c.category)}/>} onClick={() => setPicked(category === c.category ? "" : c.category)}>{categoryName(c.category)}</Chip>)}
      </ChipGroup>}
      <div class="mo-cols">
        <div class="mo-grid">
          {year ? <YearGrid quarters={quarters} today={today} open={open} stop={week} setStop={setStop} onOpen={show} onTurn={(n) => turn(n, true)}/>
            : <MonthGrid days={days} period={period} today={today} first={first} category={category} open={open} stop={day} setStop={setStop} onOpen={show} onTurn={(n) => turn(n, true)}/>}
          <p class="mo-key">{year ? "The taller a week, the more hours it held. Under it stand its hours and their average value." : "Each bar is an hour. The taller it is, the higher its value."}{l.open.length > 0 && !year && " Outlined ones are still open."}</p>
        </div>
        <aside ref={side} class="mo-side" aria-label={open ? (year ? `Week of ${spanWords(open, openTo, today)}` : dayWord(open, today)) : `Worth remembering from ${here}`}>
          {open ? <OpenDay key={open} from={open} to={openTo} year={year} rows={openRows} today={today} now={now} actAll={actAll} onClose={close}
            more={year ? <><Button size="sm" onClick={() => toMonth(laterOf(open, from))}>Open {periodName(periodOf(laterOf(open, from), false), true)}</Button><Button size="sm" onClick={() => onReview(open)}>Review this week</Button></> : null}/>
            : <Remember l={l} today={today} off={off} go={(date) => show(year ? weekStart(date, first) : date)}/>}
        </aside>
      </div>
    </section>
    {l.went.length > 0 && <Went l={l} category={category}/>}
  </div>;
}

/** The numbers of the month, each beside the time before. A month that has only just begun says so instead. */
function Sum({ l, few, category, going }: { l: Look; few: boolean; category: string; going: ComponentChildren }) {
  if (!l.closed.length) return <><p class="quiet mo-sub">{l.open.length ? `${hoursWord(l.open.length)} ${l.open.length === 1 ? "is" : "are"} planned${l.over ? " and not closed out" : ""}.` : category ? "Nothing of this category. Choose All to see the others." : "A rest counts too."}</p>{!category && going}</>;
  const lived = new Set(l.closed.map((h) => h.date)).size, value = valueVersus(l), change = category ? "" : moved(l);
  return <>
    <p class="quiet mo-sub">{few ? "This page says more once a few more hours are closed." : `${versus(l)}${change ? ` ${change}` : ""}`}</p>
    <dl class="kpis" aria-label={`${periodName(l.period)} in numbers`}>
      <div class="kpi"><dt class="kpi-l">Average value</dt><dd class="kpi-v">{l.average === null ? <><span aria-hidden="true">–</span><span class="sr-only">No value yet</span></> : <>{valueWord(Math.round(l.average * 10) / 10)}<span class="pt-of"> of 5</span></>}</dd>{value && !few && <dd class="pt-vs">{value}</dd>}</div>
      <div class="kpi"><dt class="kpi-l">With an output</dt><dd class="kpi-v">{l.withOutput}<span class="pt-of"> of {l.closed.length}</span></dd></div>
      <div class="kpi"><dt class="kpi-l">Days with an hour</dt><dd class="kpi-v">{lived}<span class="pt-of"> of {lived + l.quiet.days.length}</span></dd></div>
      <div class="kpi"><dt class="kpi-l">Longest run</dt><dd class="kpi-v">{l.run ? daysWord(l.run.days) : "–"}</dd>{l.run && l.run.days > 1 && <dd class="pt-vs">{spanWords(l.run.from, l.run.to, l.upTo)}</dd>}</div>
    </dl>
  </>;
}

/** From a month with nothing in it to the nearest one that has something, the earlier one first. */
function Going({ days, period, go }: { days: ReturnType<typeof byDay>; period: Period; go: (date: string) => void }) {
  const { from, to } = bounds(period), dates = [...days].filter(([, rows]) => rows.some(isClosed)).map(([d]) => d).sort();
  const at = dates.filter((d) => d < from).pop() ?? dates.find((d) => d > to);
  return at ? <p class="mo-sub"><Button size="sm" onClick={() => go(at)}>Go to {periodName(periodOf(at, false))}</Button></p> : null;
}

function Remember({ l, today, off, go }: { l: Look; today: string; off: readonly number[]; go: (date: string) => void }) {
  const quiet = quietWords(l, today, off);
  return <div class="mo-remember">
    <h3>Best results</h3>
    {l.best.length ? <ul>{l.best.map((h) => <li key={h.id}><button type="button" class="mo-best" onClick={() => go(String(h.date))}>
      <span class="mo-best-name" dir="auto">{resultOf(h)}</span><span class="mo-hour-sub">{dayWord(String(h.date), today)}</span><Value score={scoreOf(h)}/></button></li>)}</ul>
      : <p class="quiet">Hours you give a value of 4 or 5 stand here.</p>}
    {quiet && <><h3>Days off</h3><p class="quiet">{quiet}</p></>}
    <p class="quiet mo-hint">Press a {isYear(l.period) ? "week" : "day"} to see its hours.</p>
  </div>;
}

function OpenDay({ from, to, year, rows, today, now, actAll, onClose, more }: { from: string; to: string; year: boolean; rows: Row[]; today: string; now: Date; actAll: ActAll; onClose: () => void; more: ComponentChildren }) {
  const closed = rows.filter(isClosed), avg = average(closed), dates = [...new Set(rows.map((h) => String(h.date)))];
  return <div class="mo-open">
    <div class="mo-open-top"><h3>{year ? spanWords(from, to, today) : dayWord(from, today)}</h3><IconButton icon="x" label={year ? "Close this week" : "Close this day"} onClick={onClose}/></div>
    <p class="quiet">{rows.length ? `${closed.length ? `${hoursWord(closed.length)} closed` : "Nothing closed"}${avg === null ? "" : `, value ${valueWord(Math.round(avg * 10) / 10)}${closed.length > 1 ? " on average" : ""}`}` : from > today ? "Nothing is planned yet." : from === today ? "Nothing yet today." : `No hours ${year ? "in this week" : "on this day"}.`}</p>
    {year ? dates.map((d) => <div key={d} class="mo-open-day"><h4>{dayWord(d, today)}</h4><HourList rows={rows.filter((h) => h.date === d)} now={now} actAll={actAll}/></div>) : rows.length > 0 && <HourList rows={rows} now={now} actAll={actAll}/>}
    {more && <div class="mo-open-acts">{more}</div>}
  </div>;
}

/** Where the time went: one line for each category, on one scale, with a mark where the time before stood. */
function Went({ l, category }: { l: Look; category: string }) {
  const most = Math.max(1, ...l.went.map((c) => Math.max(c.hours, c.before))), beside = !l.before.none && l.went.some((c) => c.before > 0), then = periodName(l.before.period, !isYear(l.period));
  return <section class="mo-went-card"><h2>Where your time went</h2>
    <ul class="mo-went">{l.went.map((c) => {
      const d = c.hours - c.before;
      return <li key={c.category} class={category && category !== c.category ? "is-aside" : undefined}>
        <span class="mo-went-name"><i class="mo-dot" data-cat={colourOf(c.category)} aria-hidden="true"/>{categoryName(c.category)}</span>
        <span class="mo-went-nums"><b>{hoursWord(c.hours)}</b><span class="mo-share">{c.share}%</span>{beside && <span class="mo-diff">{d === 0 ? "as before" : `${d > 0 ? "+" : "\u2212"}${Math.abs(d)}`}<span class="sr-only">{d === 0 ? "" : ` against ${then}`}</span></span>}</span>
        <span class="mo-went-bar" aria-hidden="true"><span data-cat={colourOf(c.category)} style={{ width: `${(c.hours / most) * 100}%` }}/>{beside && c.before > 0 && <i style={{ insetInlineStart: `${(c.before / most) * 100}%` }}/>}</span>
      </li>;
    })}</ul>
    {beside && <p class="mo-key" aria-hidden="true"><i class="mo-mark"/>{l.before.whole ? then : `The same days of ${then}`}</p>}
  </section>;
}
