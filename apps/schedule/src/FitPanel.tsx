// "Fit my tasks" (Labs) as it is drawn: the panel beside Week and Day (a sheet in a narrow pane), the one line above the grid, and
// what a task's block offers in the event dialog. What it all means is in useFitTasks.ts.
import { mini } from "@mini/sdk";
import { Button, Checkbox, Disclosure, Icon, IconButton, LinkButton, MenuItem, Popover, Select, Sheet, Spinner } from "@mini/kit";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { LENGTHS } from "./fitTasks";
import { shortLength } from "./lengths";
import { BOARD_APP, taskKeyOf } from "./about";
import { MINUTE, type ScheduleEvent, type Span } from "./model";
import { dueSaid, focusMinutes, noTimeSaid, shortSaid, slippedSaid, timesSaid, whenSaid, type BoardTask, type TaskBlock } from "./taskBlocks";
import { isLate, isThisWeek, type Fit, type Proposal } from "./useFitTasks";

/** Narrower than this the panel would leave the days no room, so it is a sheet over them. */
export const PANEL_NARROW = 760;
const SHEET_WIDTH = 420;
const TIMES_WIDTH = 230;
/** How many of the other tasks show at once. */
const OTHERS_SHOWN = 20;

interface Common { fit: Fit; now: number; hour12: boolean }

const openBoard = () => mini.ui.openView({ app: BOARD_APP, view: "main" });

/** One proposed time: when, what is wrong with it if anything, and the two things to do about it. */
function ProposalLine({ fit, p, task, now, hour12 }: Common & { p: Proposal; task: BoardTask }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const over = fit.clash(p.key);
  const when = whenSaid(p, now, hour12);
  const times = at ? fit.otherTimes(p.key) : [];
  return (
    <div class="fit-time" data-proposal={p.key}>
      <span class="fit-when">{when}{p.parts > 1 && <span class="fit-part"> Part {p.part} of 2</span>}</span>
      <Button size="sm" kind="ghost" haspopup="menu" expanded={!!at} label={`Other times for ${task.title}, now ${when}`} onClick={(e) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setAt(at ? null : { x: Math.max(0, r.right - TIMES_WIDTH), y: r.bottom + 4 });
      }}>Other times</Button>
      {(over !== null || p.start < now) && <span class="fit-warn"><Icon name="warn" size={12} />{p.start < now ? "This time has passed." : `Overlaps “${over}”.`}</span>}
      {at && (
        <Popover x={at.x} y={at.y} width={TIMES_WIDTH} label="Other times" onClose={() => setAt(null)}>
          {times.length === 0 && <p class="fit-none">No other open time was found.</p>}
          {times.map((s) => (
            <MenuItem key={s.start} sub={isLate(s, task) ? "after its date" : undefined} onClick={() => { setAt(null); fit.move(p.key, s.start); }}>{whenSaid(s, now, hour12)}</MenuItem>
          ))}
        </Popover>
      )}
    </div>
  );
}

function TaskRow({ fit, task, now, hour12 }: Common & { task: BoardTask }) {
  const mine = fit.proposals.filter((p) => p.taskId === task.id);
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
          sub={<span class="fit-sub">{(due || task.todo) && <span>{due && <span class={due.startsWith("Was") ? "fit-late" : undefined}>{due}</span>}{due && task.todo && " · "}{task.todo && "Notes"}</span>}{aside.length > 0 && <span class="fit-aside"><Icon name="clock" size={11} />Set aside {timesSaid(aside, now, hour12)}</span>}</span>} />
        <Select ariaLabel={`Length of ${task.title}`} width={104} value={String(minutes)} options={options} disabled={fit.writing} onChange={(v) => fit.setLength(task.id, Number(v))} />
      </div>
      {mine.length > 0 && <div class="fit-times">
        {mine[0]?.parts === 2 && <p class="fit-split">No open time is long enough, so it is split in two.</p>}
        {mine.map((p) => <ProposalLine key={p.key} fit={fit} p={p} task={task} now={now} hour12={hour12} />)}
      </div>}
      {short && <div class="fit-times fit-short">
        <p><Icon name="info" size={12} />{shortSaid({ due: task.due, only: fit.only, near: short.near, now, hour12 })}</p>
        {short.near.length > 0 && <Button size="sm" onClick={() => fit.useNear(task.id)}>Use {short.near.length > 1 ? "these times" : "this time"}</Button>}
      </div>}
    </li>
  );
}

/** Blocks whose time passed with the task still open. */
function Slipped({ fit, now, hour12 }: Common) {
  const heading = useId();
  if (fit.slipped.length === 0) return null;
  const taskOf = (b: TaskBlock) => fit.tasks.find((t) => t.id === b.taskId), titleOf = (b: TaskBlock) => taskOf(b)?.title ?? b.value.title;
  return (
    <section class="fit-slipped" aria-labelledby={heading}>
      <h3 id={heading}>Did not happen</h3>
      <p class="fit-by">{fit.slipped.length === 1 ? "Its time has passed and the task is still open." : "Their times have passed and the tasks are still open."}</p>
      <ul>
        {fit.slipped.map((b) => (
          <li key={b.id} class="fit-slip">
            <span class="fit-slip-text"><span class="fit-title" title={titleOf(b)}>{titleOf(b)}</span><span class="fit-sub">{whenSaid(b.value, now, hour12)}</span></span>
            <Button size="sm" disabled={fit.writing} label={`Move ${titleOf(b)} to the next open time`} title="To the next open time" onClick={() => fit.moveOn([b])}>Move</Button>
            <Button size="sm" kind="ghost" disabled={fit.writing} label={`Drop the block for ${titleOf(b)}`} title={`Takes the block off the schedule. ${taskOf(b)?.todo ? "The to-do stays in its note." : "The task stays on the Board."}`} onClick={() => fit.drop([b])}>Drop</Button>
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

function Body({ fit, now, hour12, goesBy, thisWeek }: Common & { goesBy: string; thisWeek: boolean }) {
  const [most, setMost] = useState(OTHERS_SHOWN);
  const heading = useId();
  const row = (t: BoardTask) => <TaskRow key={t.id} fit={fit} task={t} now={now} hour12={hour12} />;
  if (!fit.asked && fit.board === "loading") return <p class="fit-by" role="status"><Spinner /> Looking for your Board tasks…</p>;
  const nothing = fit.first.length + fit.others.length === 0;
  const unread = !fit.asked && fit.board !== "ok" && (
    <p class="fit-by" role="status">
      {fit.board === "missing" ? "Board is not installed here, so there are no tasks to fit."
        : fit.board === "denied" ? "Schedule isn’t allowed to read Board tasks."
        : "The Board did not answer, so its tasks cannot be listed right now."}
      {fit.board !== "missing" && <> <LinkButton size="inline" onClick={fit.retry}>Try again</LinkButton></>}
    </p>
  );
  const chosen = fit.others.filter((t) => fit.ticked(t.id)).length;
  // To-dos from notes are still listed when the Board gives no answer.
  if (unread && nothing && fit.slipped.length === 0) return unread;
  return (
    <>
      {unread}
      <Slipped fit={fit} now={now} hour12={hour12} />
      {fit.freeable.length > 0 && <section class="fit-free" aria-label="Done already">
        <span class="fit-words">Done already: {[...new Set(fit.freeable.map((b) => b.value.title))].slice(0, 2).join(", ")}{new Set(fit.freeable.map((b) => b.taskId)).size > 2 ? " and more" : ""}</span>
        <Button size="sm" disabled={fit.writing} onClick={fit.free}>Free up {fit.freeable.length} {fit.freeable.length === 1 ? "block" : "blocks"}</Button>
      </section>}
      {nothing ? unread ? null : <p class="fit-by" role="status">{fit.asked ? "These tasks are finished on the Board, so there is nothing to place."
        : fit.slipped.length > 0 ? "You have no other open tasks on the Board." : "You have no open tasks on the Board."}{!fit.asked && fit.slipped.length === 0 && <> <LinkButton size="inline" onClick={() => openBoard()}>Open Board</LinkButton></>}</p>
        : <section aria-labelledby={heading}>
            <h3 id={heading}>{fit.asked ? fit.only !== null ? `To place on ${new Date(fit.only).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}` : "To place"
              : thisWeek ? "Due this week or earlier" : "Due by the end of the week shown"}</h3>
            {fit.first.length > 0 ? <ul class="fit-list">{fit.first.map(row)}</ul> : <p class="fit-by">Nothing else is due{thisWeek ? " this week" : " by then"}.</p>}
          </section>}
      {fit.asked && <LinkButton tone="muted" onClick={fit.showAll}>Show all my tasks</LinkButton>}
      {fit.others.length > 0 && (
        <Disclosure title={`Other open tasks (${fit.others.length})`} sub={chosen > 0 ? `${chosen} chosen` : undefined}>
          <ul class="fit-list">{fit.others.slice(0, most).map(row)}</ul>
          {fit.others.length > most && <LinkButton tone="muted" onClick={() => setMost(most + OTHERS_SHOWN)}>Show more</LinkButton>}
        </Disclosure>
      )}
      <p class="fit-by">{goesBy}</p>
    </>
  );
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

export interface FitPanelProps extends Common { narrow: boolean; /** Others here see when this person is busy with their Only me events (busy.ts). */ othersSeeBusy: boolean; week: Span; goesBy: string; onClose: () => void }

/** Beside the grid in a wide pane, so its dashed blocks can be seen and moved; a sheet over it in a narrow one. */
export function FitPanel({ fit, now, hour12, narrow, othersSeeBusy, week, goesBy, onClose }: FitPanelProps) {
  const panel = useRef<HTMLElement>(null);
  const heading = useId();
  // A pressed dashed block leads to its own line; the sheet takes focus by itself.
  useEffect(() => {
    const line = fit.revealed && document.querySelector<HTMLElement>(`[data-proposal="${CSS.escape(fit.revealed.key)}"] button`);
    if (line) line.focus(); else if (!narrow) panel.current?.focus({ preventScroll: true });
  }, [narrow, fit.revealed]);
  const body = <Body fit={fit} now={now} hour12={hour12} goesBy={goesBy} thisWeek={isThisWeek(week, now)} />;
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
  if (fit.board !== "ok") return null;
  if (fit.noTime > 0) return { said: noTimeSaid(fit.noTime, thisWeek), press: "Fit my tasks" };
  if (fit.slipped.length > 0 && thisWeek) return { said: slippedSaid(fit.slipped.length), press: "Fit my tasks" };
  if (fit.freeable.length > 0 && thisWeek) return { said: `${fit.freeable.length} ${fit.freeable.length === 1 ? "block is for a task that is" : "blocks are for tasks that are"} done.`, press: "Review" };
  return null;
}

export function FitLine({ fit, says }: { fit: Fit; says: FitLineSays }) {
  return (
    <section class="hold-line fit-line" aria-label="Fit my tasks">
      <Icon name="kanban" size={13} />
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
export function TaskBlockMore({ value, tasks, focusHere, now }: { value: ScheduleEvent; tasks: BoardTask[]; focusHere: boolean; now: number }) {
  const [said, setSaid] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const id = taskKeyOf(value);
  const task = tasks.find((t) => t.id === id);
  if (id === null || !task) return null;
  const start = async () => {
    const workspace = mini.context?.workspace;
    if (starting || !workspace) return;
    setStarting(true); setSaid(null);
    let words = "Mini did not confirm a focus block. Look in Focus before you try again.";
    try {
      const r = await mini.intents.send({ intent: "focus.start", data: { title: value.title, minutes: focusMinutes(value, Date.now()), ...(task.todo ? {} : { linkedTaskId: id }), expectedWorkspace: workspace } });
      if (r.ok) words = "Focus started.";
      else if (r.status === "pending") words = "Focus is waiting for your answer in Requests.";
      else if (r.status === "cancelled") words = "Focus was not started.";
      else if (r.status === "none") words = "Focus is not installed here.";
      else if (r.error?.code === "conflict") words = "A focus block is already running. End it first.";
    } catch { /* the words above */ }
    if (!alive.current) return;
    setStarting(false); setSaid(words);
  };
  return (
    <div class="task-row">
      <span class="task-row-said">{task.done && <Icon name="check" size={13} />}{task.done ? "The task is done." : value.end <= now ? `The ${task.todo ? "to-do" : "task"} is still open.` : `${dueSaid(task, now)}.`}</span>
      {focusHere && !task.done && <Button size="sm" icon="play" disabled={starting} onClick={() => void start()}>{starting ? "Starting…" : "Start focus"}</Button>}
      <span class="task-row-note" role="status">{said}</span>
    </div>
  );
}
