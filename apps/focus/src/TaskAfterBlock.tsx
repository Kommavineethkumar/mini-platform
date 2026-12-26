// What a finished block that came from a Board task offers: the task opened, another block for it, or marked done on its board
// with one press, with a way back. A team's task is finished on the board itself, so there it is only opened. The board is read when this shows and again at every press, so nothing is decided on an old answer, and the task
// is moved back only while it still stands where the press put it.
import { mini } from "@mini/sdk";
import { Icon, LinkButton, useMakesRoom } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { actionIds, samePlace, TASKS_ACTION, type BoardColumn, type TaskLink } from "./focusTasks";
import { here, openTask } from "./FocusTasksView";
import { isDone, MOVE_ACTION, refusalWords, standingOf, unsure, type Standing } from "./taskDone";

type Step =
  /** Nothing to offer but opening it: it is done, gone, on another board, or Board is not here. */
  | { is: "none"; note?: string }
  | { is: "open"; done: BoardColumn; onBoard?: true; note?: string; problem?: string }
  | { is: "moved"; from: BoardColumn; done: BoardColumn; problem?: string }
  | { is: "moving"; from?: BoardColumn; done: BoardColumn; asking: boolean };

const readBoard = async (id: string): Promise<Standing | null> => standingOf(await mini.call<unknown>(TASKS_ACTION, { limit: 500 }), id);

/** Keyed by its block, so another block's task starts fresh. */
export function TaskAfterBlock({ link, disabled, onKeep, onMoved }: {
  link: TaskLink;
  disabled: boolean;
  /** Another block for the task, while it is open. Left out when Start would do the same. */
  onKeep?: () => void;
  /** The task was moved to done, or back. */
  onMoved: () => void;
}) {
  const [step, setStep] = useState<Step>({ is: "none" });
  const now = useRef(step);
  const show = (s: Step) => { now.current = s; setStep(s); };
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(false);
  // The button that was pressed goes with what it did, so the keyboard goes to what took its place.
  useLayoutEffect(() => {
    if (!follow.current || step.is === "moving") return;
    follow.current = false;
    if (document.activeElement === document.body || box.current?.contains(document.activeElement)) box.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
  }, [step]);

  const alive = useRef(true), stop = useRef<AbortController>();
  useEffect(() => () => { alive.current = false; stop.current?.abort(); }, []);
  // Board's own actions work on the board in front, so a task of another project is only opened, never moved from here.
  const mine = () => alive.current && samePlace(link.place, here());
  useEffect(() => {
    let turn = 0;
    const look = async () => {
      const t = ++turn, was = now.current;
      if (was.is === "moving") return;
      if (!mine()) { show({ is: "none" }); return; }
      const ids = await Promise.resolve().then(() => mini.cap("actions.invoke", "list", {})).then(actionIds, () => null);
      const s = ids?.has(TASKS_ACTION) && ids.has(MOVE_ACTION) ? await readBoard(link.taskId).catch(() => null) : null;
      if (t !== turn || now.current !== was || !mine()) return;
      if (was.is === "moved" && s?.at.id === was.done.id) return;
      show(s && !isDone(s) ? { is: "open", done: s.done, ...(s.onBoard ? { onBoard: true } : {}) } : { is: "none" });
    };
    void look();
    const offVisible = mini.on("visibility", (v: boolean) => { if (v) void look(); });
    const offContext = mini.on("context", () => { void look(); });
    return () => { turn++; offVisible(); offContext(); };
  }, []);

  /** Move the task to a column. Answers where it stands after, or throws why it did not move. */
  const send = async (to: BoardColumn, asked: () => void): Promise<void> => {
    stop.current = new AbortController();
    const r = await mini.invokeOrWait(MOVE_ACTION, { id: link.taskId, column: to.id }, { signal: stop.current.signal, onPending: asked });
    if (r.status === "denied") throw r.error;
  };
  /** One press: read the board, let `may` say whether the move still makes sense, move, and say how it went. */
  const move = async (back: boolean, moving: Extract<Step, { is: "moving" }>, may: (s: Standing | null) => { to: BoardColumn; from: BoardColumn } | Step, failed: (problem: string) => Step) => {
    if (now.current.is === "moving") return;
    follow.current = true;
    show(moving);
    let asking = false, plan: ReturnType<typeof may> | undefined;
    try {
      const s = await readBoard(link.taskId);
      if (!mine()) return;
      plan = may(s);
      if ("is" in plan) { show(plan); return; }
      const { to, from } = plan;
      try {
        await send(to, () => { asking = true; if (alive.current) show({ ...moving, asking: true }); });
      } catch (e) {
        // The answer may be all that was lost. Where the task stands now says it.
        const after = unsure(e) && mine() ? await readBoard(link.taskId).catch(() => null) : null;
        if (after?.at.id !== to.id) throw e;
      }
      if (alive.current) onMoved();
      if (alive.current) show(!mine() ? { is: "none" } : back ? { is: "open", done: from, note: `Moved back to ${to.name}.` } : { is: "moved", from, done: to });
    } catch (e) {
      if (alive.current) show(failed(refusalWords(e, asking, back)));
    }
  };
  const markDone = (done: BoardColumn) => void move(false, { is: "moving", done, asking: false },
    (s) => (!s ? { is: "none", note: "The task is no longer on this board." } : isDone(s) ? { is: "none", note: `The task is already in ${s.done.name} on Board.` } : { to: s.done, from: s.at }),
    (problem) => ({ is: "open", done, problem }));
  const undo = (from: BoardColumn, done: BoardColumn) => void move(true, { is: "moving", from, done, asking: false },
    (s) => (s?.at.id === done.id ? { to: from, from: done } : { is: "none", note: s ? `The task was moved to ${s.at.name} since, so it was left there.` : "The task is no longer on this board." }),
    (problem) => ({ is: "moved", from, done, problem }));

  const problem = "problem" in step ? step.problem : undefined;
  const busy = step.is === "moving", marking = busy && !step.from, canMark = marking || (step.is === "open" && !step.onBoard);
  const said = busy ? (step.asking ? "Waiting for your answer in Requests." : marking ? "" : "Moving the task back…")
    : step.is === "moved" ? `Moved to ${step.done.name} on Board.` : (step.note ?? "");
  // What the press did is said over the buttons, which make room for it.
  useMakesRoom(box, problem ?? said, ":scope > p");
  return <div class="task-after" ref={box}>
    {!problem && (said || step.is === "moved") && <p>
      <span role="status">{said}</span>
      {step.is === "moved" && <> <LinkButton size="inline" label={`Undo, and move the task back to ${step.from.name}`} onClick={() => undo(step.from, step.done)}>Undo</LinkButton></>}
    </p>}
    {problem && <p role="alert">{problem}{step.is === "moved" && <> <LinkButton size="inline" onClick={() => undo(step.from, step.done)}>Try again</LinkButton></>}</p>}
    <div class="actions">
      {canMark && <button type="button" class="sec-btn" disabled={disabled || busy} title={`Move this block's task to ${step.done.name} on Board`} onClick={() => markDone(step.done)}><Icon name="check" size={14} />{marking ? "Moving the task…" : "Mark done in Board"}</button>}
      {onKeep && (step.is === "open" || marking) && <button type="button" class="sec-btn quiet" disabled={disabled || busy} title="Start another block for the same task" onClick={onKeep}><Icon name="play" size={14} />Keep going</button>}
      <button type="button" class="sec-btn quiet" disabled={disabled} title="Open this block's task on Board" onClick={() => openTask(link)}><Icon name="kanban" size={14} />Open task</button>
    </div>
  </div>;
}
