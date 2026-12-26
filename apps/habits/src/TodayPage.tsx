// The first screen: what is due today, each with one tick, and the rest folded away under it.
import { Button, Disclosure, IconButton, KindTile, LinkButton, MenuItem, MenuSep, Popover, Skeleton, Waiting } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { type HabitView, isLeft, tally } from "./core";
import { longDate, parseDate, shortWeekday, weekdayOf } from "./days";
import { changedNote } from "./changed";
import { type OnDay, WeekStrip } from "./DayMarks";
import { type OnStart, StartRows } from "./FirstHabits";
import type { Details } from "./edits";
import { habitPicture } from "./habitPicture";
import { HabitMenu, type OnCommand } from "./HabitMenu";
import { Counted } from "./motion";
import { moveRows } from "@mini/kit/src/rowStops";
import { type OnTick, Tick } from "./Tick";
import { type Group, noteWith } from "./together";
import { TogetherList } from "./TogetherView";
import type { Lists } from "./useHabits";
import type { Together } from "./useTogether";

/** What is not due today folds away, unless there is nothing else. */
export const restShows = (open: boolean, due: readonly HabitView[]): boolean => open || !due.length;

interface RowsProps { habits: HabitView[]; label: string; today: number; now: number; together?: Together; onTick: OnTick; onDay: OnDay; onCommand: OnCommand; onOpen: (h: HabitView) => void }

/** `folded`: the rows are not on screen, so nothing travels to them (App.tsx moves the rows). */
function Rows({ habits, label, folded, today, now, together, onTick, onDay, onCommand, onOpen }: RowsProps & { folded?: boolean }) {
  const withOthers = (h: HabitView) => { const at = together?.of.get(h.id), note = at?.group && noteWith(at.group, today, now, at.changed && changedNote(at.changed)); return note ? <> · {note}</> : null; };
  /** Alt with Up and Down takes the row along. */
  const shift = (e: KeyboardEvent) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    const id = (e.target as HTMLElement).closest<HTMLElement>("[data-habit]")?.dataset.habit, at = habits.findIndex((h) => h.id === id), h = habits[at], up = e.key === "ArrowUp";
    if (!h) return;
    e.preventDefault();
    if (up ? at > 0 : at < habits.length - 1) onCommand(h, up ? "up" : "down");
  };
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ul class="rows mini-home-list" role="list" aria-label={label} onKeyDown={(e) => { shift(e); moveRows(e); }}>
      {habits.map((h, i) => (
        <li key={h.id} class="habit" data-habit={h.id} data-flip-key={folded ? undefined : h.id} data-state={h.today.state}>
          <KindTile {...habitPicture(h.name)} />
          <button type="button" class="habit-open" data-col="open" aria-keyshortcuts={habits.length > 1 ? "Alt+ArrowUp Alt+ArrowDown" : undefined} onClick={() => onOpen(h)} title={`Open ${h.name}`}>
            <span class="habit-name">{h.name}</span><span class="sr-only">, </span>
            <span class="habit-note num"><Counted text={h.note} />{withOthers(h)}</span>
          </button>
          <WeekStrip habit={h} onDay={onDay} />
          {h.status === "active" ? <Tick habit={h} onTick={onTick} /> : <span class="tick-box" />}
          <span class="in-row" data-col="menu"><HabitMenu habit={h} onCommand={onCommand} up={i} down={habits.length - 1 - i} together={together?.of.has(h.id) ? "is" : together?.mayKeep ? "can" : undefined} /></span>
        </li>
      ))}
    </ul>
  );
}

/** The names of the days over the marks, once for the whole list. */
function DayHeads({ habit }: { habit: HabitView }) {
  return (
    <div class="heads" aria-hidden="true">
      <span class="strip">{habit.recent.slice(0, -1).map((d) => <span key={d.date} class="day">{shortWeekday(weekdayOf(parseDate(d.date) ?? 0))}</span>)}</span>
      <span class="tick-box">Today</span>
    </div>
  );
}

export function TodayPage({ lists, starting, restOpen, onRest, onAdd, onStart, reminding, onSkipRest, onStopped, onImport, onExport, onDeleted, onRemind, onKeep, onAway, onPauseAll, onResumeAll, soon, notice, onInsights, onDaysOff, ...shared }: Omit<RowsProps, "habits" | "label" | "today"> & {
  lists: Lists | null; /** The next days off, in words. */ soon: string | null; /** One thing to answer, over the rows. */ notice?: ComponentChildren; onInsights: () => void; onDaysOff: () => void; starting: boolean; restOpen: boolean; onRest: (open: boolean) => void; onAdd: (from?: Details) => void; onStart: OnStart; onSkipRest: (left: HabitView[]) => void; onStopped: () => void; onImport: () => void; onExport: () => void; onDeleted: () => void; /** The evening reminder is on. */ reminding: boolean; onRemind: () => void; onKeep: (g: Group) => void; /** Asks when the person is back, from what they keep with others. */ onAway: () => void; /** Asks until when, for every habit that is on. */ onPauseAll: (on: HabitView[]) => void; onResumeAll: (paused: HabitView[]) => void;
}) {
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  if (!lists) return <Waiting class="loading" aria-hidden="true"><Skeleton width="40%" height={24} />{[0, 1, 2].map((i) => <Skeleton key={i} height={48} radius={10} />)}</Waiting>;
  const { habits, stopped, deleted } = lists, today = parseDate(lists.date) ?? 0, rows = { ...shared, today };
  const due = habits.filter((h) => h.today.due), rest = habits.filter((h) => !h.today.due);
  const left = due.filter(isLeft);
  const on = habits.filter((h) => h.status === "active"), paused = habits.filter((h) => h.status === "paused");
  const pick = (then: () => void) => () => { setMore(null); then(); };
  const head = due[0] ?? rest[0];
  const menu = (
    <>
      {(habits.length > 0 || stopped.length > 0 || deleted > 0) && <IconButton icon="more" label="More" haspopup="menu" expanded={!!more} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMore({ x: r.right - 250, y: r.bottom + 4 }); }} />}
      {more && (
        <Popover x={more.x} y={more.y} width={250} label="More" onClose={() => setMore(null)}>
          {left.length > 1 && <MenuItem icon="right" onClick={pick(() => onSkipRest(left))}>Skip the rest of today</MenuItem>}
          {habits.length > 0 && <MenuItem icon="bell" check={reminding} onClick={pick(onRemind)}>Remind me in the evening</MenuItem>}
          {shared.together?.mayKeep && shared.together.of.size > 0 && <MenuItem icon="cal" onClick={pick(onAway)}>{shared.together.away ? "Change when you are back" : "Say you are away"}</MenuItem>}
          {on.length > 1 && <MenuItem icon="pause" onClick={pick(() => onPauseAll(on))}>{paused.length ? "Pause the others until a day…" : "Pause all until a day…"}</MenuItem>}
          {paused.length > 1 && <MenuItem icon="play" sub={String(paused.length)} onClick={pick(() => onResumeAll(paused))}>Start all again</MenuItem>}
          {habits.length > 0 && <MenuItem icon="cal" onClick={pick(onDaysOff)}>Days off…</MenuItem>}
          {stopped.length > 0 && <MenuItem icon="history" sub={String(stopped.length)} onClick={pick(onStopped)}>Stopped habits</MenuItem>}
          {deleted > 0 && <MenuItem icon="trash" onClick={pick(onDeleted)}>Deleted habits</MenuItem>}
          <MenuSep />
          <MenuItem icon="upload" onClick={pick(onImport)}>Import habits</MenuItem>
          <MenuItem icon="download" onClick={pick(onExport)}>Export as a spreadsheet</MenuItem>
        </Popover>
      )}
    </>
  );
  return (
    <>
      {habits.length === 0 ? (
        <header class="head">
          <div class="head-text"><h1 class="mini-home-figure" tabIndex={-1}>What do you want to do regularly?</h1><p class="muted">Tick what you did today, or add it for later.</p></div>
          <span class="head-acts">{menu}</span>
        </header>
      ) : (
        <>
          <header class="head">
            <div class="head-text"><h1 class="mini-home-figure num" tabIndex={-1}><Counted text={tally(habits).text} /></h1><p class="muted">{longDate(today, today)}{shared.together?.away ? ` · You are away, back on ${longDate(shared.together.away, today)}` : ""}{soon && ` · ${soon}`}</p></div>
            <span class="head-acts"><Button icon="plus" label="Add habit" onClick={() => onAdd()}><span>Add<span class="wide"> habit</span></span></Button><IconButton icon="chart" label="How it is going" onClick={onInsights} />{menu}</span>
          </header>
          {notice}
          {head && <DayHeads habit={head} />}
          {due.length > 0 && <Rows habits={due} label="Today" {...rows} />}
          {rest.length > 0 && (
            <Disclosure class="rest" title={`Not today (${rest.length})`} open={restShows(restOpen, due)} onToggle={onRest}>
              <Rows habits={rest} label="Not today" folded={!restShows(restOpen, due)} {...rows} />
            </Disclosure>
          )}
        </>
      )}
      {shared.together && <TogetherList together={shared.together} today={today} onKeep={onKeep} />}
      {(starting || habits.length === 0) && <StartRows taken={[...habits, ...stopped]} first={habits.length === 0} onStart={onStart} onMore={onAdd} />}
      {habits.length === 0 && <p class="muted first-import">{"Do you have your habits in another app? "}<LinkButton size="inline" onClick={onImport}>Import them</LinkButton></p>}
    </>
  );
}
