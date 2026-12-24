import { Button, Pill } from "@mini/kit";
import { plural } from "../util";
import type { NeedDue, NeedItem, UnreadMessages } from "../whatNeedsMe";

// The rows of Home's "Needs you" list that are not inbox notices (those are drawn by CollaborationInbox, which owns
// their read state): the approvals line, a task that is due, the due date on any row, and the one empty state.

export const NEEDS_TITLE = "Needs you";

/** "2 days overdue" / "Due tomorrow" under a row; overdue is said in the danger ink, never by colour alone. */
export function DueLine({ due }: { due: NeedDue }) {
  return <span class="pt-need-due" data-overdue={due.overdue ? "" : undefined}>{due.text}</span>;
}

const LINES = 2;

/** Approvals waiting, for someone who may decide them: a row in the list that says who and what for the first two. */
export function ApprovalsRow({ count, lines = [], onOpen }: { count: number; lines?: readonly string[] | undefined; onOpen?: (() => void) | undefined }) {
  return (
    <li class="portal-row pt-need" data-need="approvals">
      <Pill kind="warn">Approvals</Pill>
      <div class="pt-need-body">
        <b><span class="num">{count}</span> {count === 1 ? "approval is" : "approvals are"} waiting</b>
        {lines.slice(0, LINES).map((line, i) => <span key={i} class="pt-need-due">{line}</span>)}
        {lines.length > 0 && count > LINES && <span class="pt-need-due">and {count - LINES} more</span>}
      </div>
      {onOpen && <Button size="sm" onClick={onOpen}>Open approvals</Button>}
    </li>
  );
}

/** Messages nobody has read yet, as one line: which ones is what Messages is for. */
export function UnreadRow({ unread, onOpen }: { unread: UnreadMessages; onOpen: () => void }) {
  return (
    <li class="portal-row pt-need" data-need="unread">
      <Pill kind="neutral">Messages</Pill>
      <div class="pt-need-body">
        <b>{plural(unread.count, "unread message")}</b>
        <span class="pt-need-due">In {plural(unread.conversations, "conversation")}.</span>
      </div>
      <Button size="sm" onClick={onOpen}>Open messages</Button>
    </li>
  );
}

/** A task of this person that is overdue or due this week, with no inbox notice about it. */
export function TaskRow({ item, onOpen }: { item: Extract<NeedItem, { type: "task" }>; onOpen: () => void }) {
  const t = item.task;
  const where = t.scope ? `${t.scope.workspace.name}${t.scope.project ? ` › ${t.scope.project.name}` : ""}` : "";
  return (
    <li class="portal-row pt-need" data-need="task">
      <Pill kind={item.due.overdue ? "warn" : "neutral"}>Task</Pill>
      <div class="pt-need-body">
        <b>{t.title}</b>
        {where && <span class="pt-need-due">{where}</span>}
        <DueLine due={item.due} />
      </div>
      <Button size="sm" onClick={onOpen} label={`Open task: ${t.title}`}>Open task</Button>
    </li>
  );
}

/** The one calm empty state: nothing waits. */
export function NeedsEmpty() {
  return <p class="muted pt-need-empty">You are all caught up.</p>;
}
