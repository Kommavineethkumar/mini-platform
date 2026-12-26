// The Journal page (labs, with "A note for today"): a month or a year of days with how much was written in each, the day that is
// picked with its note to read, and what was written on this day before.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, IconButton, Segmented, Skeleton } from "@mini/kit";
import { homeWeek } from "@mini/types/region";
import { bodyOf } from "../connections/peek";
import { useLabSwitch } from "../labSwitch";
import { Markdown, type PictureDraw } from "../markdown";
import { picturePath, pictureRow } from "../pictures/model";
import { PictureBlock, PictureInLine } from "../pictures/PictureViews";
import { LookBack } from "../lookback/LookBack";
import { lookNote, lookTitle, periodOf, type BackTodo, type Span } from "../lookback/model";
import type { Announce } from "../ui/types";
import { LEVEL_WORDS, count, addDays, addMonths, dayInMonth, daysOfMonth, monthName, monthOf, onThisDay, runWords, sumOf, weekStart, weekdays, weeksOf, wrote, type Day } from "./days";
import { dateOf, dayTitle, dayWord } from "./model";
import { MOODS, withoutMood, type Mood } from "./mood";
import { MoodFace, MoodPick } from "./MoodFace";
import { questionFor } from "./questions";
import type { Start } from "./useToday";
import type { JournalLinks, JournalView } from "./useJournal";
import "./journal.css";

/** Pictures in the preview are looked at, not opened. */
const STILL: PictureDraw = {
  row: pictureRow, block: (all, line) => <PictureBlock pictures={all} line={line} />,
  inline: (label, url) => { const path = picturePath(url); return path ? <PictureInLine picture={{ label: label.trim(), path }} /> : null; },
};
const VIEWS: { value: JournalView; label: string }[] = [{ value: "month", label: "Month" }, { value: "year", label: "Year" }, { value: "look", label: "Look back" }];
type YearShows = "words" | "mood";

/** A day in words, with what it holds: for a screen reader and the tip. */
const sayDay = (day: string, e: Day | undefined, today: string): string =>
  [day === today ? `Today, ${dayTitle(day)}` : dayTitle(day), e?.words ? count(e.words, "word") : e && !e.mood ? "a note with nothing in it yet" : e ? "" : "nothing written", e?.mood ? `mood ${e.mood}` : ""].filter(Boolean).join(", ");

function Month({ month, day, days, today, first, go, onOpen }: {
  month: string; day: string; days: ReadonlyMap<string, Day>; today: string; first: number;
  go: (to: { day: string; month: string }) => void; onOpen: (day: string) => void;
}) {
  const grid = useRef<HTMLTableElement>(null), moved = useRef(false);
  const names = useMemo(() => weekdays(first), [first]);
  const stop = monthOf(day) === month ? day : monthOf(today) === month ? today : `${month}-01`;
  // Only a key moves the keyboard to another day; a new month reached by its arrows leaves it there.
  useLayoutEffect(() => { if (moved.current) { moved.current = false; grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus(); } }, [day, month]);
  const may = (d: string) => d <= today || days.has(d);
  const key = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const at = (e.target as HTMLElement).dataset.day;
    if (!at) return;
    const date = Number(at.slice(8)), rtl = getComputedStyle(grid.current ?? document.body).direction === "rtl" ? -1 : 1;
    const ways: Record<string, () => string> = { ArrowLeft: () => addDays(at, -rtl), ArrowRight: () => addDays(at, rtl), ArrowUp: () => addDays(at, -7), ArrowDown: () => addDays(at, 7), Home: () => weekStart(at, first), End: () => addDays(weekStart(at, first), 6),
      PageUp: () => dayInMonth(addMonths(monthOf(at), e.shiftKey ? -12 : -1), date), PageDown: () => dayInMonth(addMonths(monthOf(at), e.shiftKey ? 12 : 1), date) }, to = ways[e.key]?.();
    if (e.key === "Enter") { e.preventDefault(); onOpen(at); return; }
    if (!to) return;
    e.preventDefault();
    const last = may(to) ? to : today > at ? today : at;
    if (last === at) return;
    moved.current = true;
    go({ day: last, month: monthOf(last) });
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a table of days that the arrows walk is a grid
    // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: the same
    <table ref={grid} class="cal" role="grid" aria-label={monthName(month)} onKeyDown={key}>
      <thead><tr>{names.map((n) => <th key={n.long} scope="col" abbr={n.long}>{n.short}</th>)}</tr></thead>
      <tbody>
        {weeksOf(month, first).map((week, i) => (
          <tr key={week.find(Boolean) ?? i}>
            {week.map((d, j) => {
              if (!d) return <td key={`x${j}`} />;
              const e = days.get(d);
              return (
                // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: a cell of the grid
                // biome-ignore lint/a11y/useFocusableInteractive: the button in the cell takes the keyboard
                <td key={d} role="gridcell" aria-selected={d === day}>
                  <button type="button" class="cal-day" data-day={d} data-level={e?.level ?? 0} data-note={e ? "" : undefined} data-today={d === today ? "" : undefined} data-on={d === day ? "" : undefined}
                    tabIndex={d === stop ? 0 : -1} disabled={!may(d)} aria-current={d === today ? "date" : undefined} aria-label={sayDay(d, e, today)} title={e ? sayDay(d, e, today) : undefined}
                    onClick={() => go({ day: d, month })} onDblClick={() => onOpen(d)}>
                    <span>{Number(d.slice(8))}</span>{e?.mood && <MoodFace mood={e.mood} size={15} />}
                  </button>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Year({ year, days, today, first, shows, onMonth }: { year: number; days: ReadonlyMap<string, Day>; today: string; first: number; shows: YearShows; onMonth: (month: string) => void }) {
  return (
    <ul class="year">
      {Array.from({ length: 12 }, (_, i) => {
        const month = `${year}-${String(i + 1).padStart(2, "0")}`, sum = sumOf(daysOfMonth(month).flatMap((d) => days.get(d) ?? []));
        const name = dateOf(`${month}-01`).toLocaleDateString(undefined, { month: "long" });
        return (
          <li key={month}>
            <button type="button" class="year-month" disabled={month > monthOf(today) && !sum.written} data-now={month === monthOf(today) ? "" : undefined}
              aria-label={`${monthName(month)}, ${sum.written ? `${count(sum.written, "day")} written, ${count(sum.words, "word")}${sum.moods[0] ? `, most often ${sum.moods[0].mood}` : ""}` : "nothing written"}`} onClick={() => onMonth(month)}>
              <span class="year-name"><b>{name}</b>{sum.written > 0 && <span>{count(sum.written, "day")}</span>}</span>
              <span class="year-days">
                {weeksOf(month, first).flatMap((w, r) => w.map((d, c) => {
                  const e = d ? days.get(d) : undefined;
                  return <i key={`${r}${c}`} data-out={d ? undefined : ""} data-ahead={d && d > today && !e ? "" : undefined} data-level={shows === "words" ? e?.level ?? 0 : undefined} data-mood={shows === "mood" ? e?.mood : undefined} data-today={d === today ? "" : undefined} title={d && e ? sayDay(d, e, today) : undefined} />;
                }))}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Legend({ shows }: { shows: YearShows }) {
  if (shows === "mood") return <p class="cal-legend">{MOODS.map((m) => <span key={m} class="cal-key"><i data-mood={m} />{m}</span>)}</p>;
  return <p class="cal-legend" title={LEVEL_WORDS.slice(1).join(", ")}><span>Less</span>{([0, 1, 2, 3, 4] as const).map((n) => <i key={n} data-level={n} />)}<span>More</span></p>;
}

/** The picked day: what is written there, to read, or a way to start. */
function DayPanel({ day, days, today, links, busy, onDay, onOpen, onMood }: {
  day: string; days: ReadonlyMap<string, Day>; today: string; links: JournalLinks; busy: boolean;
  onDay: (day: string) => void; onOpen: (day: string, start?: Start) => void; onMood: (mood: Mood | null) => void;
}) {
  const e = days.get(day), [more, setMore] = useState(0), pictures = useLabSwitch("labsPictures");
  useEffect(() => { setMore(0); }, [day]);
  const written = useMemo(() => [...days.values()].filter(wrote).map((d) => d.day).sort(), [days]);
  const before = written.filter((d) => d < day).pop(), after = written.find((d) => d > day);
  const body = useMemo(() => (e ? bodyOf(withoutMood(e.note.text)) : null), [e]);
  const then = useMemo(() => onThisDay(day, days), [day, days]);
  const ownTitle = e && e.note.title !== dayTitle(day) && e.note.title !== day ? e.note.title : null;
  const question = questionFor(day, more), named = dayWord(day, today), date = dateOf(day);
  const long = date.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
  // "12 December" says nothing the date over it does not.
  const near = Math.abs(date.getTime() - dateOf(today).getTime()) < 6.5 * 86_400_000 && (day === today || named === "Yesterday" || named === "Tomorrow") ? named : "";
  const empty = !e || e.words === 0;
  return (
    <div class="day-panel">
      <article class="day-card" aria-label={dayTitle(day)}>
        <header>
          <div class="day-date"><h3>{long}</h3>{(near || e?.words) && <p>{[near, e?.words ? count(e.words, "word") : ""].filter(Boolean).join(" · ")}</p>}</div>
          <span class="journal-steps">
            <IconButton icon="left" label="Earlier day with writing" title={before ? `Earlier: ${dayTitle(before)}` : undefined} disabled={!before} onClick={() => before && onDay(before)} />
            <IconButton icon="right" label="Later day with writing" title={after ? `Later: ${dayTitle(after)}` : undefined} disabled={!after} onClick={() => after && onDay(after)} />
          </span>
        </header>
        <MoodPick mood={e?.mood} disabled={busy} label={`Mood on ${dayTitle(day)}`} onPick={onMood} />
        {e?.moodWords && <p class="day-moodwords" dir="auto">{e.moodWords}</p>}
        {ownTitle && <h4 class="day-own" dir="auto">{ownTitle}</h4>}
        {!empty && body && (
          // biome-ignore lint/a11y/noNoninteractiveTabindex: text that scrolls is reached with the keyboard
          <div class="day-text" role="document" aria-label="What you wrote" tabIndex={0}>
            <Markdown text={body.text} readOnly onWikiLink={links.onWikiLink} onLink={links.onLink} hasNote={links.hasNote} pictures={pictures ? STILL : undefined} />
            {body.cut && <p class="journal-none">The note goes on. Open it to read the rest.</p>}
          </div>
        )}
        {empty && (
          <div class="day-ask">
            <p class="day-ask-lead">A question to start from, if you like</p>
            <p class="day-question" role="status">{question}</p>
            <div class="day-pop-acts"><Button size="sm" disabled={busy} onClick={() => onOpen(day, { question })}>Use this question</Button><Button size="sm" kind="ghost" onClick={() => setMore((n) => n + 1)}>Another question</Button></div>
          </div>
        )}
        <footer><Button kind="primary" busy={busy} disabled={busy} onClick={() => onOpen(day)}>{e ? (empty ? "Go on writing" : "Open note") : day === today ? "Write today's note" : "Write about this day"}</Button></footer>
      </article>
      {then.length > 0 && (
        <section class="then" aria-labelledby="then">
          <h3 id="then">On this day</h3>
          <ul class="journal-list">
            {then.map(({ entry, ago }) => (
              <li key={entry.day}><button type="button" class="journal-entry" title={`Look at ${dayTitle(entry.day)}`} onClick={() => onDay(entry.day)}>
                <span class="journal-when">{entry.mood && <MoodFace mood={entry.mood} size={16} />}<b>{ago}</b><span>{dateOf(entry.day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</span></span>
                <span class="journal-opening" dir="auto">{entry.opening || entry.moodWords || entry.mood}</span>
              </button></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function JournalPage({ days, reading, partly, today, compact, view, day, month, span, landing, links, tick, openAt, openTag, go, openDay, setMood, saved, saveNote, announce, onBack, backLabel }: {
  days: ReadonlyMap<string, Day> | null; /** Older notes are still being read. */ reading: boolean; partly: boolean; today: string; compact: boolean;
  view: JournalView; day: string; month: string; /** What is looked back over. */ span: Span; /** Back from a note opened here. */ landing: boolean; links: JournalLinks;
  tick: (todo: BackTodo, done: boolean) => Promise<string | null>; /** Open a note at one of its lines. */ openAt: (id: string, line?: number) => void; openTag: (tag: string) => void;
  go: (to: { view?: JournalView; day?: string; month?: string; span?: Span }) => void;
  openDay: (day: string, start?: Start) => Promise<boolean>; setMood: (day: string, mood: Mood | null) => Promise<string | null>;
  saved: (title: string) => boolean; saveNote: (title: string, text: string) => Promise<string | null>;
  announce: Announce; onBack: () => void; backLabel: string;
}) {
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState<string | null>(null), [shows, setShows] = useState<YearShows>("words");
  const root = useRef<HTMLElement>(null), live = useRef(true);
  const first = homeWeek().first, year = Number(month.slice(0, 4));
  useEffect(() => () => { live.current = false; }, []);
  // Come back to from a note, the day it was has the keyboard; opened fresh in a narrow pane, the page itself.
  useEffect(() => { if (landing) root.current?.querySelector<HTMLElement>('.cal [tabindex="0"]')?.focus({ preventScroll: true }); else if (compact) root.current?.focus(); }, []);
  // Another view begins at its top.
  useLayoutEffect(() => { root.current?.querySelector(".journal-scroll")?.scrollTo?.(0, 0); }, [view]);
  const run = async (work: () => Promise<string | null>) => {
    if (busy) return;
    setBusy(true); setNotice(null);
    const why = await work();
    if (!live.current) return;
    setBusy(false); setNotice(why);
  };
  const open = (d: string, start?: Start) => void run(async () => { await openDay(d, start); return null; });
  const pick = (d: string) => go({ view: "month", day: d, month: monthOf(d) });
  const sum = useMemo(() => (days ? sumOf((view === "year" ? [...days.values()].filter((d) => d.day.startsWith(`${year}-`)) : daysOfMonth(month).flatMap((d) => days.get(d) ?? []))) : null), [days, view, month, year]);
  const often = useMemo(() => (days ? runWords(days, today) : null), [days, today]);
  const any = days ? [...days.values()].some(wrote) : false;
  const step = (n: number) => go({ month: addMonths(month, view === "year" ? 12 * n : n) });
  const ahead = view === "year" ? String(year) >= today.slice(0, 4) : month >= monthOf(today);
  const later = !!days && [...days.keys()].some((d) => (view === "year" ? Number(d.slice(0, 4)) > year : monthOf(d) > month));
  const away = month !== monthOf(today) || (view === "month" && day !== today);
  return (
    <section ref={root} class="editor journal-page" aria-label="Journal" tabIndex={-1} data-mini-region="journal" data-mini-region-label="Journal">
      <div class="bar" data-mini-region="journal/header" data-mini-region-label="Journal header">
        {compact && <IconButton icon="left" label={backLabel} onClick={onBack} />}
        <h2 class="grow">Journal</h2>
        <Segmented label="What to show" kind="choice" items={VIEWS} value={view} onChange={(v) => go({ view: v })} />
      </div>
      {notice && <Banner tone="warn" layout="bleed" onDismiss={() => setNotice(null)}>{notice}</Banner>}
      {!notice && partly && !reading && <p class="journal-partly" role="note">Some older notes could not be read, so a day may look empty here.</p>}
      <div class="journal-scroll">
        {!days || reading ? <div class="journal-wait" role="status" aria-busy="true" aria-label="Loading your days"><Skeleton width="40%" height={20} /><Skeleton width="100%" height={260} radius={12} /></div>
          : view === "look" ? <LookBack days={days} today={today} first={first} at={periodOf(span, day, first)}
            setAt={(p) => { const d = p.from <= today && today <= p.to ? today : p.from; go({ span: p.span, day: d, month: monthOf(d) }); }} openDay={openAt} openTag={openTag} openTitle={links.onWikiLink} tick={tick}
            saved={saved(lookTitle(periodOf(span, day, first)))} save={(look) => run(() => saveNote(lookTitle(look.period), lookNote(look, (id) => [...days.values()].find((d) => d.id === id)?.note.title ?? "")))} />
          : (
            <div class="journal-cols" data-view={view}>
              <div class="journal-cal">
                <div class="journal-head">
                  <h3 aria-live="polite">{view === "year" ? year : monthName(month)}</h3>
                  {away && <Button size="sm" kind="ghost" onClick={() => go({ day: today, month: monthOf(today) })}>{view === "year" ? "This year" : "Today"}</Button>}
                  <span class="journal-steps">
                    <IconButton icon="left" label={view === "year" ? "Previous year" : "Previous month"} onClick={() => step(-1)} />
                    <IconButton icon="right" label={view === "year" ? "Next year" : "Next month"} disabled={ahead && !later} onClick={() => step(1)} />
                  </span>
                </div>
                {view === "year"
                  ? <Year year={year} days={days} today={today} first={first} shows={shows} onMonth={(m) => { const its = daysOfMonth(m).filter((d) => wrote(days.get(d))).pop(); go({ view: "month", month: m, day: m === monthOf(today) ? today : its ?? `${m}-01` }); setTimeout(() => root.current?.querySelector<HTMLElement>('.cal [tabindex="0"]')?.focus(), 0); }} />
                  : <Month month={month} day={day} days={days} today={today} first={first} go={go} onOpen={(d) => open(d)} />}
                <div class="cal-foot">
                  {view === "year" && sum && sum.moods.length > 0 && <Segmented kind="choice" label="Colour the days by" items={[{ value: "words", label: "Writing" }, { value: "mood", label: "Mood" }]} value={shows} onChange={setShows} />}
                  <Legend shows={view === "year" && sum?.moods.length ? shows : "words"} />
                </div>
                {any ? (
                  <dl class="journal-facts">
                    <div><dt>Days written</dt><dd>{sum?.written ?? 0}</dd></div>
                    {!!sum?.words && <div><dt>Words</dt><dd>{sum.words.toLocaleString("en-US")}</dd></div>}
                    {often && <div class="journal-often" title="A day off in between is fine"><dt>Lately</dt><dd>{often}</dd></div>}
                  </dl>
                ) : <p class="journal-none">Days you write on fill in here. Pick any day, also one that has passed.</p>}
              </div>
              {view === "month" && <DayPanel day={day} days={days} today={today} links={links} busy={busy} onDay={pick} onOpen={open}
                onMood={(m) => void run(async () => { const why = await setMood(day, m); if (!why) announce(m ? `Mood: ${m}.` : "Mood taken away."); return why; })} />}
            </div>
          )}
      </div>
    </section>
  );
}
