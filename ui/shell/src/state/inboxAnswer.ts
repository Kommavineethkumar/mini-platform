// Answering in the bell: reply to a mention in a task comment or a message, and say "I have this" to whoever gave you a task, from
// any app. The rules are Portal's own (@mini/briefs/answer): who may write, who is told, one comment sent once. Here is only
// what the shell adds: its requests, which row is open, and what a row says once it is answered.
import { signal } from "@preact/signals";
import {
  bareId, clip, handed, handedWords, mayWriteMessages, mayWriteTasks, mentioned, readable, readersOf, replyBody, replyProblem, taskAnswers,
  type CommentPorts, type Handed, type HandedTask, type Me, type TaskComment, type TaskRead,
} from "@mini/briefs/answer";
import { answerAt, checkAnswer, forget, MOMENT_MS, sendAnswer, takeTask } from "@mini/briefs/answer-store";
import { canWrite } from "@mini/sdk/conversations";
import { addressParts, MESSAGE_LIMITS, parseConversation, parseMessage, userAddress, type ContextsTree, type OrgNotification } from "@mini/types";
import { api, explain, HostError } from "../api/client";
import { announce } from "./announce";
import { inboxItems, inboxOpen, inboxTeam, markInboxRead, openInbox } from "./inbox";
import { sameWork, workKey, type InboxItem } from "./inboxLogic";
import { contexts, toast } from "./store";

type Note<K extends OrgNotification["kind"]> = Extract<OrgNotification, { kind: K }>;
export type AnswerKind = "comment" | "message" | "task";

// ---------------------------------------------------------------- which rows can be answered

/** The reader and their roles where the row came from, from the connected tree. */
function readerOf(tree: ContextsTree | null, item: Pick<InboxItem, "account" | "org">): { id: string; name: string; me: Me } | null {
  const account = tree?.accounts.find((a) => a.id === item.account);
  const org = account?.orgs.find((o) => bareId(o.id) === bareId(item.org));
  return account && org ? { id: bareId(account.user.id), name: account.user.name, me: { role: org.role, workspaces: org.workspaces } } : null;
}

/** What answering this row means, and whether this person may. `null`: the row only opens (reviews, apps, a bot's work). */
export function answerFor(tree: ContextsTree | null, item: InboxItem): { kind: AnswerKind; may: boolean } | null {
  const reader = readerOf(tree, item), n = item.note;
  if (!reader) return null;
  if (n.kind === "message") return { kind: "message", may: mayWriteMessages(reader.me, n.workspaceId, n.projectId) };
  if (n.kind === "task") return { kind: "comment", may: mayWriteTasks(reader.me, n.workspaceId, n.projectId) };
  if (n.kind === "task_assigned" && addressParts(n.assignee)?.kind === "user") return { kind: "task", may: mayWriteTasks(reader.me, n.workspaceId, n.projectId) };
  return null;
}
/** The word on the row's button. Somebody who only reads there can still read what was said. */
export const answerWord = (a: { kind: AnswerKind; may: boolean }): string => (!a.may ? "Read" : a.kind === "task" ? "Answer" : "Reply");

/** One answer of this person: what they typed, and how far it got, is kept under it. */
export function answerKeyOf(item: InboxItem): string {
  const n = item.note, about = n.kind === "message" ? [n.conversationId, n.messageId] : n.kind === "task" ? [n.taskId, n.commentId] : n.kind === "task_assigned" ? [n.taskId] : [n.id];
  return JSON.stringify([item.account, bareId(item.org), readerOf(contexts.peek(), item)?.id ?? "", n.kind, ...about]);
}

// ---------------------------------------------------------------- the open row, and rows just answered

/** A row held as it was when it was opened, so that nothing that arrives meanwhile moves it or changes what is answered. */
export interface Held { work: string; item: InboxItem; all: readonly InboxItem[] }
export const answering = signal<Held | null>(null);
/** Rows answered a moment ago, with what they say in the place of their buttons. */
export const saidRows = signal<readonly (Held & { words: string })[]>([]);

/** The list with the open and the just answered rows where they were. Rows of another team stay out of it. */
export function withHeld(items: readonly InboxItem[], held: readonly Held[], team: { account: string; org: string } | null): readonly InboxItem[] {
  const here = held.filter((h, i) => h.item.account === team?.account && h.item.org === team.org && held.findIndex((x) => x.work === h.work) === i);
  if (!here.length) return items;
  const works = new Set(here.map((h) => h.work));
  return [...items.filter((i) => !works.has(workKey(i))), ...here.flatMap((h) => h.all)];
}
/** The held rows for `withHeld`; reading it follows both signals. */
export const heldRows = (): readonly Held[] => [...saidRows.value, ...(answering.value ? [answering.value] : [])];

const isBusy = (key: string) => ["sending", "unclear"].includes(answerAt(key).phase);

/** Opens a row to answer it, and closes the one that was open. What was typed there stays for when it opens again. */
export function openAnswer(item: InboxItem): void {
  const key = answerKeyOf(item);
  // Answered before: this is another answer.
  if (answerAt(key).phase === "done") forget(key);
  saidRows.value = saidRows.peek().filter((h) => h.work !== workKey(item));
  answering.value = { work: workKey(item), item, all: sameWork(inboxItems.peek(), item.key) };
}
export function closeAnswer(): void { answering.value = null; }

/** The panel opened again, or closed: a row somebody was writing in stays open, with its newest read marks; any other, and one of another team, closes. */
export function keepOpenRow(): void {
  const h = answering.peek();
  if (!h) return;
  const key = answerKeyOf(h.item), team = inboxTeam.peek();
  if (h.item.account !== team?.account || h.item.org !== team.org) { answering.value = null; return; }
  if (!answerAt(key).text && !isBusy(key) && !answerAt(key).notice) { answering.value = null; return; }
  const now = new Map(inboxItems.peek().map((i) => [i.key, i]));
  answering.value = { ...h, all: h.all.map((i) => now.get(i.key) ?? i) };
}

// ---------------------------------------------------------------- reading what is answered

/** What an open row shows, read from the Portal when it opens. */
export interface Look {
  /** What was said, in people's names. */
  quote?: string | undefined;
  /** Where a task handed over stands, and what is next, in the giver's words. */
  stands?: string; next?: string; know?: string | undefined;
  /** The reader's own earlier answer. */
  mine?: string | undefined;
  /** Who is told and who can read it, or why there is nothing to answer. */
  says: string;
  /** How an answer goes out. Missing when there is none to give. */
  send?: { body(text: string): string; parentId?: string | undefined; known: string[]; problem?(text: string): string | undefined };
  /** Who gave the task, when saying "I have this" tells somebody. */
  giver?: string | undefined;
}
const READ_ONLY = "You can only read here, so you cannot answer.";

const request = (account: string) => (method: string, path: string, body?: unknown) => api.portal<unknown>(account, method, path, body, method === "GET" ? { cache: "no-store" } : undefined);
const str = (v: unknown) => (typeof v === "string" && v ? v : null);
const taskOf = (r: unknown): HandedTask => {
  const t = (r ?? {}) as Record<string, unknown>;
  return { assignee: t.assignee, assigneeLabel: str(t.assigneeLabel), assignedBy: str(t.assignedBy) };
};
const tasks = (account: string) => taskAnswers(request(account), taskOf);
const commentPorts = (account: string, task: string): CommentPorts => {
  const t = tasks(account);
  return { comments: () => t.comments(task), comment: (body, parentId) => t.comment(task, body, parentId), reason: explain };
};

const conversation = (item: InboxItem, id: string) => `orgs/${encodeURIComponent(item.org)}/conversations/${encodeURIComponent(id)}`;
/** The id each message goes out under: sending the same words again uses the same one, and the Portal keeps one message for it. */
const sentAs = new Map<string, string>();
const said = (r: unknown): TaskComment | null => {
  const m = parseMessage(r), from = m && "from" in m ? addressParts(m.from) : null;
  if (!m) return null;
  const person = from?.kind === "user" && from.host === null ? from.id : "";
  return { id: m.id, author: { id: person, name: "" }, from: person ? null : "other", body: m.body, createdAt: m.at, thread: { parentId: m.replyTo ?? null } };
};
/** A conversation's messages, read and written the way a task's comments are, so that one rule sends both. */
function messagePorts(item: InboxItem, n: Note<"message">): CommentPorts {
  const at = `${conversation(item, n.conversationId)}/messages`, ask = request(item.account);
  return {
    comments: async () => {
      const r = await ask("GET", `${at}?limit=${MESSAGE_LIMITS.page}`) as { messages?: unknown[] } | null;
      return (Array.isArray(r?.messages) ? r.messages : []).map(said).filter((c): c is TaskComment => c !== null);
    },
    comment: async (body, replyTo) => {
      const words = JSON.stringify([item.account, at, replyTo, body]), clientId = sentAs.get(words) ?? crypto.randomUUID();
      sentAs.set(words, clientId);
      const m = said((await ask("POST", at, { body, clientId, ...(replyTo ? { replyTo } : {}) }) as { message?: unknown } | null)?.message);
      if (!m) throw new Error("The Portal's answer could not be read.");
      sentAs.delete(words);
      return m;
    },
    reason: explain,
  };
}
const portsOf = (item: InboxItem): CommentPorts | null =>
  item.note.kind === "message" ? messagePorts(item, item.note) : item.note.kind === "task" || item.note.kind === "task_assigned" ? commentPorts(item.account, item.note.taskId) : null;

const givenTask = (item: InboxItem, me: string) => ({ meId: me, sender: item.note.sender, givenAt: item.note.createdAt });
function taskLook(now: Handed, may: boolean): Look {
  const yours = now.kind === "yours" ? now : undefined, open = may && !!yours?.giver && !yours.taken;
  return {
    ...(yours ? { stands: yours.stands, next: yours.next, know: yours.know } : {}),
    says: !may && yours && !yours.taken ? READ_ONLY : handedWords(now) || "Nobody is waiting to hear that you have this.",
    ...(open ? { giver: yours?.giver?.name } : {}),
  };
}

/** Reads what the row is about, now. Throws what the Portal refused. */
export async function lookAt(item: InboxItem): Promise<Look> {
  const n = item.note, reader = readerOf(contexts.peek(), item), may = !!answerFor(contexts.peek(), item)?.may;
  if (!reader) throw new Error("This workspace is no longer connected.");
  if (n.kind === "task_assigned") return taskLook(handed(await tasks(item.account).read(n.taskId), givenTask(item, reader.id)), may);
  if (n.kind === "task") {
    const rows = await commentPorts(item.account, n.taskId).comments(), found = mentioned(rows, n.commentId, reader.id);
    if (found.kind === "gone") return { says: "This comment is no longer on the task." };
    const names = new Map([...rows.map((c) => [c.author.id, c.author.name] as const), [reader.id, reader.name] as const]), to = found.to;
    return {
      quote: readable(found.comment.body, (id) => names.get(id)), mine: found.mine === undefined ? undefined : clip(readable(found.mine, (id) => names.get(id))),
      says: !may ? READ_ONLY : `${to ? `${to.name} is told.` : "Nobody is told: Mini cannot tell who wrote this."} Everyone on the board can read it.`,
      ...(may ? { send: { body: (text) => replyBody(to?.id, text), parentId: n.commentId, known: found.known, problem: (text) => replyProblem(replyBody(to?.id, text)) } } : {}),
    };
  }
  if (n.kind !== "message") return { says: "" };
  const [conv, rows] = await Promise.all([
    request(item.account)("GET", conversation(item, n.conversationId)).then((r) => parseConversation((r as { conversation?: unknown } | null)?.conversation)),
    messagePorts(item, n).comments()]);
  if (!conv) throw new Error("The Portal sent something Mini cannot use.");
  const me = userAddress(reader.id);
  const names = (id: string) => { const a = userAddress(id); return id === reader.id ? reader.name : a ? conv.names?.[a] : undefined; };
  const found = mentioned(rows, n.messageId, reader.id), can = may && !!me && canWrite(conv, me);
  return {
    // A message further back than one page is still answered: its words came with the notification.
    quote: readable(found.kind === "here" ? found.comment.body : n.body, names), mine: found.kind === "here" && found.mine !== undefined ? clip(readable(found.mine, names)) : undefined,
    says: can ? readersOf(conv, n.sender) : "You can read this conversation but not write in it.",
    ...(can ? { send: { body: (text) => text.trim(), parentId: n.messageId, known: rows.map((c) => c.id), problem: tooLong } } : {}),
  };
}
const tooLong = (text: string) => (new TextEncoder().encode(text.trim()).length > MESSAGE_LIMITS.bodyBytes ? "This is more than one message can hold. Send it in two." : undefined);
/** Whether trying the same read again can help. */
export const isGone = (e: unknown): boolean => e instanceof HostError && (e.status === 403 || e.status === 404);

// ---------------------------------------------------------------- sending

/** What was sent is on record: the row says so for a moment, and everything it stood for is read. Newer notifications are not. */
function settle(h: Held, words: string): void {
  if (answering.peek()?.work === h.work) answering.value = null;
  const row = { ...h, words };
  saidRows.value = [...saidRows.peek().filter((x) => x.work !== h.work), row];
  setTimeout(() => { saidRows.value = saidRows.peek().filter((x) => x !== row); }, MOMENT_MS);
  void markInboxRead(h.item.key, new Set(h.all.map((i) => i.key)));
  announce(`${words}.`);
}
/** `done` runs just before the row changes, so the panel can still see where the keyboard is. */
function after(h: Held, words: string, done?: () => void): void {
  const { phase, text } = answerAt(answerKeyOf(h.item)), who = h.item.note.sender;
  if (phase === "done") { done?.(); settle(h, words); return; }
  // Somebody who closed the panel meanwhile believes that it went.
  if (!inboxOpen.peek() && phase !== "sending") {
    toast(phase === "unclear" ? `Mini could not confirm that your answer reached ${who}.` : `Your answer to ${who} was not sent.${text ? " Your words are kept." : ""}`, { icon: "warn", action: "Open inbox", onAction: openInbox });
  }
}

/** Sends what is typed in the open row, once, to the people `look` named. */
export async function sendReply(h: Held, look: Look, done?: () => void): Promise<void> {
  const key = answerKeyOf(h.item), ports = portsOf(h.item), me = readerOf(contexts.peek(), h.item), { text, phase } = answerAt(key);
  if (!look.send || !ports || !me || !text.trim() || phase !== "idle" || look.send.problem?.(text)) return;
  await sendAnswer(key, ports, me.id, { body: look.send.body(text), parentId: look.send.parentId, known: look.send.known });
  after(h, "Replied", done);
}
/** Tells whoever gave the task that this person has it. When it moved on meanwhile nobody is told, and `seen` gets how it is now. */
export async function sayHave(h: Held, seen: (look: Look) => void, done?: () => void): Promise<void> {
  const n = h.item.note, key = answerKeyOf(h.item), ports = portsOf(h.item), me = readerOf(contexts.peek(), h.item);
  if (n.kind !== "task_assigned" || !ports || !me || answerAt(key).phase !== "idle") return;
  let giver = n.sender, told = true;
  await takeTask(key, {
    read: (): Promise<TaskRead> => tasks(h.item.account).read(n.taskId), ports, ...givenTask(h.item, me.id),
    seen: (now) => { giver = (now.kind === "yours" && now.giver?.name) || giver; told = now.kind === "yours" && !!now.giver && !now.taken; seen(taskLook(now, !!answerFor(contexts.peek(), h.item)?.may)); },
  });
  if (told || answerAt(key).phase === "done") after(h, `${giver} knows you have this`, done);
}
/** Looks for an answer nobody could confirm. Sends nothing. */
export async function checkSent(h: Held, look: Look | undefined, done?: () => void): Promise<void> {
  const ports = portsOf(h.item), me = readerOf(contexts.peek(), h.item);
  if (!ports || !me) return;
  await checkAnswer(answerKeyOf(h.item), ports, me.id);
  after(h, h.item.note.kind === "task_assigned" ? `${look?.giver ?? h.item.note.sender} knows you have this` : "Replied", done);
}
