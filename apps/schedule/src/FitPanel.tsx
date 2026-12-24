// "Fit my tasks" (Labs) as it is drawn: the panel beside Week and Day (a sheet in a narrow pane), the one line above the grid, and
// what a task's block offers in the event dialog. What it all means is in useFitTasks.ts.
import { mini } from "@mini/sdk";
import { Button, Checkbox, Disclosure, Icon, IconButton, LinkButton, MenuItem, Popover, Select, Sheet, Spinner } from "@mini/kit";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { LENGTHS } from "./fitTasks";
import { shortLength } from "./lengths";
import { BOARD_APP, boardTaskOf } from "./about";
import { MINUTE, type ScheduleEvent, type Span } from "./model";
import { StartFocus } from "./StartFocus";
import { dueSaid, noTimeSaid, shortSaid, slippedSaid, timesSaid, whenSaid, type PlanTask, type TaskBlock } from "./taskBlocks";
import type { BoardState } from "./useBoardTasks";
import { isFor, isLate, isThisWeek, type Fit, type Proposal } from "./useFitTasks";

/** Narrower than this the panel would leave the days no room, so it is a sheet over them. */
export const PANEL_NARROW = 760;
const SHEET_WIDTH = 420;
const TIMES_WIDTH = 230;
/** How many of the other tasks show at once. */
const OTHERS_SHOWN = 20;

interface Common { fit: Fit; now: number; hour12: boolean }

const openBoard = () => mini.ui.openView({ app: BOARD_APP, view: "main" });

/** One proposed time: when, what is wrong with it if anything, and the two things to do about it. */
function ProposalLine({ fit, p, now, hour12 }: Common & { p: Proposal }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const over = fit.clash(p.key);
  const when = whenSaid(p, now, hour12);
  const times = at ? fit.otherTimes(p.key) : [];
  return (
    <div class="fit-time" data-proposal={p.key}>
      <span class="fit-when">{when}{p.parts > 1 && <span class="fit-part"> Part {p.part} of 2</span>}{p.of.length > 1 && <span class="fit-part"> · {p.title}</span>}</span>
      <Button size="sm" kind="ghost" haspopup="menu" expanded={!!at} label={`Other times for ${p.title}, now ${when}`} onClick={(e) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setAt(at ? null : { x: Math.max(0, r.right - TIMES_WIDTH), y: r.bottom + 4 });
      }}>Other times</Button>
      {(over !== null || p.start < now) && <span class="fit-warn"><Icon name="warn" size={12} />{p.start < now ? "This time has passed." : `Overlaps “${over}”.`}</span>}
      {at && (
        <Popover x={at.x} y={at.y} width={TIMES_WIDTH} label="Other times" onClose={() => setAt(null)}>
          {times.length === 0 && <p class="fit-none">No other open time was found.</p>}
          {times.map((s) => (
            <MenuItem key={s.start} sub={isLate(s, p.of, now) ? (p.of.length > 1 ? "after the first date" : "after its date") : undefined} onClick={() => { setAt(null); fit.move(p.key, s.start); }}>{whenSaid(s, now, hour12)}</MenuItem>
          ))}
        </Popover>
      )}
    </div>
  );
}

/** `last`: the last row of those that share a block, where its one time stands. */
function TaskRow({ fit, task, now, hour12, last }: Common & { task: PlanTask; last: (p: Proposal) => boolean }) {
  const all = fit.proposals.filter((p) => isFor(p, task.id)), mine = all.filter((p) => p.of.length === 1 || last(p)), shared = all.find((p) => p.of.length > 1);
  const short = fit.shorts.get(task.id);
  const aside = fit.aside(task.id);
  const minutes = fit.length(task.id);
  const options = [...new Set<number>([...LENGTHS, minutes])].sort((a, b) => a - b).map((m) => ({ value: String(m), label: shortLength(m * MINUTE) }));
  const due = task.due || !fit.asked ? dueSaid(task, now) : null;
  return (
    <li class="fit-task" data-task={task.id}>
      <div class="fit-row">
        <Checkbox checked={fit.ticked(task.id)} disabled={fit.writing} onChange={(v) => fit.tick(task.id, v)}
          label={<span class="fit-title" title={task.title}>{task.title}</span>}
          sub={<span class="fit-sub">{due && <span class="fit-due"><span class={due.startsWith("Was") ? "fit-late" : undefined}>{due}</span>{task.note?.title ? <span title={task.note.title}> · {task.note.title}</span> : null}</span>}{shared && <span class="fit-aside"><Icon name="clock" size={12} />One of {shared.title}</span>}{aside.length > 0 && <span class="fit-aside"><Icon name="clock" size={12} />Set aside {timesSaid(aside, now, hour12)}</span>}</span>} />
        <Select ariaLabel={`Length of ${task.title}`} width={104} value={String(minutes)} options={options} disabled={fit.writing} onChange={(v) => fit.setLength(task.id, Number(v))} />
      </div>
      {mine.length > 0 && <div class="fit-times">
        {mine[0]?.parts === 2 && <p class="fit-split">No open time is long enough, so it is split in two.</p>}
        {mine.map((p) => <ProposalLine key={p.key} fit={fit} p={p} now={now} hour12={hour12} />)}
      </div>}
      {short && <div class="fit-times fit-short">
        <p><Icon name="info" size={12} />{shortSaid({ due: task.due, only: fit.only, near: short.near, now, hour12 })}</p>
        {short.near.length > 0 && <Button size="sm" onClick={() => fit.useNear(task.id)}>Use {short.near.length > 1 ? "these times" : "this time"}</Button>}
      </div>}
    </li>
  );
}

/** Blocks whose time passed with the task still open. One that a few to-dos shared names those that are. */
function Slipped({ fit, now, hour12 }: Common) {
  const heading = useId();
  if (fit.slipped.length === 0) return null;
  const titleOf = (b: TaskBlock) => (b.of.length > 1 ? b.value.title : fit.tasks.find((t) => t.id === b.of[0]?.key)?.title ?? b.value.title);
  const stays = (b: TaskBlock) => `Takes the block off the schedule. ${fit.left(b).some((t) => t.note) ? (b.of.length > 1 ? "The to-dos stay in their notes." : "The to-do stays in its note.") : "The task stays on the Board."}`;
  const whole = fit.slipped.length === 1 ? fit.slipped[0] : undefined, several = whole && fit.left(whole).length > 1;
  return (
    <section class="fit-slipped" aria-labelledby={heading}>
      <h3 id={heading}>Did not happen</h3>
      <p class="fit-by">{several ? "Its time has passed and these are still open." : whole ? "Its time has passed and the task is still open." : "Their times have passed and the tasks are still open."}</p>
      <ul>
        {fit.slipped.map((b) => (
          <li key={b.id} class="fit-slip">
            <span class="fit-slip-text"><span class="fit-title" title={titleOf(b)}>{titleOf(b)}</span><span class="fit-sub"><span>{whenSaid(b.value, now, hour12)}</span></span>
              {b.of.length > 1 && <ul class="fit-open" aria-label="Still open">{fit.left(b).map((t) => <li key={t.id} title={t.title}>{t.title}</li>)}</ul>}</span>
            <Button size="sm" disabled={fit.writing} label={`Move ${titleOf(b)} to the next open time`} title="To the next open time" onClick={() => fit.moveOn([b])}>Move</Button>
            <Button size="sm" kind="ghost" disabled={fit.writing} label={`Drop the block for ${titleOf(b)}`} title={stays(b)} onClick={() => fit.drop([b])}>Drop</Button>
          </li>
        ))}
      </ul>
      {fit.slipped.length > 1 && <div class="fit-all">
        <Button size="sm" disabled={fit.writing} onClick={() => fit.moveOn(fit.slipped)}>Move all to open times</Button>
        <Button size="sm" kind="ghost" disabled={fit.writing} onClick={() => fit.drop(fit.slipped)}>Drop all</Button>
      </div>}
    </section>
  );
}

function Body({ fit, now, hour12, goesBy, onHours, thisWeek }: Common & { goesBy: string; onHours: (() => void) | undefined; thisWeek: boolean }) {
  const [most, setMost] = useState(OTHERS_SHOWN);
  const heading = useId();
  const row = (t: PlanTask, i: number, list: PlanTask[]) => <TaskRow key={t.id} fit={fit} task={t} now={now} hour12={hour12} last={(p) => !list.slice(i + 1).some((x) => isFor(p, x.id))} />;
  // What another app asks to place is all there; else each app answers for itself, and what one of them has never waits for the other.
  const [board, notes]: BoardState[] = fit.asked ? ["ok", "ok"] : [fit.board, fit.notes];
  const nothing = fit.first.length + fit.others.length === 0;
  const missing = <Unread board={board} notes={notes} retry={fit.retry} />;
  if (nothing && fit.slipped.length === 0 && fit.freeable.length === 0) {
    if (board === "loading") return <p class="fit-by" role="status"><Spinner /> Looking for your Board tasks…</p>;
    if (board !== "ok" && notes === "loading") return <p class="fit-by" role="status"><Spinner /> Looking for to-dos in Notes…</p>;
    if (board !== "ok") return missing;
  }
  const chosen = fit.others.filter((t) => fit.ticked(t.id)).length;
  // The Board's tasks, then the to-dos: those that share a block then stand together, over its one time.
  const [tasks, todos] = [fit.first.filter((t) => !t.note), fit.first.filter((t) => t.note)];
  return (
    <>
      <Slipped fit={fit} now={now} hour12={hour12} />
      {fit.freeable.length > 0 && <section class="fit-free" aria-label="Done already">
        <span class="fit-words">Done already: {[...new Set(fit.freeable.map((b) => b.value.title))].slice(0, 2).join(", ")}{new Set(fit.freeable.map((b) => b.value.title)).size > 2 ? " and more" : ""}</span>
        <Button size="sm" disabled={fit.writing} onClick={fit.free}>Free up {fit.freeable.length} {fit.freeable.length === 1 ? "block" : "blocks"}</Button>
      </section>}
      {nothing ? <p class="fit-by" role="status">{fit.asked ? "These tasks are finished on the Board, so there is nothing to place."
        : `${fit.slipped.length > 0 ? "You have no other open tasks on the Board" : "You have no open tasks on the Board"}${notes === "ok" ? `, and no ${fit.slipped.length > 0 ? "other " : ""}to-do in Notes is due ${thisWeek ? "this week" : "by then"}` : ""}.`}{!fit.asked && fit.slipped.length === 0 && <> <LinkButton size="inline" onClick={() => openBoard()}>Open Board</LinkButton></>}</p>
        : <section aria-labelledby={heading}>
            <h3 id={heading}>{fit.asked ? fit.only !== null ? `To place on ${new Date(fit.only).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}` : "To place"
              : thisWeek ? "Due this week or earlier" : "Due by the end of the week shown"}</h3>
            {tasks.length > 0 ? <ul class="fit-list">{tasks.map(row)}</ul> : todos.length === 0 && <p class="fit-by">Nothing else is due{thisWeek ? " this week" : " by then"}.</p>}
            {todos.length > 0 && <>
              <h4 id={`${heading}-notes`} class={tasks.length > 0 ? "after" : undefined}><Icon name="note" size={12} />From Notes</h4>
              <ul class="fit-list" aria-labelledby={`${heading}-notes`}>{todos.map(row)}</ul>
            </>}
          </section>}
      {fit.asked && <LinkButton tone="muted" onClick={fit.showAll}>Show all my tasks</LinkButton>}
      {fit.others.length > 0 && (
        <Disclosure title={`Other open tasks (${fit.others.length})`} sub={chosen > 0 ? `${chosen} chosen` : undefined}>
          <ul class="fit-list">{fit.others.slice(0, most).map(row)}</ul>
          {fit.others.length > most && <LinkButton tone="muted" onClick={() => setMost(most + OTHERS_SHOWN)}>Show more</LinkButton>}
        </Disclosure>
      )}
      {missing}
      <p class="fit-by">{goesBy}{onHours && <>{" "}<LinkButton size="inline" haspopup="dialog" onClick={onHours}>Change my hours</LinkButton></>}</p>
    </>
  );
}

/** One quiet line for an app that did not say what it has. What the other one has is listed all the same. */
function Unread({ board = "ok", notes = "ok", retry }: { board?: BoardState | undefined; notes?: BoardState | undefined; retry: () => void }) {
  const said = [
    board === "missing" ? "Board is not installed or is turned off, so there are no tasks to fit."
      : board === "denied" ? "Schedule isn’t allowed to read Board tasks."
      : board === "failed" ? "The Board did not answer, so its tasks cannot be listed right now." : "",
    // One permission covers both apps, and one missing beside the other needs no second sentence.
    notes === "missing" && board === "ok" ? "Notes is not installed or is turned off, so only Board tasks are listed."
      : notes === "denied" && board !== "denied" ? "Schedule isn’t allowed to read to-dos in Notes."
      : notes === "failed" ? "Notes did not answer, so its to-dos are not listed." : "",
  ].filter(Boolean);
  if (said.length === 0) return null;
  return <p class="fit-by" role="status">{said.join(" ")}{[board, notes].some((s) => s === "denied" || s === "failed") && <> <LinkButton size="inline" onClick={retry}>Try again</LinkButton></>}</p>;
}

function Foot({ fit }: { fit: Fit }) {
  const n = fit.proposals.length;
  const found = n > 0 || fit.shorts.size > 0;
  const chosen = [...fit.first, ...fit.others].some((t) => fit.ticked(t.id));
  const listed = fit.first.length + fit.others.length > 0;
  // The button that was pressed goes with what it found; focus follows to the one that is next, never to nothing.
  const box = useRef<HTMLDivElement>(null);
  const was = useRef(found);
  // Before the app's own rescue of a lost focus (keepFocus.ts), which would take it out of the panel.
  useLayoutEffect(() => {
    if (was.current === found) return;
    was.current = found;
    // The first dashed block comes into sight when the hours shown are other ones.
    if (found) document.querySelector<HTMLElement>(".schedule-app .ev.proposed")?.scrollIntoView?.({ block: "nearest" });
    if (document.activeElement === document.body || document.activeElement === null) box.current?.querySelector<HTMLElement>(".fit-do button:not([disabled])")?.focus({ preventScroll: true });
  }, [found]);
  return (
    <div class="fit-foot" ref={box}>
      <p class="fit-said" role="status">{fit.note}</p>
      {listed && <div class="fit-do">
        {n > 0 ? <Button key="add" kind="primary" disabled={fit.writing} onClick={fit.add}>{fit.writing ? "Adding…" : `Add ${n} ${n === 1 ? "block" : "blocks"}`}</Button>
          : <Button key="find" kind="primary" disabled={!chosen || fit.writing} onClick={fit.find}>Find times</Button>}
        {found && <Button key="clear" kind="ghost" disabled={fit.writing} onClick={fit.clear}>Clear</Button>}
      </div>}
    </div>
  );
}

const sub = (othersSeeBusy: boolean) => `Nothing is added until you press Add. ${othersSeeBusy ? "Others here see only that you are busy then." : "Nobody is told."}`;

export interface FitPanelProps extends Common { narrow: boolean; /** Others here see when this person is busy with their Only me events (busy.ts). */ othersSeeBusy: boolean; week: Span; goesBy: string; /** "My working hours" (Labs): opens them. */ onHours?: (() => void) | undefined; onClose: () => void }

/** Beside the grid in a wide pane, so its dashed blocks can be seen and moved; a sheet over it in a narrow one. */
export function FitPanel({ fit, now, hour12, narrow, othersSeeBusy, week, goesBy, onHours, onClose }: FitPanelProps) {
  const panel = useRef<HTMLElement>(null);
  const heading = useId();
  // A pressed dashed block leads to its own line; the sheet takes focus by itself.
  useEffect(() => {
    const line = fit.revealed && document.querySelector<HTMLElement>(`[data-proposal="${CSS.escape(fit.revealed.key)}"] button`);
    if (line) line.focus(); else if (!narrow) panel.current?.focus({ preventScroll: true });
  }, [narrow, fit.revealed]);
  const body = <Body fit={fit} now={now} hour12={hour12} goesBy={goesBy} onHours={onHours} thisWeek={isThisWeek(week, now)} />;
  if (narrow) return <Sheet title="Fit my tasks" sub={sub(othersSeeBusy)} width={SHEET_WIDTH} scrim onClose={onClose} footer={<Foot fit={fit} />}><div class="fit-body">{body}</div></Sheet>;
  return (
    <aside ref={panel} class="fit-panel" tabIndex={-1} aria-labelledby={heading} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onClose(); } }}>
      <header class="fit-head"><div><h2 id={heading}>Fit my tasks</h2><p>{sub(othersSeeBusy)}</p></div><IconButton icon="x" label="Close" onClick={onClose} /></header>
      <div class="fit-body fit-scroll">{body}</div>
      <Foot fit={fit} />
    </aside>
  );
}

export interface FitLineSays { said: string; press: "Review" | "Fit my tasks"; clear?: true }
/** What is most worth a press while the panel is closed, or null: then the line is not there at all. */
export function fitLineSays(fit: Fit, now: number, week: Span): FitLineSays | null {
  const thisWeek = isThisWeek(week, now);
  const n = fit.proposals.length;
  if (n > 0) return { said: fit.note ?? `${n} proposed ${n === 1 ? "block is" : "blocks are"} not added yet.`, press: "Review", clear: true };
  if (fit.noTime.count > 0) return { said: noTimeSaid(fit.noTime.count, thisWeek, fit.noTime), press: "Fit my tasks" };
  if (fit.slipped.length > 0 && thisWeek) return { said: slippedSaid(fit.slipped.length), press: "Fit my tasks" };
  if (fit.freeable.length > 0 && thisWeek) return { said: `${fit.freeable.length} ${fit.freeable.length === 1 ? "block is for a task that is" : "blocks are for tasks that are"} done.`, press: "Review" };
  return null;
}

export function FitLine({ fit, says }: { fit: Fit; says: FitLineSays }) {
  return (
    <section class="hold-line fit-line" data-fits={says.press === "Fit my tasks" ? "" : undefined} aria-label="Fit my tasks">
      <Icon name="kanban" size={14} />
      <span class="hold-said" role="status">{says.said}</span>
      <Button size="sm" disabled={fit.writing} haspopup="dialog" onClick={() => fit.setOpen(true)}>{says.press}</Button>
      {says.clear && <Button size="sm" kind="ghost" disabled={fit.writing} onClick={fit.clear}>Clear</Button>}
    </section>
  );
}

/**
 * In the event dialog, after the line that names the task and opens it: how the task stands, and a focus block for it. Only what
 * the Board said: a task that is not in its answer has nothing said about it.
 */
export function TaskBlockMore({ value, tasks, focusHere, now }: { value: ScheduleEvent; tasks: PlanTask[]; focusHere: boolean; now: number }) {
  const id = boardTaskOf(value);
  const task = tasks.find((t) => t.id === id);
  if (id === null || !task) return null;
  return (
    <div class="task-row">
      <span class="task-row-said">{task.done && <Icon name="check" size={14} />}{task.done ? "The task is done." : value.end <= now ? "The task is still open." : `${dueSaid(task, now)}.`}</span>
      {focusHere && !task.done && <StartFocus value={value} taskId={id} />}
    </div>
  );
}
