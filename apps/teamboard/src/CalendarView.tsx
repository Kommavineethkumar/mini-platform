import { useMemo, useState } from "preact/hooks";
import { Button, EmptyPanel, Icon, IconButton } from "@mini/kit";
import type { ComponentChildren } from "preact";
import type { Task } from "./core";
import { CELL_MAX, WEEKDAYS, addMonths, buildMonth, longDay, monthOf } from "./calendar";
import type { CalendarDay } from "./calendar";
import { isDay } from "./plan";
import { repeatSaid } from "./repeat";
import { useNarrow } from "./TimelineView";

const n = (count: number): string => count.toLocaleString("en-US");
const tasksWord = (count: number): string => `${n(count)} ${count === 1 ? "task" : "tasks"}`;
const noAlso = (_taskId: string): string => "";

/**
 * A month of the board: each task sits on its due date and opens from there. A day shows three tasks and the rest behind a
 * count; picking a day lists what is due on it under the month. On a narrow pane a day shows only how many are due.
 * Tasks without a due date are counted, never hidden without a word. Reading only: dates are changed in the task.
 */
export function CalendarView(p: {
  tasks: Task[]; today: string; doneColumn?: string; selected: string | null; filtered?: boolean; total?: number;
  /** Forces the narrow (counts) or wide (titles) layout; by default the pane's width decides. */
  narrow?: boolean;
  /** One surface (labs): "Also on: Notes, Launch canvas" for a linked card, else "". */
  alsoOn?: (taskId: string) => string;
  /** The "New task" field, while it is open. A new task has no due date yet: it is counted under the month until it has one. */
  addSlot?: ComponentChildren;
  onOpen: (t: Task) => void;
}) {
  const narrow = useNarrow(p.narrow);
  const [month, setMonth] = useState(() => monthOf(p.today));
  const [picked, setPicked] = useState<string | null>(null);
  const cal = useMemo(() => buildMonth({ tasks: p.tasks, month, today: p.today, doneColumn: p.doneColumn }), [p.tasks, month, p.today, p.doneColumn]);
  const also = p.alsoOn ?? noAlso;
  const go = (to: string) => { setMonth(to); setPicked(null); };
  const pickedDay = picked ? cal.weeks.flat().find((d) => d.day === picked) : undefined;

  const state = (t: Task) => (p.doneColumn !== undefined && t.column === p.doneColumn ? "done" : isDay(t.due) && t.due < p.today ? "overdue" : "");
  const said = (t: Task) => {
    const s = state(t), repeats = repeatSaid(t), line = also(t.id);
    return `${t.title}${s ? `, ${s}` : ""}${repeats ? `, repeats ${repeats.toLowerCase()}` : ""}${line ? `. ${line}` : ""}`;
  };
  const taskButton = (t: Task, where: "cell" | "list") => (
    <button type="button" key={t.id} class={`cv-task ${state(t)}${p.selected === t.id ? " sel" : ""}`} {...(where === "cell" ? { "data-task": t.id } : { "data-day-task": t.id })}
      aria-label={said(t) === t.title ? undefined : said(t)} title={t.title} onClick={() => p.onOpen(t)}>
      {repeatSaid(t) && <Icon name="refresh" size={11} />}
      {also(t.id) && <Icon name="link" size={11} />}
      <span class="ell">{t.title}</span>
    </button>
  );
  const dayCell = (d: CalendarDay) => (
    <td key={d.day} data-day={d.day} class={`cv-day${d.inMonth ? "" : " out"}${d.today ? " today" : ""}${picked === d.day ? " picked" : ""}`} aria-current={d.today ? "date" : undefined}>
      <span class="cv-num num"><span aria-hidden="true">{Number(d.day.slice(8))}</span><span class="tb-sr">{longDay(d.day)}</span></span>
      {narrow
        ? d.total > 0 && <button type="button" class="cv-count num" aria-label={`${longDay(d.day)}, ${tasksWord(d.total)}`} aria-pressed={picked === d.day} onClick={() => setPicked(picked === d.day ? null : d.day)}>{n(d.total)}</button>
        : <>
            {d.tasks.slice(0, CELL_MAX).map((t) => taskButton(t, "cell"))}
            {d.total > CELL_MAX && <button type="button" class="cv-more num" aria-label={`${longDay(d.day)}, ${n(d.total - CELL_MAX)} more`} aria-pressed={picked === d.day} onClick={() => setPicked(picked === d.day ? null : d.day)}>+{n(d.total - CELL_MAX)} more</button>}
          </>}
    </td>
  );

  const nothing = p.tasks.length === 0;
  const dated = p.tasks.length - cal.undated;
  const sum = dated === 0 && !nothing
    ? "No task has a due date yet. Give one a due date to see it here."
    : [`${n(cal.inMonth)} due this month`, ...(cal.undated ? [`${n(cal.undated)} with no due date`] : [])].join(" · ");
  return (
    <div class="cv-wrap">
      {p.addSlot}
      <div class="cv-bar">
        <IconButton icon="left" label="Previous month" onClick={() => go(addMonths(cal.month, -1))} />
        <h2 class="cv-title" aria-live="polite">{cal.label}</h2>
        <IconButton icon="right" label="Next month" onClick={() => go(addMonths(cal.month, 1))} />
        <Button size="sm" disabled={cal.month === monthOf(p.today)} onClick={() => go(monthOf(p.today))}>Today</Button>
        <span class="grow" />
        {!nothing && <span class="muted cv-sum">{sum}</span>}
      </div>
      {nothing
        ? <EmptyPanel size="compact" icon={null} title={p.filtered && (p.total ?? 0) > 0 ? "No tasks match the filters." : "No tasks yet."} />
        : <>
            <table class={`cv${narrow ? " narrow" : ""}`} aria-label={`Tasks due in ${cal.label}`}>
              <thead><tr>{WEEKDAYS.map((w) => <th key={w.long} scope="col" abbr={w.long}>{w.short}</th>)}</tr></thead>
              <tbody>{cal.weeks.map((w) => <tr key={w[0]?.day}>{w.map(dayCell)}</tr>)}</tbody>
            </table>
            {pickedDay && pickedDay.total > 0 && (
              <section class="cv-daylist" aria-label={`Tasks due ${longDay(pickedDay.day)}`}>
                <h3>{longDay(pickedDay.day)} · {tasksWord(pickedDay.total)}</h3>
                <div class="cv-list">{pickedDay.tasks.map((t) => taskButton(t, "list"))}</div>
                {pickedDay.total > pickedDay.tasks.length && <p class="muted cv-rest">And {n(pickedDay.total - pickedDay.tasks.length)} more. Use Table, sorted by Due, to see them all.</p>}
              </section>
            )}
          </>}
    </div>
  );
}
