// Answers in the rows of Home's "Needs you", so a person answers where they see it: reply to a mention, say "I have this" to
// whoever handed them a task or ask them something, and approve a task or send it back (TaskApproval.tsx). Each row draws at most
// one main and one quiet button beside its own Open, and only for somebody who may write or decide there.
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { Button } from "@mini/kit";
import { canWrite, outsideHosts } from "@mini/sdk/conversations";
import { addressParts, userAddress, type Conversation, type OrgNotification } from "@mini/types";
import { takeBody } from "@mini/briefs/handover";
import * as api from "../portal";
import { mini, toPortalError } from "../host";
import { useResource } from "../kitx";
import { useSession, type Session } from "../session";
import { bare } from "../util";
import { isWaiting, type NeedItem } from "../whatNeedsMe";
import { handed, mayDecideTask, mayWriteMessages, mayWriteTasks, mentioned, readable, replyBody, replyProblem } from "../answerHere";
import { answerAt, begin, checkAnswer, finish, sendAnswer, setAnswer, useAnswer, type Answer } from "../answerStore";
import { Actions, Done, SayBox, answerKey, busy, holds, meOf, useFollow, useKeep, type Draw } from "./answerParts";
import { commentPorts, namesOf } from "./answerPorts";
import { TaskApproval } from "./TaskApproval";

type Notice = Extract<NeedItem, { type: "notice" }>;
interface RowProps {
  it: Notice;
  /** The list's own way to mark the row read, with the words for when that fails. */
  mark: (id: string, failure: string, also?: readonly string[]) => boolean;
  reading: boolean;
  /** Keeps the row where it is while it is answered. */
  keep: (on: boolean) => void;
  /** Reads the inbox again: a decided request leaves it. */
  refresh: () => void;
  /** The task is finished: the page's own list of tasks says so, one task read alone does not. */
  done?: boolean;
  children: Draw;
}

/** The row's answers, by what the row is. A row without one draws exactly as before. */
export function AnswerHere(p: RowProps): ComponentChildren {
  const s = useSession(), n = p.it.notice, me = meOf(s);
  const mine = n.kind === "task_assigned" && addressParts(n.assignee)?.kind === "user";
  if (n.kind === "task" && mayWriteTasks(me, n.workspaceId, n.projectId)) return <CommentReply {...p} n={n} s={s} />;
  if (n.kind === "message" && mayWriteMessages(me, n.workspaceId, n.projectId)) return <MessageReply {...p} n={n} s={s} />;
  if (n.kind === "task_assigned" && mine && mayWriteTasks(me, n.workspaceId, n.projectId)) return <HandedToMe {...p} n={n} s={s} />;
  // The inbox lists a review only while it waits and this person may decide it; the same rule is checked here for a role that just changed.
  if (n.kind === "review_requested" && mayDecideTask(me, n.workspaceId, n.projectId))
    return <TaskApproval taskId={n.taskId} asked={n.sender} since={n.createdAt} canTell={mayWriteTasks(me, n.workspaceId, n.projectId)} keep={p.keep} onDecided={p.refresh}>{p.children}</TaskApproval>;
  return <>{p.children({})}</>;
}

/** An answered row is read: once, also when the answer came through while the row was not on screen. */
function useMarkRead({ it, mark }: Pick<RowProps, "it" | "mark">, a: Answer, failure: string) {
  const marked = useRef("");
  const { id, readAt } = it.notice;
  useEffect(() => {
    if (a.phase === "done" && !readAt && marked.current !== id && mark(id, failure, it.also)) marked.current = id;
  }, [a.phase, id, readAt]);
}

const clip = (text: string) => { const c = Array.from(text.replace(/\s+/g, " ").trim()); return c.length > 140 ? `${c.slice(0, 140).join("")}…` : c.join(""); };
const replyLabel = (n: OrgNotification) => `Reply to ${n.sender}${n.title ? ` in ${n.title}` : ""}`;
const REPLIED = "Your reply was sent, but Mini could not mark this item as read.";

// ---------------------------------------------------------------- a mention in a task comment

function CommentReply({ it, n, s, mark, keep, children }: RowProps & { n: Extract<OrgNotification, { kind: "task" }>; s: Session }) {
  const id = answerKey(s, `reply:${n.taskId}:${n.commentId}`), me = s.me.user.id;
  const a = useAnswer(id, n.createdAt), { at, pressed } = useFollow(a);
  const ports = commentPorts(s.account, n.taskId);
  const read = useResource(async () => mentioned(await ports.comments(), n.commentId, me), [id], a.open !== "reply", ["tasks"]);
  useKeep(keep, holds(a));
  useMarkRead({ it, mark }, a, REPLIED);
  const open = () => { pressed(); setAnswer(id, { open: "reply" }); };
  const close = () => { pressed(); setAnswer(id, { open: "" }); };
  if (a.phase === "done") return <>{children({ actions: a.fresh || !n.readAt ? <Actions at={at}><Done>Replied</Done></Actions> : undefined })}</>;
  const found = read.data, here = found?.kind === "here" ? found : undefined, to = here?.to;
  const body = replyBody(to?.id, a.text), names = namesOf(s, to ? [to] : []);
  const send = () => {
    if (!here) return;
    pressed();
    void sendAnswer(id, ports, me, { body, parentId: n.commentId, known: here.known });
  };
  return <>{children({
    actions: isWaiting(it) || holds(a) ? <Actions at={at}>{!a.open && <Button size="sm" label={replyLabel(n)} onClick={open}>Reply</Button>}</Actions> : undefined,
    panel: a.open === "reply" && <SayBox id={id} a={a} title={`Reply to ${n.sender}`} label={`Reply to ${to?.name ?? n.sender}`} send="Send reply"
      wait={!here} problem={replyProblem(body)} onSend={send} onCheck={() => { pressed(); void checkAnswer(id, ports, me); }} onClose={close}
      tells={here ? `${to ? `${to.name} is told.` : "Nobody is told: Mini cannot tell who wrote this."} Everyone on the board can read it.`
        : found ? "This comment is no longer on the task, so it cannot be answered here. Open it on the board."
          : read.error ? <>Could not read the comment. <Button size="sm" onClick={() => void read.reload()}>Try again</Button></> : <span role="status">Reading the comment…</span>}
      above={here && <>
        {here.comment.body !== n.body && <p class="pt-answer-quote">{readable(here.comment.body, names)}</p>}
        {here.mine && <p class="pt-answer-quote">You already replied: “{clip(readable(here.mine, names))}”</p>}
      </>} />,
  })}</>;
}

// ---------------------------------------------------------------- a mention in a message

const messages = (s: Session) => mini.messages.at({ account: s.account, org: bare(s.org.id) });
type Where = { may: boolean; reads: string; quote?: string | undefined; mine?: string | undefined };

async function readMessage(s: Session, n: Extract<OrgNotification, { kind: "message" }>): Promise<Where> {
  const client = messages(s), me = userAddress(bare(s.me.user.id)), handle = client.open(n.conversationId);
  try {
    const [conv, rows] = await Promise.all([client.get(n.conversationId), handle.history()]);
    const said = rows.find(m => !m.pending && m.id === n.messageId);
    // Also one that still waits for the connection, or was sent from another screen.
    const mine = rows.filter(m => m.replyTo === n.messageId && (m.pending || m.from === me)).at(-1);
    return { may: !!me && canWrite(conv, me), reads: readersOf(conv, n), quote: said && said.body !== n.body ? said.body : undefined, mine: mine?.body };
  } finally { handle.close(); }
}
function readersOf(conv: Conversation, n: OrgNotification): string {
  const hosts = outsideHosts(conv.members);
  const who = conv.kind === "dm" ? `${n.sender} reads it in your direct messages.`
    : `Everyone in ${conv.kind === "mail" ? "this mail" : conv.title?.trim() || "this channel"} can read it.`;
  return hosts.length ? `${who} It also goes to ${hosts.join(", ")}.` : who;
}

/** One message with an id of its own, so the queue that carries it over a lost connection can never deliver it twice. */
async function sendMessage(id: string, s: Session, n: Extract<OrgNotification, { kind: "message" }>, body: string): Promise<void> {
  if (!begin(id)) return;
  const attemptId = crypto.randomUUID(), from = userAddress(bare(s.me.user.id));
  const notSent = (e: unknown) => setAnswer(id, { phase: "idle", notice: `Not sent. ${toPortalError(e).message}` });
  let handle: ReturnType<ReturnType<typeof messages>["open"]>;
  try { handle = messages(s).open(n.conversationId); } catch (e) { notSent(e); return; }
  let over = false;
  const end = (then: () => void) => { if (over) return; over = true; handle.close(); then(); };
  handle.subscribe("message", m => { if (!m.pending && m.clientId === attemptId) end(() => finish(id, m.at)); });
  handle.subscribe("error", f => { if (f.clientId === attemptId) end(() => notSent(f.error)); });
  try {
    const m = await handle.send({ body, replyTo: n.messageId, attemptId, ...(from ? { from } : {}) });
    if (!m.pending) end(() => finish(id, m.at));
    else if (!over) setAnswer(id, { phase: "queued" });
  } catch (e) { end(() => notSent(e)); }
}

function MessageReply({ it, n, s, mark, keep, children }: RowProps & { n: Extract<OrgNotification, { kind: "message" }>; s: Session }) {
  const id = answerKey(s, `message:${n.conversationId}:${n.messageId}`);
  const a = useAnswer(id, n.createdAt), { at, pressed } = useFollow(a);
  const read = useResource(() => readMessage(s, n), [id], a.open !== "reply", []);
  useKeep(keep, holds(a));
  useMarkRead({ it, mark }, a, REPLIED);
  const open = () => { pressed(); setAnswer(id, { open: "reply" }); };
  const close = () => { pressed(); setAnswer(id, { open: "" }); };
  if (a.phase === "done") return <>{children({ actions: a.fresh || !n.readAt ? <Actions at={at}><Done>Replied</Done></Actions> : undefined })}</>;
  const where = read.data, names = namesOf(s);
  return <>{children({
    actions: isWaiting(it) || holds(a) ? <Actions at={at}>{!a.open && <Button size="sm" label={replyLabel(n)} onClick={open}>Reply</Button>}</Actions> : undefined,
    panel: a.open === "reply" && <SayBox id={id} a={a} title={`Reply to ${n.sender}`} label={`Reply to ${n.sender}`} send="Send reply" wait={!where?.may}
      onSend={() => { pressed(); void sendMessage(id, s, n, a.text.trim()); }} onCheck={() => {}} onClose={close}
      tells={where ? (where.may ? where.reads : "You can read this conversation but not write in it.")
        : read.error ? <>Could not open this conversation. <Button size="sm" onClick={() => void read.reload()}>Try again</Button></> : <span role="status">Opening the conversation…</span>}
      above={where && <>
        {where.quote && <p class="pt-answer-quote">{readable(where.quote, names)}</p>}
        {where.mine && a.phase !== "queued" && <p class="pt-answer-quote">You already replied: “{clip(readable(where.mine, names))}”</p>}
      </>} />,
  })}</>;
}

// ---------------------------------------------------------------- a task handed to me

function HandedToMe({ it, n, s, mark, reading, keep, done, children }: RowProps & { n: Extract<OrgNotification, { kind: "task_assigned" }>; s: Session }) {
  const me = s.me.user.id, take = answerKey(s, `take:${n.taskId}`), ask = answerKey(s, `ask:${n.taskId}`);
  const a = useAnswer(take, n.createdAt), q = useAnswer(ask, n.createdAt), { at, pressed } = useFollow(q, a);
  const waiting = isWaiting(it), t = api.answersFor(s.account), ports = commentPorts(s.account, n.taskId);
  const look = (r: Awaited<ReturnType<typeof t.read>>) => handed(r, { meId: me, sender: n.sender, givenAt: n.createdAt, done: !!done });
  const read = useResource(() => api.withFreshPortalReads(() => t.read(n.taskId)), [take, n.createdAt], !waiting, ["tasks"]);
  useKeep(keep, holds(a) || holds(q));
  useMarkRead({ it, mark }, a, "This was sent, but Mini could not mark this item as read.");
  const now = read.data && look(read.data), yours = now?.kind === "yours" ? now : undefined, giver = yours?.giver;
  // An open question goes to whoever gave the task when it was opened, also once the task has moved on.
  const asking = useRef<{ giver: { id: string; name: string }; note?: string | undefined; known: string[] }>();
  if (yours?.giver) asking.current = { giver: yours.giver, note: yours.note, known: yours.known };
  const whom = asking.current;
  const markRead = <Button size="sm" disabled={reading} onClick={() => { mark(n.id, "Could not mark this item as read. Try again.", it.also); }}>Mark as read</Button>;

  const have = async () => {
    if (!giver) return;
    pressed();
    if (!begin(take)) return;
    // The task may have moved on since it was drawn: read it again before telling anybody.
    let fresh: Awaited<ReturnType<typeof t.read>>;
    try { fresh = await api.withFreshPortalReads(() => t.read(n.taskId)); } catch (e) {
      setAnswer(take, { phase: "idle", notice: `Nothing was sent. ${toPortalError(e).message}` });
      return;
    }
    read.set(fresh);
    const state = look(fresh);
    // A try whose answer was lost earlier is there after all.
    if (state.kind === "yours" && state.taken && answerAt(take).attempt) { finish(take, n.createdAt); return; }
    setAnswer(take, { phase: "idle" });
    if (state.kind !== "yours" || state.taken || !state.giver) return;
    await sendAnswer(take, ports, me, { body: takeBody(state.giver.id), parentId: state.note, known: state.known });
  };
  if (a.phase === "done" && !q.open && !busy(q)) {
    const word = q.phase === "done" && q.fresh && whom ? `Asked ${whom.giver.name}` : a.fresh || !n.readAt ? "You have this" : "";
    return <>{children({ actions: word ? <Actions at={at}><Done>{word}</Done></Actions> : undefined })}</>;
  }
  // Nothing to add once it was read and answered, while the task cannot be read, or for a task that is simply due.
  if (!now || (!waiting && !holds(q))) return <>{children({})}</>;
  const said = now.kind === "finished" ? "You finished this task."
    : now.kind === "moved" ? (now.holder ? `${now.holder} has this task now.` : "Nobody has this task now.")
      : now.taken ? "You already said that you have this."
        : giver ? `“I have this” tells ${giver.name}.` : "";
  const answerable = !!giver && !yours?.taken;
  return <>{children({
    lines: <>
      {yours && (yours.stands || yours.next || yours.know) && <dl class="pt-answer-lines">
        {yours.stands && <div><dt>Where it stands</dt><dd>{yours.stands}</dd></div>}
        {yours.next && <div><dt>What is next</dt><dd>{yours.next}</dd></div>}
        {yours.know && <div><dt>Good to know</dt><dd>{yours.know}</dd></div>}
      </dl>}
      {said && (!n.readAt || answerable) && <span class="pt-need-due">{said}</span>}
      {a.notice && <span class="pt-answer-notice" role="alert">{a.notice}</span>}
    </>,
    actions: <Actions at={at}>
      {answerable ? (a.phase === "unclear" ? <Button size="sm" onClick={() => void checkAnswer(take, ports, me)}>Check again</Button>
        : <Button size="sm" disabled={a.phase !== "idle"} busy={a.phase === "sending"} onClick={() => void have()}>I have this</Button>) : !n.readAt && markRead}
      {answerable && q.phase === "done" && q.fresh ? <Done>Asked {giver.name}</Done>
        : answerable && !q.open && <Button size="sm" kind="ghost" label={`Ask ${giver.name}`} onClick={() => { pressed(); setAnswer(ask, q.phase === "done" ? { ...q, phase: "idle", open: "ask" } : { open: "ask" }); }}>Ask</Button>}
    </Actions>,
    panel: whom && q.open === "ask" && <SayBox id={ask} a={q} title={`Ask ${whom.giver.name}`} label={`Ask ${whom.giver.name}`} send="Send question"
      problem={replyProblem(replyBody(whom.giver.id, q.text))} tells={`${whom.giver.name} is told. Everyone on the board can read it.`}
      onSend={() => { pressed(); void sendAnswer(ask, ports, me, { body: replyBody(whom.giver.id, q.text), parentId: whom.note, known: whom.known }); }}
      onCheck={() => { pressed(); void checkAnswer(ask, ports, me); }} onClose={() => { pressed(); setAnswer(ask, { open: "" }); }} />,
  })}</>;
}
