// The reading log: this week in seven quiet bars, what was read on the day that is pressed, how long each PDF took, and what was
// finished. A daily goal shows only once the person sets one, as a line in the bars and how far today is; nothing is said about a day
// without reading, and nothing is ever sent about it. What counts is in track.ts.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, EmptyPanel, IconButton, LinkButton, MenuItem, MenuSep, NumberField, Popover, Segmented } from "@mini/kit";
import { addDays, dayOfMonth, localDay, weekdayOf } from "@mini/sdk/days";
import { homeWeek } from "@mini/types/region";
import { useGoOn } from "../keepFocus";
import { Cover } from "../library/Cover";
import { Head } from "../library/Library";
import type { LibraryApi } from "../library/useLibrary";
import { readWhen } from "../readWhen";
import {
  dateWords, dayRead, dayWords, firstDay, GOAL_MOST, goalDone, goalWords, monthWords, pagesWord, spentWords, spokenTime, weekRead, weekStart, weekWords,
  type DayRead, type Goal, type GoalKind, type Read,
} from "./model";
import "./log.css";

/** Rows drawn before "Show all". */
const FIRST = 6;
/** The least the tallest bar stands for, so that five minutes in a week do not fill the picture. */
const LEAST_MS = 20 * 60_000, LEAST_PAGES = 10;

export function LogScreen({ lib, onOpen }: { lib: LibraryApi; onOpen(path: string): void }) {
  const { log, resolve, settings } = lib, today = localDay(Date.now()), first = homeWeek().first, now = weekStart(today, first);
  const [start, setStart] = useState(now), [on, setOn] = useState(today);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), [goalOpen, setGoalOpen] = useState(false);
  const [all, setAll] = useState(false), [allDone, setAllDone] = useState(false);
  const root = useRef<HTMLElement>(null), goOn = useGoOn(root, ".log-open");
  const week = useMemo(() => weekRead(log, start, resolve), [log, start, resolve]);
  const day = week.find((d) => d.day === on) ?? dayRead(log, on, resolve), t = dayRead(log, today, resolve);
  const began = useMemo(() => firstDay(log), [log]), { goal } = settings;
  const ms = week.reduce((n, d) => n + d.ms, 0), pages = week.reduce((n, d) => n + d.pages, 0);
  const empty = !began && !lib.done.length;
  const turn = (by: number) => { const to = addDays(start, by * 7); setStart(to); setOn(to === now ? today : to); };
  // A week turned to opens on the last day something was read in it.
  useEffect(() => { if (start !== now) { const last = [...week].reverse().find((d) => d.ms > 0); if (last) setOn(last.day); } }, [start]);

  const acts = <IconButton icon="more" label="More for your reading log" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4 }); }} />;
  const wait = !lib.ready;
  return (
    <section ref={root} class="lib log" aria-label="Reading log">
      <Head lib={lib} title="Reading log" acts={!wait && acts} />
      {wait ? lib.failed ? <EmptyPanel kind="error" title="Couldn’t read your log" body="Nothing is lost." action={{ label: "Try again", onClick: lib.again }} /> : <div class="log-wait" role="status" aria-label="Reading your log" />
        : <>
          {settings.off && <p class="log-off" role="status">The log is turned off, so what you read now is not counted. <LinkButton size="inline" onClick={() => lib.setSettings(withoutOff(settings))}>Turn it on</LinkButton></p>}
          {empty ? <EmptyPanel icon="chart" title="Nothing here yet" body="Read a PDF from your folder for a minute or two. The time and the pages show here, only on this device." />
            : <>
              <div class="log-card">
                <div class="log-week">
                  <div>
                    <h3 class="log-when">{weekWords(start, now)}</h3>
                    <p class="log-sum"><b class="num">{spentWords(ms)}</b><span class="num">{pagesWord(pages)}</span></p>
                  </div>
                  <span class="log-turn">
                    <IconButton icon="left" label="The week before" disabled={!began || start <= weekStart(began, first)} onClick={() => turn(-1)} />
                    <IconButton icon="right" label="The week after" disabled={start >= now} onClick={() => turn(1)} />
                  </span>
                </div>
                <Bars week={week} goal={goal} today={today} on={on} onDay={setOn} />
                <div class="log-day" aria-live="polite">
                  <p class="log-day-head"><b>{dayWords(on, today)}</b><span class="num">{day.ms > 0 ? `${spentWords(day.ms)} · ${pagesWord(day.pages)}` : on > today ? "" : "No reading"}</span></p>
                  {day.docs.length > 0 && <ul class="log-docs">{day.docs.map((d) => <li key={d.path}><button type="button" title={d.path} onClick={() => onOpen(d.path)}><span class="log-doc" dir="auto">{titleOf(lib, d)}</span><span class="num">{spentWords(d.ms)}</span></button></li>)}</ul>}
                </div>
              </div>

              <div class="log-goal">
                {goal ? <>
                  <p class="log-goal-now"><b class="num">{Math.min(goalDone(goal, t), 9999)} of {goalWords(goal)}</b> today</p>
                  <span class="log-goal-bar" role="img" aria-label={`${goalDone(goal, t)} of ${goalWords(goal)} read today`} data-done={goalDone(goal, t) >= goal.n ? "" : undefined}><i style={{ width: `${Math.min(100, (goalDone(goal, t) / goal.n) * 100)}%` }} /></span>
                  <LinkButton tone="muted" haspopup="dialog" onClick={() => setGoalOpen(true)}>Change</LinkButton>
                </> : <LinkButton tone="muted" haspopup="dialog" onClick={() => setGoalOpen(true)}>Set a daily goal…</LinkButton>}
              </div>

              {lib.done.length > 0 && <section class="log-part" aria-label="Finished">
                <h3>Finished</h3>
                <ul class="log-done">{(allDone ? lib.done : lib.done.slice(0, FIRST)).map((d, i, list) => {
                  const at = localDay(d.at), before = list[i - 1], head = !before || localDay(before.at).slice(0, 7) !== at.slice(0, 7), title = lib.entries.find((e) => e.path === d.p)?.title || d.t || d.p;
                  return <li key={`${d.p}${d.at}`}>
                    {head && <p class="log-month">{monthWords(at, today)}</p>}
                    <div class="log-row"><button type="button" class="log-open" title={d.p} onClick={() => onOpen(d.p)}><Cover path={d.p} title={title} covers={lib.covers} small /><span class="log-text"><span class="log-title" dir="auto">{title}</span><span class="log-meta num">{dateWords(d.at)}{d.n ? ` · ${pagesWord(d.n)}` : ""}{spentOn(lib, d.p)}</span></span></button>
                      <span class="log-gone"><IconButton icon="x" size={14} label={`Remove ${title} from what you finished`} title="Remove from this list" onClick={() => lib.forgetDone(d)} /></span></div>
                  </li>;
                })}</ul>
                {!allDone && lib.done.length > FIRST && <LinkButton expanded={false} onClick={() => { goOn(); setAllDone(true); }}>Show all {lib.done.length}</LinkButton>}
              </section>}

              {lib.spent.length > 0 && <section class="log-part" aria-label="Time on each PDF">
                <h3>Time on each PDF</h3>
                <ul class="log-times">{(all ? lib.spent : lib.spent.slice(0, FIRST)).map((d) => <li key={d.path} class="log-row"><button type="button" class="log-open" title={d.path} onClick={() => onOpen(d.path)}>
                  <Cover path={d.path} title={titleOf(lib, d)} covers={lib.covers} small />
                  <span class="log-text"><span class="log-title" dir="auto">{titleOf(lib, d)}</span><span class="log-meta num">{d.pages ? `${d.read} of ${pagesWord(d.pages)} read` : pagesWord(d.read)} · {readWhen(Date.parse(`${d.day}T12:00:00`))}</span>
                    <span class="book-bar" aria-hidden="true"><i style={{ width: `${Math.max(2, Math.round((d.ms / (lib.spent[0]?.ms || 1)) * 100))}%` }} /></span></span>
                  <span class="log-time num">{spentWords(d.ms)}</span>
                </button></li>)}</ul>
                {!all && lib.spent.length > FIRST && <LinkButton expanded={false} onClick={() => { goOn(); setAll(true); }}>Show all {lib.spent.length}</LinkButton>}
              </section>}
            </>}
          <p class="log-note">Kept only on this device. Leafing through and time away do not count.</p>
        </>}
      {menu && <Popover x={menu.x} y={menu.y} width={250} label="More for your reading log" onClose={() => setMenu(null)}>
        <MenuItem icon="flag" onClick={() => { setMenu(null); setGoalOpen(true); }}>{goal ? "Change your daily goal…" : "Set a daily goal…"}</MenuItem>
        <MenuItem icon={settings.off ? "play" : "pause"} onClick={() => { setMenu(null); lib.setSettings(settings.off ? withoutOff(settings) : { ...settings, off: true }); }}>{settings.off ? "Turn the log on" : "Turn the log off"}</MenuItem>
        {!empty && <><MenuSep /><MenuItem icon="trash" onClick={() => { setMenu(null); lib.clear(); }}>Clear the log</MenuItem></>}
      </Popover>}
      {goalOpen && <GoalForm goal={goal} onClose={() => setGoalOpen(false)} onSave={(g) => { setGoalOpen(false); const { goal: _was, ...rest } = settings; lib.setSettings(g ? { ...rest, goal: g } : rest); }} />}
    </section>
  );
}

const withoutOff = ({ off: _off, ...rest }: LibraryApi["settings"]): LibraryApi["settings"] => rest;
const titleOf = (lib: LibraryApi, d: Read): string => lib.entries.find((e) => e.path === d.path)?.title || d.title || d.path;
const spentOn = (lib: LibraryApi, path: string): string => { const ms = lib.spent.find((x) => x.path === path)?.ms ?? 0; return ms >= 60_000 ? ` · ${spentWords(ms)}` : ""; };

/** Seven bars, one a day, as high as the time read; with a goal in pages, as the pages. One Tab stop, the arrows go from day to day. */
function Bars({ week, goal, today, on, onDay }: { week: readonly DayRead[]; goal?: Goal; today: string; on: string; onDay(day: string): void }) {
  const row = useRef<HTMLDivElement>(null), inPages = goal?.kind === "pages";
  const of = (d: DayRead) => (inPages ? d.pages : d.ms), aim = goal ? (inPages ? goal.n : goal.n * 60_000) : 0;
  const top = Math.max(inPages ? LEAST_PAGES : LEAST_MS, aim * 1.15, ...week.map(of));
  const stop = week.some((d) => d.day === on && d.day <= today) ? on : week[0]?.day;
  const key = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const days = week.filter((d) => d.day <= today), i = days.findIndex((d) => d.day === stop), rtl = getComputedStyle(row.current as Element).direction === "rtl" ? -1 : 1;
    const to = e.key === "ArrowRight" ? i + rtl : e.key === "ArrowLeft" ? i - rtl : e.key === "Home" ? 0 : e.key === "End" ? days.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    e.stopPropagation();
    const next = days[to];
    if (next) { onDay(next.day); requestAnimationFrame(() => row.current?.querySelector<HTMLElement>(`[data-day="${next.day}"]`)?.focus()); }
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a picture made of buttons, not fields of a form
    <div ref={row} class="log-bars" role="group" aria-label={inPages ? "Pages read each day" : "Time read each day"} onKeyDown={key}>
      {aim > 0 && <span class="log-aim" style={{ bottom: `calc(var(--log-foot) + ${(aim / top).toFixed(3)} * var(--log-tall))` }} aria-hidden="true"><span class="num">{goal?.kind === "pages" ? pagesWord(goal.n) : `${goal?.n} min`}</span></span>}
      {week.map((d) => {
        const share = of(d) / top, name = weekdayOf(d.day);
        return <button key={d.day} type="button" class="log-bar" data-day={d.day} data-today={d.day === today ? "" : undefined} aria-pressed={d.day === on} disabled={d.day > today} tabIndex={d.day === stop ? 0 : -1}
          aria-label={`${d.day === today ? "Today" : `${name} ${dayOfMonth(d.day)}`}, ${d.ms > 0 ? `${spokenTime(d.ms)}, ${pagesWord(d.pages)}` : "no reading"}`} onClick={() => onDay(d.day)}>
          <span class="log-col"><i style={{ height: d.ms > 0 ? `max(4px, ${(share * 100).toFixed(1)}%)` : "0" }} data-none={d.ms > 0 ? undefined : ""} /></span>
          <span class="log-name" aria-hidden="true">{name.slice(0, 3)}</span>
        </button>;
      })}
    </div>
  );
}

function GoalForm({ goal, onSave, onClose }: { goal?: Goal; onSave(g: Goal | null): void; onClose(): void }) {
  const [kind, setKind] = useState<GoalKind>(goal?.kind ?? "minutes"), [n, setN] = useState<number | null>(goal?.n ?? 20);
  const good = n !== null && Number.isSafeInteger(n) && n >= 1 && n <= GOAL_MOST;
  const save = () => { if (good && n !== null) onSave({ kind, n }); };
  return (
    <Dialog title={goal ? "Change your daily goal" : "Set a daily goal"} sub="Only a line in the picture. Mini never reminds you of it." width={360} typed={[kind, n]} onClose={onClose}
      footer={<>{goal && <Button kind="ghost" onClick={() => onSave(null)}>Remove the goal</Button>}<Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!good} onClick={save}>{goal ? "Save" : "Set goal"}</Button></>}>
      <div class="lib-form">
        <Segmented kind="choice" label="What to count" value={kind} onChange={setKind} items={[{ value: "minutes", label: "Minutes" }, { value: "pages", label: "Pages" }]} />
        <NumberField label={kind === "minutes" ? "Minutes a day" : "Pages a day"} value={n} min={1} max={GOAL_MOST} step={kind === "minutes" ? 5 : 1} steppers onInput={setN} error={n !== null && !good ? `Type a whole number from 1 to ${GOAL_MOST}.` : undefined} />
      </div>
    </Dialog>
  );
}
