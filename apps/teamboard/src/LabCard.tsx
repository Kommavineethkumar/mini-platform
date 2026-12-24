import { Icon, Pill } from "@mini/kit";
import { HowLine } from "./AskProgress";
import { dueInfo } from "./core";
import type { Task } from "./core";
import { isDecision } from "./decisions";
import { BlockedPill, WorkPill } from "./parts";
import { blockedByServer, isBlocked } from "./triage";

/** A task inside a Labs view: a plain button that opens its sheet. It is not a board card, so it is not dragged or stepped through with J and K. */
export function LabCard({ task, columnName, today, finished = false, plain = false, onOpen }: { task: Task; columnName: string; today: string; finished?: boolean;
  /** Say due and blocked in plain ink, without the board's warning colours: for a list that is about a person. */
  plain?: boolean; onOpen: (t: Task) => void }) {
  const due = finished ? null : dueInfo(task.due, today);
  return (
    <button type="button" class="lab-card" data-lab-task={task.id} onClick={() => onOpen(task)}>
      <span class="lab-card-t">{task.title}</span>
      <span class="lab-card-m">
        <span>{columnName}</span>
        {isDecision(task) && <span>Decision</span>}
        {!finished && isBlocked(task) && (plain ? <span>Blocked</span> : blockedByServer(task) ? <BlockedPill task={task} /> : <Pill kind="danger">Blocked</Pill>)}
        {due && <span class={plain ? undefined : `lab-due ${due.tone}`}>{due.label}</span>}
        {task.work && <WorkPill work={task.work} />}
        {task.commentCount > 0 && <span class="lab-cc"><Icon name="chat" size={12} /> {task.commentCount} {task.commentCount === 1 ? "comment" : "comments"}</span>}
      </span>
      {!finished && <HowLine taskId={task.id} />}
    </button>
  );
}
