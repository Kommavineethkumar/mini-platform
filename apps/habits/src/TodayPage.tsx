// The first screen: what is due today, each with one tick, and the rest folded away under it.
import { Button, Chip, ChipGroup, Disclosure, Empty, IconButton, LinkButton, MenuItem, MenuSep, Popover, Skeleton, Waiting } from "@mini/kit";
import { useState } from "preact/hooks";
import { type HabitView, isLeft, STARTERS, tally } from "./core";
import { longDate, parseDate, shortWeekday, weekdayOf } from "./days";
import { changedNote } from "./changed";
import { type OnDay, WeekStrip } from "./DayMarks";
import { HabitMenu, type OnCommand } from "./HabitMenu";
import { Counted } from "./motion";
import { moveRows } from "./rowStops";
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
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ul class="rows" role="list" aria-label={label} onKeyDown={moveRows}>
      {habits.map((h, i) => (
        <li key={h.id} class="habit" data-habit={h.id} data-flip-key={folded ? undefined : h.id} data-state={h.today.state}>
          <button type="button" class="habit-open" data-col="open" onClick={() => onOpen(h)} title={`Open ${h.name}`}>
            <span class="habit-name">{h.name}</span><span class="sr-only">, </span>
            <span class="habit-note num"><Counted text={h.note} />{withOthers(h)}</span>
          </button>
          <WeekStrip habit={h} onDay={onDay} />
          {h.status === "active" ? <Tick habit={h} onTick={onTick} /> : <span class="tick-box" />}
          <span class="in-row" data-col="menu"><HabitMenu habit={h} onCommand={onCommand} up={i > 0} down={i < habits.length - 1} together={together?.of.has(h.id) ? "is" : together?.mayKeep ? "can" : undefined} /></span>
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

function Starters({ taken, first, onAdd }: { taken: readonly HabitView[]; first: boolean; onAdd: (name: string) => void }) {
  const left = STARTERS.filter((s) => !taken.some((h) => h.name.toLowerCase() === s.toLowerCase()));
  if (!left.length) return null;
  return (
    <div class="starters">
      <p class="muted">{first ? "Or start with one of these, every day:" : "Add one more, every day:"}</p>
      <ChipGroup label="Habits to start with">{left.map((s) => <Chip key={s} icon="plus" onClick={() => onAdd(s)}>{s}</Chip>)}</ChipGroup>
    </div>
  );
}

export function TodayPage({ lists, starting, restOpen, onRest, onAdd, onStarter, reminding, onSkipRest, onStopped, onImport, onExport, onDeleted, onRemind, onKeep, onAway, ...shared }: Omit<RowsProps, "habits" | "label" | "today"> & {
  lists: Lists | null; starting: boolean; restOpen: boolean; onRest: (open: boolean) => void; onAdd: () => void; onStarter: (name: string) => void; onSkipRest: (left: HabitView[]) => void; onStopped: () => void; onImport: () => void; onExport: () => void; onDeleted: () => void; /** The evening reminder is on. */ reminding: boolean; onRemind: () => void; onKeep: (g: Group) => void; /** Asks when the person is back, from what they keep with others. */ onAway: () => void;
}) {
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  if (!lists) return <Waiting class="loading" aria-hidden="true"><Skeleton width="40%" height={20} />{[0, 1, 2].map((i) => <Skeleton key={i} height={48} radius={10} />)}</Waiting>;
  const { habits, stopped, deleted } = lists, today = parseDate(lists.date) ?? 0, rows = { ...shared, today };
  const due = habits.filter((h) => h.today.due), rest = habits.filter((h) => !h.today.due);
  const left = due.filter(isLeft);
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
        <div class="first">
          {(stopped.length > 0 || deleted > 0) && <div class="first-more">{menu}</div>}
          <Empty level={1} icon="check" title="No habits yet" sub="Add something you want to do regularly, and tick it when it is done." action={<Button kind="primary" onClick={onAdd}>Add habit</Button>} />
        </div>
      ) : (
        <>
          <header class="head">
            <div class="head-text"><h1 class="t-head num" tabIndex={-1}><Counted text={tally(habits).text} /></h1><p class="muted">{longDate(today, today)}{shared.together?.away ? ` · You are away, back on ${longDate(shared.together.away, today)}` : ""}</p></div>
            <span class="head-acts"><Button icon="plus" label="Add habit" onClick={onAdd}><span>Add<span class="wide"> habit</span></span></Button>{menu}</span>
          </header>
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
      {(starting || habits.length === 0) && <Starters taken={[...habits, ...stopped]} first={habits.length === 0} onAdd={onStarter} />}
      {habits.length === 0 && <p class="muted first-import">{"Do you have your habits in another app? "}<LinkButton size="inline" onClick={onImport}>Import them</LinkButton></p>}
    </>
  );
}
