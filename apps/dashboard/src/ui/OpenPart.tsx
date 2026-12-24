// The "Still open" part of the wrap-up card, and the one line it folds to once nothing is left (Labs, `labsWrapup`). Each due
// task goes to the next working day with one press, a time that passed today can be planned again in Schedule, and what was
// moved can be moved back. What is sent and when it is refused is in closeDayState.ts; the lines are core/closeDay.ts.
import { useLayoutEffect, useRef } from "preact/hooks";
import { Button, Icon, LinkButton } from "@mini/kit";
import type { CloseDay } from "../closeDayState";
import { ALL_FROM, ALL_MOST, ASKING, BOARD_APP, SCHEDULE_APP, dateWords, dayButton, movedWords, nextWorkingDay, planAgain, type DueTask, type Move, type OpenTasks, type Planned, type TaskRow } from "../core/closeDay";
import type { OpenTarget } from "../core/types";
import { TASK_LINES, dayOf, type WrapLine } from "../core/wrapup";

type Go = (t: OpenTarget) => void;
type Follow = (id: string) => void;

/** A pressed button goes with what it did, so the keyboard goes to what took its place: the line's next button, else the first one here. */
export function useFollow(box: { current: HTMLElement | null }, busy: boolean): Follow {
  const to = useRef<string | null>(null);
  useLayoutEffect(() => {
    const id = to.current, el = box.current;
    if (id === null || busy || !el) return;
    to.current = null;
    const at = document.activeElement;
    if (at && at !== document.body && !el.contains(at)) return;
    const line = [...el.querySelectorAll<HTMLElement>("[data-task]")].find((x) => x.dataset.task === id);
    const first = (sel: string) => el.querySelector<HTMLElement>(`:is(.wu-closed, [data-part="open"]) ${sel}`);
    (line?.querySelector<HTMLElement>("button:not(.wu-line):not(:disabled)") ?? first(".mini-linkbtn:not(:disabled)") ?? first("button:not(:disabled)"))?.focus();
  });
  return (id) => { to.current = id; };
}

export function WrapLines({ lines, go, label }: { lines: readonly WrapLine[]; go: Go; label: string }) {
  return <ul class="wu-lines" aria-labelledby={label}>{lines.map((l) => <li key={l.id}><Line text={l.text} note={l.note} icon={l.icon} onClick={() => go(l.open)} /></li>)}</ul>;
}

function Line({ text, note, icon, onClick }: { text: string; note?: string | undefined; icon: string; onClick: () => void }) {
  return (
    <button type="button" class="wu-line" onClick={onClick}>
      <span class="li-ic"><Icon name={icon} size={14} /></span>
      <span class="wu-line-t">{text}</span>
      {note && <span class="wu-when">{note}</span>}
    </button>
  );
}

const openTask = (id: string): OpenTarget => ({ app: BOARD_APP, view: "main", params: { task: id } });

interface Shared { close: CloseDay; tasks: OpenTasks; now: number; go: Go; follow: Follow }

export function OpenPart({ close, others, tasks, team, now, go, follow }: Shared & { others: readonly WrapLine[]; team: boolean }) {
  const all = close.all.value, can = close.offers.value.move, to = nextWorkingDay(now), day = dayButton(to, now);
  const n = tasks.due.length, inBulk = [...close.moves.value.values()].filter((m) => m.all && m.is === "moved");
  const offerAll = can && !tasks.capped && all.is === "rest" && n >= ALL_FROM && n <= ALL_MOST;
  return (
    <>
      <ul class="wu-lines" aria-labelledby="wu-h-open">
        {others.map((l) => <li key={l.id}><Line text={l.text} note={l.note} icon={l.icon} onClick={() => go(l.open)} /></li>)}
        {tasks.rows.map((r) => <Row key={r.task.id} r={r} close={close} can={can} day={day} busy={tasks.busy} now={now} go={go} follow={follow} />)}
        {(tasks.more > 0 || offerAll) && <li class="wu-row">
          {tasks.more > 0 && <Line text={`${tasks.capped ? "At least " : ""}${tasks.more} more ${tasks.more === 1 ? "task" : "tasks"} due`} icon="kanban" onClick={() => go({ app: BOARD_APP, view: "main" })} />}
          {offerAll && <Button size="sm" kind="ghost" class="wu-all" disabled={tasks.busy} title={`Move ${n} tasks to ${dateWords(to)} on Board`} onClick={() => { follow(""); void close.moveAll(tasks.due); }}>{`Move all ${n} to ${day === "Tomorrow" ? "tomorrow" : day}`}</Button>}
        </li>}
        {tasks.planned.slice(0, TASK_LINES).map((p) => <Passed key={p.task.id} {...p} now={now} go={go} />)}
        {tasks.planned.length > TASK_LINES && <li><Line text={`${tasks.planned.length - TASK_LINES} more planned today`} icon="cal" onClick={() => go({ app: SCHEDULE_APP, view: "main" })} /></li>}
      </ul>
      {(all.is !== "rest" || inBulk.length > 0) && <Bulk close={close} moved={inBulk} follow={follow} />}
      {all.is === "rest" && all.problem && <p class="wu-said" role="alert">{all.problem}</p>}
      {can && team && n > 0 && <p class="wu-none">Others on this board see a changed date.</p>}
    </>
  );
}

function Row({ r, close, can, day, busy, now, go, follow }: { r: TaskRow; can: boolean; day: string; busy: boolean } & Omit<Shared, "tasks">) {
  const { task, move } = r, overdue = task.due < dayOf(now);
  const working = move?.is === "moving" || move?.is === "returning";
  const note = move?.is === "moved" || move?.is === "returning" ? `Moved to ${dateWords(move.to)}` : r.due || move?.is === "moving" ? (overdue ? "Overdue" : "Due today") : undefined;
  const said = !move ? "" : move.is === "said" ? move.note : move.is === "moved" ? (move.problem ?? "") : working && move.asking ? ASKING : "";
  return (
    <li class="wu-row" data-task={task.id} data-moved={move?.is === "moved" || move?.is === "returning" ? "" : undefined}>
      <Line text={task.title} note={note} icon="kanban" onClick={() => go(openTask(task.id))} />
      {move?.is === "moved" ? <>
        <LinkButton disabled={busy} label={`Undo, and move \u201c${task.title}\u201d back`} onClick={() => { follow(task.id); void close.undo(task.id); }}>{move.problem ? "Try again" : "Undo"}</LinkButton>
        {r.planned && <LinkButton label={`Plan again: \u201c${task.title}\u201d in Schedule`} onClick={() => go(planAgain(task, r.planned as Planned, Date.now()))}>Plan again</LinkButton>}
      </> : (r.due || working) && can && (
        <Button size="sm" class="wu-act" title={`Move it to ${dateWords(nextWorkingDay(now))} on Board`} disabled={busy} busy={working} label={`${day}: move \u201c${task.title}\u201d on Board`} onClick={() => { follow(task.id); void close.move(task); }}>{working ? "Moving…" : day}</Button>
      )}
      {said && <p class="wu-said" role={isAlert(move) ? "alert" : undefined}>{said}</p>}
    </li>
  );
}
const isAlert = (m: Move | undefined): boolean => (m?.is === "said" && !!m.alert) || (m?.is === "moved" && !!m.problem);

/** A task with a time today that is over: Schedule's own form is filled in for it at the same hour of the next working day. */
function Passed({ task, planned, now, go }: { task: DueTask; planned: Planned; now: number; go: Go }) {
  return (
    <li class="wu-row" data-task={task.id}>
      <Line text={task.title} note="Planned today" icon="cal" onClick={() => go(openTask(task.id))} />
      <Button size="sm" class="wu-act" label={`Plan again: \u201c${task.title}\u201d`} title={`Opens Schedule's form at the same time on ${dateWords(nextWorkingDay(now))}. Nothing is saved until you save it there.`} onClick={() => go(planAgain(task, planned, Date.now()))}>Plan again</Button>
    </li>
  );
}

/** "3 tasks moved to Mon 28 Dec. Undo", while they go and after. */
function Bulk({ close, moved, follow }: { close: CloseDay; moved: readonly Move[]; follow: Follow }) {
  const all = close.all.value, first = moved[0];
  if (all.is !== "rest") return <p class="wu-none">{all.asking ? ASKING : all.is === "moving" ? "Moving them on Board…" : "Moving them back…"}</p>;
  if (!first) return null;
  return <p class="wu-none">{movedWords(moved.map((m) => m.task), first.to)}{" "}
    <LinkButton size="inline" label={`Undo, and move ${moved.length === 1 ? "it" : `all ${moved.length}`} back`} onClick={() => { follow(""); void close.undoAll(moved.map((m) => m.task.id)); }}>Undo</LinkButton></p>;
}

/** Everything due is done or moved: one line, what was moved with a way back, and a passed time still worth planning again. */
export function DayClosed({ close, tasks, now, go, follow, onShow }: Shared & { onShow: () => void }) {
  const moves = tasks.moved.flatMap((t) => { const m = close.moves.value.get(t.id); return m?.is === "moved" ? [m] : []; });
  const problem = close.all.value.problem ?? moves.find((m) => m.is === "moved" && m.problem)?.problem;
  const again = close.passed.value.flatMap((p) => { const m = moves.find((x) => x.task.id === p.task); return m ? [{ task: m.task, planned: p }] : []; });
  return (
    <div class="wu-closed">
      <p class="wu-clear"><Icon name="check" size={14} /><span>{moves.length ? "Everything due today is done or moved." : "Nothing is left open today."} Enjoy the rest of your day.</span></p>
      {moves.length > 0 && <Bulk close={close} moved={moves} follow={follow} />}
      {problem && <p class="wu-said" role="alert">{problem}</p>}
      {again.length > 0 && <ul class="wu-lines" aria-label="Planned today">{again.slice(0, TASK_LINES).map((p) => <Passed key={p.task.id} {...p} now={now} go={go} />)}</ul>}
      <LinkButton size="inline" onClick={onShow}>Show the day</LinkButton>
    </div>
  );
}
