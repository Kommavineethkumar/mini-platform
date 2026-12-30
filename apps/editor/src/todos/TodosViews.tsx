// To-dos in your code (Labs, `labsCodeTodos`): what lies over the text. The list; the card of a line whose to-do has a task; and the
// line that asks, once, whether a to-do that is gone from the code is done. Loaded with the switch.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton, Popover } from "@mini/kit";
import { mini } from "@mini/sdk";
import { openOnBoard } from "../tasks/board";
import { type Column, isShared, move } from "../tasks/done";
import { Dot } from "../tasks/TaskChip";
import type { GoneTodo, Snap, TodoDesk } from "./desk";
import { TodosPanel } from "./TodosPanel";

export function TodosViews({ desk }: { desk: TodoDesk }) {
  const [snap, set] = useState<Snap>(desk.snap);
  useEffect(() => { set(desk.snap); return desk.subscribe(() => set(desk.snap)); }, [desk]);
  const [first] = snap.gone;
  return <>
    {first && !snap.open && <Gone key={first.task.id} desk={desk} held={first} more={snap.gone.length - 1} />}
    {snap.open && <TodosPanel desk={desk} snap={snap} />}
    {snap.card && <Card desk={desk} card={snap.card} />}
  </>;
}

/** The popover gives the focus to what carries `autofocus`: the title, so a stray Enter does nothing (as ../tasks/TaskCard.tsx). */
const takesFocus = (el: HTMLElement | null) => el?.setAttribute("autofocus", "");
function Card({ desk, card }: { desk: TodoDesk; card: NonNullable<Snap["card"]> }) {
  return (
    <Popover x={card.x} y={card.y} up={card.up} width={Math.min(320, window.innerWidth - 16)} label={card.task.title} role="dialog" modal onClose={desk.closeCard}>
      <div class="tk-card">
        <h2 class="tk-title" tabIndex={-1} ref={takesFocus}><Dot id={card.task.id} />{card.task.title}</h2>
        <p class="tk-sub">{card.stands}{card.done && ". The comment is still here."}</p>
        <div class="tk-acts">
          {card.done && <Button size="sm" onClick={() => void desk.takeOut(card.task.id)}>Take the comment out</Button>}
          <Button size="sm" onClick={() => { desk.closeCard(); openOnBoard(card.task.id); }}>Open on Board</Button>
        </div>
      </div>
    </Popover>
  );
}

type Step = { is: "ask"; problem?: string } | { is: "moving"; asking: boolean; back: boolean } | { is: "moved"; from: Column; to: Column; problem?: string } | { is: "said"; note: string };
/** How long what was done stays, while nobody is on it. */
const STAYS_MS = 10_000;

function Gone({ desk, held, more }: { desk: TodoDesk; held: GoneTodo; more: number }) {
  const [step, show] = useState<Step>({ is: "ask" }), box = useRef<HTMLDivElement>(null), follow = useRef(false), stop = useRef(new AbortController()), shared = isShared(mini.context), { task } = held;
  useEffect(() => { const mine = new AbortController(); stop.current = mine; return () => mine.abort(); }, []);
  // The button that was pressed goes with its step: the keyboard goes to the one in its place.
  useLayoutEffect(() => { if (!follow.current || step.is === "moving") return; follow.current = false; if (document.activeElement === document.body || box.current?.contains(document.activeElement)) box.current?.querySelector<HTMLElement>("button")?.focus(); }, [step]);
  useEffect(() => {
    if ((step.is !== "moved" && step.is !== "said") || ("problem" in step && step.problem)) return;
    const timer = setInterval(() => { if (!box.current?.matches(":hover, :focus-within")) desk.answered(held); }, STAYS_MS);
    return () => clearInterval(timer);
  }, [step, desk, held]);
  const press = async () => {
    const back = step.is === "moved" ? { from: step.from, to: step.to } : null, was = step, { signal } = stop.current;
    follow.current = true;
    show({ is: "moving", asking: false, back: !!back });
    const r = await move(task, back, () => { if (!signal.aborted) show({ is: "moving", asking: true, back: !!back }); }, signal);
    void desk.look(true);
    if (signal.aborted) return;
    if (r.is === "failed") { if (was.is === "ask" || was.is === "moved") show({ ...was, problem: r.problem }); return; }
    show(r.is === "not" ? { is: "said", note: r.note } : back ? { is: "said", note: `Back in ${r.to.name} on Board.` } : { is: "moved", from: r.from, to: r.to });
  };
  const problem = "problem" in step ? step.problem : undefined;
  return (
    <section ref={box} class="td-gone" aria-label="A to-do that is gone">
      <Dot id={task.id} />
      <p role={problem ? "alert" : "status"}>{problem ?? (step.is === "ask" ? <>The to-do for “{task.title}” is gone. {held.onBoard ? "If it is done, mark it on the board." : "Mark it done?"}{more > 0 && <span class="td-more"> {more} more after this.</span>}</>
        : step.is === "moving" ? (step.asking ? "Waiting for your answer in Requests." : step.back ? "Moving the task back…" : "Moving the task…")
        : step.is === "moved" ? `Moved to ${step.to.name} on Board${shared ? ", where others can see it" : ""}.` : step.note)}</p>
      {step.is === "ask" && held.onBoard && <Button size="sm" title={`Open “${task.title}” on Board`} onClick={() => { desk.answered(held); openOnBoard(task.id); }}>Open on Board</Button>}
      {step.is === "ask" && !held.onBoard && <Button size="sm" title={`Moves “${task.title}” to the last column of ${shared ? "the team's board, where others see it" : "your Board"}`} onClick={() => void press()}>{problem ? "Try again" : "Mark done"}</Button>}
      {step.is === "moved" && <Button size="sm" title={`Move the task back to ${step.from.name}`} onClick={() => void press()}>{problem ? "Try again" : "Undo"}</Button>}
      <IconButton icon="x" size={12} label={step.is === "ask" ? "Leave the task as it is" : "Close"} onClick={() => { desk.answered(held); if (box.current?.contains(document.activeElement)) document.querySelector<HTMLElement>(".ed .cm-content")?.focus(); }} />
    </section>
  );
}
