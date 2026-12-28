import { Button, Pill } from "@mini/kit";
import type { NeedDue, NeedItem, UnreadMessages } from "../whatNeedsMe";
import { talkWords } from "../unreadTalk";
import { fmtTime, plural } from "../util";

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

/** Unread direct messages from one person, with the newest line. */
export function TalkLine({ item, onOpen }: { item: Extract<NeedItem, { type: "talk" }>; onOpen: () => void }) {
  const t = item.talk;
  return (
    <li class="portal-row pt-need" data-need="talk">
      <Pill kind="neutral">Message</Pill>
      <div class="pt-need-body">
        <b>{talkWords(t)}</b>
        {t.line && <p>{t.line}</p>}
      </div>
      <Button size="sm" onClick={onOpen} label={`Open messages from ${t.name}`}>Open</Button>
      <span role="img" aria-label="Unread" class="pt-need-dot" />
    </li>
  );
}

/** An agent run a teammate offers, or the answer to one this person offered. Both open at that offer in Requests. */
export function OfferRow({ item, place, onOpen, onSeen }: { item: Extract<NeedItem, { type: "offer" }>; place?: string | undefined; onOpen: () => void; onSeen: () => void }) {
  const o = item.offer, who = (item.answered ? o.to : o.from).name ?? "A teammate";
  if (item.answered) return (
    <li class="portal-row pt-need" data-need="offer-answer">
      <Pill kind={o.status === "accepted" ? "ok" : "neutral"}>Agent run</Pill>
      <div class="pt-need-body">
        <b>{who}</b> {o.status} your run <b>{o.task}</b>
        {o.choice && <p>“{o.choice}”</p>}
      </div>
      <Button size="sm" onClick={onSeen} label={`Mark as read: ${who} ${o.status} your run ${o.task}`}>Mark as read</Button>
      <Button size="sm" kind="ghost" onClick={onOpen} label={`Open the offer: ${o.task}`}>Open</Button>
    </li>
  );
  return (
    <li class="portal-row pt-need" data-need="offer">
      <Pill kind="progress">Agent run</Pill>
      <div class="pt-need-body">
        <b>{who}</b> offers you a run: <b>{o.task}</b>
        <span class="pt-need-due">{[place, `Answer by ${fmtTime(o.expiresAt)}`].filter(Boolean).join(" · ")}</span>
      </div>
      <Button size="sm" onClick={onOpen} label={`Review the run ${who} offers: ${o.task}`}>Review</Button>
    </li>
  );
}

/** A shared document to review, one that is ready for another look, or one of this person's that needs changes, is agreed on or waits for somebody who has not looked. */
export function DocRow({ item, place, onOpen }: { item: Extract<NeedItem, { type: "doc" }>; place?: string | undefined; onOpen: () => void }) {
  const d = item.doc;
  return (
    <li class="portal-row pt-need" data-need="doc">
      <Pill kind={d.why === "changes" ? "warn" : d.why === "done" ? "ok" : "progress"}>Review</Pill>
      <div class="pt-need-body">
        {d.why === "done" ? <><b>{d.who}</b> {d.many ? "all say" : "says"} <b>{d.title}</b> looks good. You can finish the review</>
          : d.why === "late" ? <><b>{d.who}</b> {d.many ? "have" : "has"} not looked at <b>{d.title}</b> yet</>
          : d.reminded ? <><b>{d.who}</b> reminds you to review <b>{d.title}</b></>
          : d.why === "asked" ? <><b>{d.who}</b> asked you to review <b>{d.title}</b></>
          : d.why === "again" ? <><b>{d.who}</b> says <b>{d.title}</b> is ready for another look</>
          : <><b>{d.who}</b> asked for changes in <b>{d.title}</b></>}
        {d.line && <p>{d.why === "late" ? d.line : `“${d.line}”`}</p>}
        {place && <span class="pt-need-due">{place}</span>}
        {item.due && <DueLine due={item.due} />}
      </div>
      <Button size="sm" onClick={onOpen} label={`Open the review: ${d.title}`}>Open review</Button>
    </li>
  );
}

/** The one calm empty state: nothing waits. */
export function NeedsEmpty() {
  return <p class="muted pt-need-empty pt-need-clear">You are all caught up.</p>;
}
