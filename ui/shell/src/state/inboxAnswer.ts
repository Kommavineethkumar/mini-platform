// Answers given in an inbox row (frame/InboxAnswer.tsx): what was typed, how far it got, and the sending. Kept here and not in the
// row, so a row that moves, or a panel that closes, comes back with the same words. In memory, for as long as the window lives.
//
// Nothing is delivered twice: a message carries one `clientId` for the same words however often it is tried, and a task's comment
// whose answer was lost is looked for on the task before it goes out again.
import { signal } from "@preact/signals";
import { mayWriteIn } from "@mini/briefs/answer";
import { answerAt as heldAt, checkAnswer, forget as dropHeld, setAnswer as hold } from "@mini/briefs/answer-store";
import { askerIn, type HandoverComment } from "@mini/briefs/handover";
import { lookAt, sayLooksGood, sayNotYet, toldWords, type LookPorts, type LookTask } from "@mini/briefs/look-over";
import { parseConversation, parseMessage, type CollabScope, type Message, type OrgNotification } from "@mini/types";
import { HostError, api, explain } from "../api/client";
import { announce } from "./announce";
import { readCoreRoom, writeCoreRoom } from "./coreRooms";
import { inboxItems, markInboxRead } from "./inbox";
import { COMMENT_LIMIT, NOD, READ_ONLY, answerBody, answersFor, arrived, backBody, commentIn, commentTarget, followedTarget, givenTarget, goodBody, handedOver, howBody, haveBody, heldTarget, holderOf, linesOfTalk, linesOfTask, lookTarget, messageTarget, movedOn, personOf, pickable, placeOf, plainWords, taskIn, type Line, type Target, type TaskNow } from "./inboxAnswerLogic";
import { inboxGiven, refreshGiven } from "./inboxGiven";
import { ASK, ASK_LOOK, lookedAt } from "./inboxGivenLogic";
import { bare, type InboxItem } from "./inboxLogic";
import { discussedIn, loadIndex, noteSaid, teamOfRow, withNow } from "./itemDiscussions";
import { LOOKS_GOOD, isLook, parsePickSlot, parseQuestion, pickId, pickValue, resultWords, tallyOf, withoutPeople, type Question } from "./itemQuestionLogic";
import { itemMoment } from "./sharedItems";
import { selfWindowId } from "./runtimeBus";
import { contexts } from "./store";
import { rolesIn } from "./teamWrites";

export interface Answer {
  open: boolean;
  /** The box says what is in the way, and is no plain reply. */
  stuck?: boolean | undefined;
  /** The box says what is missing in finished work the reader asked for. */
  missing?: boolean | undefined;
  /** The box says what should change in what the reader was asked to look at: the answer it picks when it is sent. */
  changes?: number | undefined;
  text: string;
  /** `taking`: "I have this" is on its way. `looking`: "Looks good" is. `telling`: "On track" is. `giving`: the task is going back. `nodding`: a thumbs up is. `picking`: an answer of their question is. */
  phase: "idle" | "sending" | "taking" | "looking" | "telling" | "giving" | "nodding" | "picking" | "done";
  /** Why it did not go, or why it cannot be answered here. */
  notice: string;
  target?: Target | undefined;
  /** What was said around it, read with who can read the answer. */
  lines?: readonly Line[] | undefined;
  /** What a task that was given says beside its title. */
  about?: string | undefined;
  /** Said in the row once it is done. */
  done?: "Replied" | "You have this" | "Said it looks good" | "Said it is on track" | "Said what is in the way" | "Said this is it" | "Said what is missing" | "Said what should change" | "Given back" | "Thanks sent" | "Got it" | "Asked" | `You picked ${string}` | undefined;
  /** The question was closed before the reader picked: what came of it, where its answers were. */
  over?: string | undefined;
  /** Giving the task back was tried, and may have gone through. */
  tried?: boolean | undefined;
  /** The last try, whose end may not be known. */
  sent?: { body: string; clientId: string; known: readonly string[] } | undefined;
}
/** `tried` and `sent` are named, so what was sent before is over: the same words on another day are a new question. */
const NEW: Answer = { open: false, text: "", stuck: undefined, missing: undefined, changes: undefined, phase: "idle", notice: "", tried: undefined, sent: undefined };
/** By the notification's key: an answer belongs to the words it answers, not to the row. */
export const answers = signal<ReadonlyMap<string, Answer>>(new Map());
export const answerAt = (key: string): Answer => answers.value.get(key) ?? NEW;
const now = (key: string): Answer => answers.peek().get(key) ?? NEW;
function set(key: string, change: Partial<Answer>): void { answers.value = new Map(answers.peek()).set(key, { ...now(key), ...change }); }

type Note = OrgNotification;
/** A notification, or something the reader gave a teammate ("Waiting on others"), which is asked about the same way. */
const givenAt = (key: string) => inboxGiven.peek().find((g) => g.item.key === key);
const itemAt = (key: string): (InboxItem & { note: Note }) | undefined => (inboxItems.peek().find((i) => i.key === key) ?? givenAt(key)?.item) as (InboxItem & { note: Note }) | undefined;
/** The reader's id on the account the row came from. */
export const readerOf = (account: string): string | undefined => bare(contexts.value?.accounts.find((a) => a.id === account)?.user.id) || undefined;

const enc = encodeURIComponent;
const newClientId = (): string => `inb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const commentsIn = (r: unknown): HandoverComment[] => (isObj(r) && Array.isArray(r.comments) ? r.comments.map(commentIn).filter((c) => c !== null) : []);

/** Who a hand-over is with, for `movedOn`. */
const personWith = (w: Awaited<ReturnType<typeof withNow>>): { id: string; name: string } | null | undefined => (w ? w.to : w);

const taskPath = (n: Note): string => `tasks/${enc(bare("taskId" in n ? n.taskId : taskIn(n) ?? ""))}`;
const boardPath = (n: Note): string => `${n.projectId ? `projects/${enc(bare(n.projectId))}` : `workspaces/${enc(bare(n.workspaceId))}`}/board`;
const talkPath = (it: InboxItem, id: string): string => `orgs/${enc(it.org)}/conversations/${enc(id)}`;

/** Read what an answer needs: who wrote it, who can read the answer, whether it can still be answered. */
async function look(it: InboxItem & { note: Note }, me: string): Promise<{ target: Target; known: string[]; lines: Line[]; about?: string | undefined }> {
  const n = it.note;
  if (n.kind === "message") {
    const [c, page] = await Promise.all([
      api.portal<{ conversation?: unknown }>(it.account, "GET", talkPath(it, n.conversationId)),
      api.portal<{ messages?: unknown[] }>(it.account, "GET", `${talkPath(it, n.conversationId)}/messages?limit=100`),
    ]);
    const conv = parseConversation(c?.conversation);
    if (!conv) throw new Error("The Portal did not answer properly.");
    const said = (Array.isArray(page?.messages) ? page.messages : []).map(parseMessage).filter((m): m is Message => m !== null);
    if (taskIn(n)) {
      const comments = commentsIn(await api.portal(it.account, "GET", `${taskPath(n)}/comments`, undefined, { cache: "no-store" })), roles = rolesIn(it.account, it.org);
      const target = followedTarget(n, personOf(said.find((m) => m.id === n.messageId)?.from), me);
      return { target: { ...target, closed: roles && !mayWriteIn(roles, conv.scope) ? "You can view this board but not write on its tasks." : undefined }, known: comments.map((c) => c.id), lines: linesOfTask(comments, me) };
    }
    const moved = handedOver(n, me) ? movedOn(personWith(await withNow(it)), me) : undefined;
    const target = messageTarget(n, conv, said, me), roles = rolesIn(it.account, it.org);
    // A viewer of the workspace or project a channel belongs to is in it and only reads.
    if (roles && !mayWriteIn(roles, conv.scope)) target.closed ??= READ_ONLY;
    return { target: { ...target, moved }, known: [], lines: linesOfTalk(n, conv, said, me) };
  }
  if (n.kind === "task") {
    const can = answersFor(n, me), given = can.take || can.how;
    const [r, now, board] = await Promise.all([
      api.portal(it.account, "GET", `${taskPath(n)}/comments`, undefined, { cache: "no-store" }),
      given ? api.portal<Record<string, unknown>>(it.account, "GET", taskPath(n), undefined, { cache: "no-store" }) : undefined,
      // How it goes says where the task is. A board that cannot be read keeps back only that.
      can.how && api.portal(it.account, "GET", boardPath(n)).catch(() => undefined),
    ]);
    const comments = commentsIn(r), task = (isObj(now?.task) ? now.task : now ?? {}) as TaskNow, moved = given ? movedOn(holderOf(task), me) : undefined;
    const target = commentTarget(n, comments, me);
    return { target: { ...target, moved: moved ?? target.moved, place: placeOf(board, task) }, known: comments.map((c) => c.id), lines: linesOfTask(comments, me, n.commentId) };
  }
  const r = await api.portal<Record<string, unknown>>(it.account, "GET", taskPath(n), undefined, { cache: "no-store" });
  const comments = commentsIn(r);
  const task = (isObj(r?.task) ? r.task : r) as TaskNow, held = givenAt(it.key);
  return { target: held?.look ? lookTarget(held.who, lookedAt(comments, held.who.id, n.createdAt)) : held ? heldTarget(held.who, task) : givenTarget(n, task, comments, me), known: comments.map((c) => c.id), lines: linesOfTask(comments, me), about: typeof task.notes === "string" ? plainWords(task.notes, me, undefined, true) : undefined };
}

/** Open the box under a row, for a reply, for what is in the way (`stuck`) for what is missing (`missing`) or for what should change (the place of that answer in the question); one at a time. Who reads the answer is looked up while the person types. */
export function openAnswer(key: string, says?: "stuck" | "missing" | number): void {
  if (now(key).phase === "done") return;
  for (const [other, a] of answers.peek()) if (a.open && other !== key) closeAnswer(other);
  set(key, { open: true, stuck: says === "stuck", missing: says === "missing", changes: typeof says === "number" ? says : undefined, notice: "", ...(givenAt(key) && !now(key).text ? { text: givenAt(key)?.look ? ASK_LOOK : ASK } : {}) });
  void readTarget(key);
}
export async function readTarget(key: string): Promise<void> {
  const it = itemAt(key), me = it && readerOf(it.account);
  if (!it || !me) return;
  try { const { target, lines } = await look(it, me); set(key, { target, lines, notice: "" }); } catch (e) { set(key, { notice: explain(e) }); }
}
/** The same for somebody who only reads (frame/InboxWalk.tsx): one that cannot be read is said when they answer. */
export async function readAround(key: string): Promise<void> {
  const it = itemAt(key), me = it && readerOf(it.account);
  if (!it || !me || now(key).target || !answersFor(it.note, me).reply) return;
  try { const { target, lines, about } = await look(it, me); if (!now(key).target) set(key, { target, lines, about }); } catch { /* the words of the row are there */ }
}
/** The words stay for the next time it is opened. */
export const closeAnswer = (key: string): void => set(key, { open: false, notice: "" });
export const typeAnswer = (key: string, text: string): void => set(key, { text });

/** The Portal may have done it all the same: no answer, a timeout, or a failure on its side. */
const unclear = (e: unknown): boolean => !(e instanceof HostError) || e.status === 0 || e.status === 408 || e.status >= 500;

/** What is said aloud once an answer went, by what the row says. */
const SAID = {
  Replied: "Reply sent.", "You have this": "They know you have this.", "Said it looks good": "They know it looks good to you.",
  "Said it is on track": "They know it is on track.", "Said what is in the way": "They know what is in the way.", "Said what should change": "They know what should change.",
};
/** Send one answer. `body` is made from what was just read, so an answer never goes to somebody the row only remembered. */
async function send(key: string, phase: "sending" | "taking" | "looking" | "telling", done: keyof typeof SAID, bodyOf: (n: Note, t: Target) => string): Promise<boolean> {
  const it = itemAt(key), me = it && readerOf(it.account), before = now(key);
  if (!it || !me || before.phase !== "idle") return false;
  set(key, { phase, notice: "" });
  const stop = (notice: string, change: Partial<Answer> = {}): false => { set(key, { phase: "idle", notice, ...change }); return false; };
  const finish = (): true => {
    const held = givenAt(key);
    set(key, { ...NEW, phase: "done", done: held ? "Asked" : done });
    announce(held ? `${held.who.name} is asked.` : SAID[done]);
    // The row says itself that they were asked once it is read again, and can be asked about another day.
    if (held) { void refreshGiven().then((ok) => { if (ok) set(key, NEW); }); return true; }
    // Something newer about the same work came while this was written: nobody has seen it yet.
    void markInboxRead(key, it.note.createdAt);
    return true;
  };
  try {
    const { target, known } = await look(it, me);
    if (target.closed) return stop(target.closed, { target });
    if (phase !== "sending" && target.taken) return finish();
    if (target.moved && (phase !== "sending" || before.stuck)) return stop(target.moved, { target });
    const body = bodyOf(it.note, target), again = before.sent?.body === body ? before.sent : undefined;
    if (it.note.kind === "message" && !taskIn(it.note)) {
      const clientId = again?.clientId ?? newClientId();
      set(key, { target, sent: { body, clientId, known: [] } });
      const r = await api.portal<{ message?: unknown }>(it.account, "POST", `${talkPath(it, it.note.conversationId)}/messages`, { body, clientId, replyTo: it.note.messageId });
      const m = parseMessage(r?.message);
      if (m) void noteSaid(it, m);
      return finish();
    }
    if (Array.from(body).length > COMMENT_LIMIT) return stop(`Keep it under ${COMMENT_LIMIT.toLocaleString("en")} characters.`, { target });
    if (again) {
      const comments = commentsIn(await api.portal(it.account, "GET", `${taskPath(it.note)}/comments`, undefined, { cache: "no-store" }));
      if (arrived(comments, me, again)) return finish();
    }
    set(key, { target, sent: { body, clientId: "", known: again?.known ?? known } });
    await api.portal(it.account, "POST", `${taskPath(it.note)}/comments`, { body, ...(target.parentId ? { parentId: target.parentId } : {}) });
    return finish();
  } catch (e) {
    return stop(unclear(e) ? `Mini could not confirm that this was sent. ${explain(e)} Sending it again never posts it twice.` : `Not sent. ${explain(e)}`);
  }
}

/** Send what is in the box. True when it went. */
export const sendAnswer = async (key: string): Promise<boolean> => { const { text } = now(key); return now(key).changes !== undefined ? sayChanges(key) : !text.trim() ? false : now(key).missing ? saysFit(key, text) : now(key).stuck ? send(key, "sending", "Said what is in the way", (_, t) => howBody(t, text)) : send(key, "sending", "Replied", (n, t) => answerBody(n, t, text)); };
/** "Needs changes" on what the reader was asked to look at, with why when they wrote it. The pick goes first: words without it would be a plain reply. */
async function sayChanges(key: string): Promise<boolean> {
  const { text, changes, sent } = now(key);
  if (changes === undefined || !(await pickAnswer(key, [changes]))) { if (now(key).over) closeAnswer(key); return false; }
  if (!text.trim()) return true;
  // Picked by now, and the box is still there with the words if they do not go. Picking it once more is the same pick.
  set(key, { open: true, text, changes, sent, phase: "idle", done: undefined });
  return send(key, "sending", "Said what should change", (n, t) => answerBody(n, t, text));
}
/** Send these words, whatever is in the box here: a reply written on the paired phone (state/phoneInbox.ts). */
export const sendWords = (key: string, text: string): Promise<boolean> => (text.trim() ? send(key, "sending", "Replied", (n, t) => answerBody(n, t, text)) : Promise.resolve(false));
/** "I have this": whoever gave it is told. The task or the item is read first, so nobody takes what has moved on. */
export const takeIt = (key: string): Promise<boolean> => send(key, "taking", "You have this", haveBody);

/** "Looks good": whoever asked for a look is told, once. The task stays where it is. */
export const saysGood = (key: string): Promise<boolean> => send(key, "looking", "Said it looks good", (_, t) => goodBody(t));

/** "On track": whoever asked how it goes is told, once, while the reader still has the task. */
export const saysOnTrack = (key: string): Promise<boolean> => send(key, "telling", "Said it is on track", (_, t) => howBody(t));

/** "This is it", or with `missing` "Not quite": the reader asked for this task with a request form. The task is read first, as on its own page (@mini/briefs/look-over): one that moved on is not answered. */
export async function saysFit(key: string, missing?: string): Promise<boolean> {
  const it = itemAt(key), me = it && readerOf(it.account);
  if (!it || !me || !taskIn(it.note) || now(key).phase !== "idle") return false;
  const n = it.note, at = `inbox fit ${key}`, stop = (notice: string): false => { set(key, { phase: "idle", notice }); return false; };
  const finish = (says: string, done: Answer["done"] = missing === undefined ? "Said this is it" : "Said what is missing"): true => {
    dropHeld(at);
    set(key, { ...NEW, phase: "done", done });
    announce(`${says}.`);
    void markInboxRead(key, n.createdAt);
    return true;
  };
  set(key, { phase: missing === undefined ? "looking" : "sending", notice: "" });
  type Read = LookTask & { notes?: unknown; createdBy?: { id: string } | null };
  const ports: LookPorts<Read> = {
    read: async () => {
      const r = await api.portal<Record<string, unknown>>(it.account, "GET", taskPath(n), undefined, { cache: "no-store" });
      return { task: (isObj(r?.task) ? r.task : r) as unknown as Read, comments: commentsIn(r) };
    },
    board: async () => {
      const b = (await api.portal<{ board?: { columns?: { id: string; name: string }[]; doneColumn?: string; reviewWorkflow?: { doneColumn?: string } | null } }>(it.account, "GET", boardPath(n)))?.board;
      const columns = Array.isArray(b?.columns) ? b.columns : [];
      return { columns, doneColumn: b?.reviewWorkflow?.doneColumn ?? columns.at(-1)?.id };
    },
    move: async (task, column) => { const r = await api.portal<Record<string, unknown>>(it.account, "PATCH", taskPath(n), { column, assignee: task.assignee ?? null, base: task }); return (isObj(r?.task) ? r.task : r) as unknown as LookTask; },
    comments: async () => commentsIn(await api.portal(it.account, "GET", `${taskPath(n)}/comments`, undefined, { cache: "no-store" })),
    comment: async (body) => commentIn((await api.portal<{ comment?: unknown }>(it.account, "POST", `${taskPath(n)}/comments`, { body }))?.comment) ?? { id: "", author: { id: me, name: "" }, body, createdAt: Date.now() },
    reason: explain,
  };
  try {
    // A try whose end was not known is looked for before anything goes again.
    if (heldAt(at).phase === "unclear") await checkAnswer(at, ports, me);
    if (heldAt(at).phase !== "done") {
      const [{ task, comments }, board] = await Promise.all([ports.read(), ports.board()]), asked = askerIn(task) ?? bare(task.createdBy?.id);
      if (asked !== me) return stop("This task was not asked for by you. Open it to say something about it.");
      // They did it themselves, or took it on since: there is nobody to answer. Words they wrote stay in the box.
      if (personOf(task.assignee) === me) return missing === undefined ? finish("You have this task yourself, so nothing was sent", "You have this") : stop("You have this task yourself, so there is nobody to tell.");
      const look = lookAt(task, comments, task.column === board.doneColumn, { me, asker: me }), holder = look?.holder ?? { id: personOf(task.assignee) ?? "", name: task.assigneeLabel ?? "" };
      if (missing === undefined && look?.is === "good") return finish("Your answer is on the task already");
      if (missing !== undefined) hold(at, { open: "missing", text: missing });
      await (missing === undefined ? sayLooksGood : sayNotYet)(at, { ports, meId: me, asker: me, seen: { holder, note: look?.note ?? "" } });
      if (heldAt(at).phase === "done") return finish(toldWords(heldAt(at).decided, holder.name, true));
    } else return finish("Your answer is on the task");
    return stop(heldAt(at).notice || "Not sent. Try again.");
  } catch (e) { return stop(`Not sent. ${explain(e)}`); }
}

/** Gives the task to whoever asked for it back. The task is read first, so one that somebody else has by now stays with them. */
export async function giveBack(key: string): Promise<boolean> {
  const it = itemAt(key), me = it && readerOf(it.account), before = now(key);
  if (!it || !me || it.note.kind !== "task" || before.phase !== "idle") return false;
  const n = it.note, stop = (notice: string, tried = before.tried): false => { set(key, { phase: "idle", notice, tried }); return false; };
  set(key, { phase: "giving", notice: "" });
  try {
    const r = await api.portal<Record<string, unknown>>(it.account, "GET", taskPath(n), undefined, { cache: "no-store" });
    const comments = commentsIn(r), task = (isObj(r?.task) ? r.task : r) as TaskNow, { closed, to } = commentTarget(n, comments, me);
    if (closed || !to) return stop(closed ?? "Open the task to give it back.");
    const holder = holderOf(task);
    // It is with them when an earlier try went through after all.
    if (holder?.id !== to.id || !before.tried) {
      const moved = movedOn(holder, me);
      if (moved) return stop(moved);
      set(key, { tried: true });
      // `base`: the Portal refuses when somebody gave the task to another person since it was read.
      await api.portal(it.account, "PATCH", taskPath(n), { assignee: `user:${to.id}`, base: task });
    }
    // Being given the task tells them already; the note says on the task that it came back, so losing it stops nothing.
    if (!comments.some((c) => !c.from && c.author.id === me && c.createdAt > n.createdAt && c.body === backBody(to)))
      await api.portal(it.account, "POST", `${taskPath(n)}/comments`, { body: backBody(to), parentId: n.commentId }).catch(() => undefined);
    set(key, { ...NEW, phase: "done", done: "Given back" });
    announce(`${to.name} has this now.`);
    void markInboxRead(key, n.createdAt);
    return true;
  } catch (e) {
    const maybe = unclear(e);
    return stop(maybe ? `Mini could not confirm that this went back. ${explain(e)} Try again; it is never given twice.` : `Not given back. ${explain(e)}`, maybe && now(key).tried);
  }
}

/** A thumbs up on the comment or the message a row is about: whoever wrote it sees it there, and gets no notification. */
export async function nod(key: string): Promise<boolean> {
  const it = itemAt(key), me = it && readerOf(it.account);
  if (!it || !me || (it.note.kind !== "task" && it.note.kind !== "message") || now(key).phase !== "idle") return false;
  const n = it.note, stop = (notice: string): false => { set(key, { phase: "idle", notice }); return false; };
  const finish = (says: string): true => {
    set(key, { ...NEW, phase: "done", done: answersFor(n, me).nod === "Thanks" ? "Thanks sent" : "Got it" });
    announce(says);
    void markInboxRead(key, n.createdAt);
    return true;
  };
  set(key, { phase: "nodding", notice: "" });
  try {
    if (n.kind === "message") {
      // "On" said twice is still on, so a try whose answer was lost can go again.
      await api.portal(it.account, "POST", `${talkPath(it, n.conversationId)}/messages/${enc(n.messageId)}/reactions`, { emoji: NOD, on: true });
      return finish("Your thumbs up is on the message.");
    }
    const r = await api.portal<{ comments?: unknown[] }>(it.account, "GET", `${taskPath(n)}/comments`, undefined, { cache: "no-store" });
    const raw = (Array.isArray(r?.comments) ? r.comments : []).filter(isObj).find((c) => c.id === n.commentId), { closed, to } = commentTarget(n, commentsIn(r), me);
    if (closed) return stop(closed);
    // The Portal takes a second one as taking it off, so one that is there already is left alone.
    const there = isObj(raw?.thread) && Array.isArray(raw.thread.reactions) ? raw.thread.reactions : [];
    if (!there.some((x) => isObj(x) && x.emoji === NOD && x.userId === me)) await api.portal(it.account, "POST", `${taskPath(n)}/comments/${enc(n.commentId)}/reactions`, { emoji: NOD });
    return finish(to ? `${to.name} sees your thumbs up on the task.` : "Your thumbs up is on the task.");
  } catch (e) {
    // An older Portal keeps none on a message.
    if (n.kind === "message" && e instanceof HostError && e.status === 404) return stop("A thumbs up can't be left on this message. Reply instead.");
    return stop(unclear(e) ? `Mini could not confirm that this went. ${explain(e)}` : `Not sent. ${explain(e)}`);
  }
}

/** The answers a row offers to pick, and the team that sees who picked. Null for any other row, and for whoever may only read there. */
export function picksIn(it: InboxItem): { q: Question; scope: CollabScope } | null {
  const q = "title" in it.note && it.note.kind === "message" ? pickable(it.note) : null, scope = q && teamOfRow(it);
  return q && scope?.self && scope.capabilities.canWrite ? { q, scope } : null;
}
/** What a question asks, without its answers: those are the row's buttons. */
export const askedIn = (it: InboxItem): string | undefined => { const p = picksIn(it); return p ? plainWords(withoutPeople(p.q.text), p.scope.self?.id).replace(/^@you\b[,:]?\s*/, "") : undefined; };
/** The team that sees who picked what. */
export const teamOf = (label: { project?: string | null | undefined; workspace: string }): string => label.project ?? label.workspace;
const list = new Intl.ListFormat("en");
/** Picks answers of the question a row is about, as a press in its discussion does. The question is read first: one that is closed, or says something else by now, is not answered. */
export async function pickAnswer(key: string, picked: readonly number[]): Promise<boolean> {
  const it = itemAt(key), at = it && picksIn(it), me = at?.scope.self?.id;
  if (!it || !at || !me || it.note.kind !== "message" || !picked.length || now(key).phase !== "idle") return false;
  const n = it.note, { scope } = at, stop = (notice: string): false => { set(key, { phase: "idle", notice }); return false; };
  set(key, { phase: "picking", notice: "" });
  try {
    const slots = ((await readCoreRoom(scope, "picks"))?.entries ?? []).map(parsePickSlot);
    // Whoever asked says where it is, however much was said since.
    const place = slots.flatMap((s) => (s.kind === "ask" && s.message === n.messageId ? [s.place] : []))[0];
    const page = await api.portal<{ messages?: unknown[] }>(it.account, "GET", `${talkPath(it, n.conversationId)}/messages?${place ? `since=${place - 1}&limit=1` : "limit=100"}`);
    const m = (Array.isArray(page?.messages) ? page.messages : []).map(parseMessage).find((x) => x?.id === n.messageId), q = m && parseQuestion(m);
    if (!m || !q || m.body !== n.body) return stop("Open the item to answer this. The question is not what it was.");
    const tally = tallyOf(m, q, slots, Date.now());
    if (!tally.open) {
      const over = resultWords(q, tally);
      set(key, { phase: "idle", over });
      announce(over);
      return false;
    }
    const r = await writeCoreRoom(scope, "picks", `inbox-${selfWindowId()}`.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 100), [{ op: "set", id: pickId(m.id, me), value: pickValue(m, picked) }]);
    if (!r?.applied.length) return stop("Not picked. Try again.");
    const words = list.format(picked.map((i) => q.answers[i]));
    set(key, { ...NEW, phase: "done", done: `You picked ${words}` });
    announce(`You picked ${words}.`);
    void markInboxRead(key, n.createdAt);
    if (isLook(m, q)) void lookSaid(it, scope, q.answers[picked[0] ?? 0] === LOOKS_GOOD);
    return true;
  } catch (e) {
    // Pressed twice it is still one pick, so a try whose answer was lost can go again.
    return stop(unclear(e) ? `Mini could not confirm that this went. ${explain(e)}` : `Not picked. ${explain(e)}`);
  }
}

/** What was said of a look is what a team's rules may start with, from the inbox as from the discussion. */
async function lookSaid(it: InboxItem, scope: CollabScope, good: boolean): Promise<void> {
  if (!discussedIn(it)) await loadIndex(scope).catch(() => {});
  const at = discussedIn(it);
  if (at) itemMoment({ scope, appId: at.entry.app, key: at.entry.key, title: at.entry.title }, { m: good ? "good" : "changes" });
}

/** For tests. */
export function resetAnswersForTests(): void { answers.value = new Map(); }
