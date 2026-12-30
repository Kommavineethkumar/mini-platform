// The task in hand and the Changes view (Labs, `labsTask` with `labsCommit`): the quiet line that says a commit is for it, and, once
// it is made, the offer to mark the task done on its board.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton, LinkButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { taskLine } from "../commit/trailer";
import { openOnBoard } from "./board";
import type { TaskDesk } from "./desk";
import { type Column, isShared, move, offered, type Standing } from "./done";
import type { TaskRef } from "./model";
import { Dot } from "./TaskChip";

/** The task in hand, followed; null without one, or while the lab is off. */
export function useHand(desk: TaskDesk | null | undefined): TaskRef | null {
  const [now, set] = useState(desk?.snap.now ?? null);
  useEffect(() => { if (!desk) { set(null); return; } const read = () => set(desk.snap.now); read(); return desk.subscribe(read); }, [desk]);
  return desk ? now : null;
}

export function CommitTaskLine({ task, out, onOut }: { task: TaskRef; /** Left out of this commit. */ out: boolean; onOut(out: boolean): void }) {
  const box = useRef<HTMLDivElement>(null), pressed = useRef(false);
  // The button that was pressed goes with it: the keyboard goes to the one in its place.
  useLayoutEffect(() => { if (pressed.current) { pressed.current = false; box.current?.querySelector("button")?.focus(); } }, [out]);
  const press = (to: boolean) => { pressed.current = true; onOut(to); };
  return (
    <div ref={box} class="tk-for" title={out ? undefined : `The message ends with this line:\n${taskLine(task.title)}`}>
      {out ? <><span class="tk-for-t">The task is left out of this commit</span><LinkButton size="inline" label="Undo, and name the task" onClick={() => press(false)}>Undo</LinkButton></>
        : <><Dot id={task.id} /><span class="tk-for-t">For {task.title}</span><IconButton icon="x" size={12} label="Leave the task out" onClick={() => press(true)} /></>}
    </div>
  );
}

type Step = { is: "none"; note?: string } | { is: "open"; stands: Standing; problem?: string } | { is: "moved"; from: Column; to: Column; problem?: string } | { is: "moving"; asking: boolean; back: boolean };

/** After a commit that named `task`. Nothing shows while the board can't be changed, or the task is done already. */
export function TaskAfterCommit({ desk, task }: { desk: TaskDesk; task: TaskRef }) {
  const [step, show] = useState<Step>({ is: "none" }), box = useRef<HTMLDivElement>(null), follow = useRef(false), stop = useRef(new AbortController());
  const held = useRef(false), shared = isShared(mini.context);
  useEffect(() => {
    const mine = new AbortController(), { signal } = mine;
    stop.current = mine;
    void offered(task).then((stands) => { if (stands && !signal.aborted) show({ is: "open", stands }); });
    return () => mine.abort();
  }, [task]);
  useLayoutEffect(() => {
    if (!follow.current || step.is === "moving") return;
    follow.current = false;
    if (document.activeElement === document.body || box.current?.contains(document.activeElement)) box.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
  }, [step]);

  const press = async (was: Extract<Step, { is: "open" | "moved" }>) => {
    const back = was.is === "moved" ? { from: was.from, to: was.to } : null, { signal } = stop.current;
    follow.current = true;
    show({ is: "moving", asking: false, back: !!back });
    const r = await move(task, back, () => { if (!signal.aborted) show({ is: "moving", asking: true, back: !!back }); }, signal);
    if (r.is === "moved") {
      // Done, so it is not in hand any more; undone, it is again, unless another one was taken meanwhile.
      if (!back) { held.current = desk.snap.now?.id === task.id; if (held.current) desk.take(null); } else if (held.current && !desk.snap.now) desk.take(task);
      void desk.look(true);
    }
    if (signal.aborted) return;
    if (r.is === "failed") { show({ ...was, problem: r.problem }); return; }
    show(r.is === "not" ? { is: "none", note: r.note } : back ? { is: "open", stands: { at: r.to, done: back.to } } : { is: "moved", from: r.from, to: r.to });
  };

  if (step.is === "none" && !step.note) return null;
  const problem = "problem" in step ? step.problem : undefined;
  return (
    <div ref={box} class="gc-send tk-after">
      {problem ? <p role="alert">{problem}</p>
        : step.is === "moved" ? <p>Moved to {step.to.name} on Board{shared ? ", where others can see it" : ""}.</p>
        : step.is === "moving" ? <p>{step.asking ? "Waiting for your answer in Requests." : step.back ? "Moving the task back…" : "Moving the task…"}</p>
        : step.is === "none" ? <p>{step.note}</p>
        : step.stands.onBoard ? <p>For {task.title}. Mark it done on the board.</p>
        : <p>{shared ? "Others on this board will see the move." : <>For {task.title}</>}</p>}
      {step.is === "open" && step.stands.onBoard && <Button size="sm" title={`Open “${task.title}” on Board`} onClick={() => openOnBoard(task.id)}>Open on Board</Button>}
      {step.is === "open" && !step.stands.onBoard && <Button size="sm" title={`Move “${task.title}” to ${step.stands.done.name} on Board`} onClick={() => void press(step)}>Mark the task done</Button>}
      {step.is === "moved" && <Button size="sm" title={`Move the task back to ${step.from.name}`} onClick={() => void press(step)}>{problem ? "Try again" : "Undo"}</Button>}
    </div>
  );
}
