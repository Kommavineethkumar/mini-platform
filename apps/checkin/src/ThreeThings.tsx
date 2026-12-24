// The three things picked in the last weekly review, as one quiet line at the top of Check-ins until their week is over. One that is
// a task on the Board is ticked when that task is done; the others are ticked here.
import { useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { BoardTasks } from "./boardTasks";
import { dayString, plusDays } from "./days";
import { becameOf, type Review, type Thing } from "./review";
import { openTask } from "./reviewParts";

const NAMES = ["", "One thing", "Two things", "Three things"];

export function ThreeThings({ review, board, onTick }: { review: Review; board: BoardTasks | null; onTick(pick: Thing, done: boolean): void }) {
  const [problem, setProblem] = useState("");
  const { picks } = review, done = picks.filter(p => becameOf(p, review.week, board) === "done").length;
  const when = dayString(Date.now()) < plusDays(review.week, 7) ? "Next week" : "This week";
  return <section class="three" aria-label={`${NAMES[picks.length] ?? "Things"} for ${when.toLowerCase()}`}>
    <span class="three-when" aria-hidden="true">{when}</span>
    <ul>{picks.map(p => {
      const ticked = becameOf(p, review.week, board) === "done", { task } = p;
      return <li key={task ?? p.text}><button type="button" class="three-item" data-done={ticked ? "" : undefined} aria-pressed={task ? undefined : ticked}
        title={task ? `${p.text}. Open it on the Board` : ticked ? `${p.text}. Not done after all` : `${p.text}. Mark it done`} onClick={() => { setProblem(""); if (task) openTask(task, setProblem); else onTick(p, !ticked); }}>
        <span class="three-mark" aria-hidden="true">{ticked && <Icon name="check" size={12} />}</span><span class="three-text" dir="auto">{p.text}</span>{task && ticked && <span class="sr-only">, done</span>}
      </button></li>;
    })}</ul>
    {done === picks.length && <span class="three-all" role="status">{picks.length === 1 ? "Done." : "All done."}</span>}
    {problem && <p class="three-problem" role="alert">{problem}</p>}
  </section>;
}
