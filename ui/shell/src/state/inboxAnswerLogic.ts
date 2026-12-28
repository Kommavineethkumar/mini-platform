// Answering from the inbox, as pure functions (no signals, no fetch): what a row says, which answers it offers, who an answer
// tells, and the words that are sent. `inboxAnswer.ts` does the reading and the sending; the Portal checks every rule again.
import { canWrite, itemsWords, mentionToken, outsideHosts, splitItems, type Names } from "@mini/sdk/conversations";
import { ASKED_WORDS, askedOf as howAsked, asksHow, giveBackBody, handoverOf, handoverState, helpOffer, isHandoverNote, looksGoodBody, outcomeNote, progressNote, readComment, readyNote, remindNote, requestNote, saidLooksGood, stuckBody, takeBody, trackBody, wantsBack, type HandoverComment, type ProgressKind, type WaitsFor } from "@mini/briefs/handover";
import { addressParts, isOwnNotice, isThanks, type Address, type MailItem, type Message, type OrgNotification } from "@mini/types";
import * as MINI from "@mini/types/appIds";
import { conversationWords, parseDiscussionTitle } from "@mini/types/itemDiscussion";
import { parseItemLink, withoutItemLinks, type ItemLink } from "@mini/types/itemLink";
import { QUESTION_SUBJECT, parseQuestion, type Question } from "@mini/types/itemQuestion";

/** The most that fits in a task's comment, in characters (the Portal's own limit). */
export const COMMENT_LIMIT = 4000;

const MENTION = /@\{(?:user:)?([^{}\s]+)\}/g;
/** Each `@{id}` as a name, on one line; an id is never shown. `me` reads as "you", and a task or project sent alone "Shared a task". */
export function plainWords(body: string, me?: string, nameOf: (id: string) => string | undefined = () => undefined, /** Keep the lines it was written in. */ lines = false): string {
  const { text, items } = splitItems(body), only = items.length && !text.replace(MENTION, "").trim();
  return withoutItemLinks(only ? `${text} ${itemsWords(items)}` : text).replace(MENTION, (_, id: string) => (id === me ? "@you" : id.startsWith("bot:") ? "@bot" : `@${nameOf(id) ?? "teammate"}`)).replace(lines ? /[^\S\n]+/g : /\s+/g, " ").replace(/(?: ?\n){3,}/g, "\n\n").trim();
}

/** Board's channel about one task of a team's board, where it tells who follows it what happened (apps/teamboard/src/follows.ts `channelOf`). */
const ABOUT_TASK = /^the task “.*”$/su, BOARD_APP = MINI.teamboard;
/** The task such a message is about. An answer to it goes on the task, and the row stands with everything else about it. */
export function taskIn(n: OrgNotification): string | null {
  if (n.kind !== "message" || !ABOUT_TASK.test(n.title ?? "")) return null;
  const link = linkedIn(n)?.link, id = link?.app === BOARD_APP && link.workspace && link.key.startsWith("task:") ? link.key.slice(5) : "";
  return /^[^\s:/]{1,200}$/.test(id) ? id : null;
}
/** Whether it says that the task is finished and asks `me`, who asked for it with a request form, "Is this what you needed?". */
const asksFit = (n: OrgNotification, me: string): boolean => {
  if (taskIn(n) === null) return false;
  const words = linkedIn(n)?.words ?? "";
  return (words.startsWith(`@{user:${me}}:`) || words.startsWith(`@{${me}}:`)) && words.endsWith(` ${ASKED_WORDS}`);
};

/** The words that hand an item over in its discussion (`handoverBody` in itemThreadLogic.ts), and the note after them. */
const OVER = /^@\{user:([^{}\s]+)\} over to you(?:\.$|: ?([\s\S]*)$)/;

export interface Handed { /** What they wrote with it, for the row. */ note: string }
/** Something handed to `me`: an item, in its discussion, or a task, in its comments. Null for any other notification. */
export function handedOver(n: OrgNotification, me: string | undefined): Handed | null {
  if (!me) return null;
  if (n.kind === "message") {
    const m = parseDiscussionTitle(n.title) ? OVER.exec(n.body) : null;
    return m && m[1] === me ? { note: m[2] ?? "" } : null;
  }
  if (n.kind !== "task" || !isHandoverNote(n.body)) return null;
  const [first, ...more] = n.body.split("\n");
  return first.includes(`{${me}}`) || first.includes(`{user:${me}}`) ? { note: more.join(" ") } : null;
}

/** An item's "I have this" in its discussion, as `haveBody` writes it. */
export const HAVE = /^@\{user:([^{}\s]+)\} I have this\.$/;
export interface Outcome { came: "taken" | "returned" | "retaken" | "finished" | "looked" | "help" | ProgressKind; /** What they wrote with it, for the row. */ note: string }
/** How a task goes, as its holder told `me` in one press: the row says the kind, so only what they added is left. */
function toldOf(body: string, me: string): Outcome | null {
  const p = progressNote({ id: "", author: { id: "", name: "" }, body, createdAt: 0 });
  return p?.to === me ? { came: p.kind, note: p.words.replace(/^(?:On track|Stuck|Slower than planned)(?:: |$)/, "").replace(/^\p{Ll}/u, (c) => c.toUpperCase()) } : null;
}
/** The answer to something `me` handed to somebody, or asked them about: they have it, gave it back, finished it, say it looks good, or say how it goes. Also an offer of help with what `me` is stuck on, and a task that whoever gave it to `me` took back. Null for any other notification. */
export function outcomeOf(n: OrgNotification, me: string | undefined): Outcome | null {
  if (!me) return null;
  if (n.kind === "message") return parseDiscussionTitle(n.title) && HAVE.exec(n.body)?.[1] === me ? { came: "taken", note: "" } : null;
  if (n.kind === "task" && helpOffer(n.body) === me) return { came: "help", note: "" };
  return n.kind === "task" ? (outcomeNote(n.body, me) ?? toldOf(n.body, me)) : null;
}

export interface Asked { /** `fit`: whether finished work is what they asked for. `look`, `answer` and `decision`: a reminder of what was asked before. */ asks: "review" | "return" | "change" | "fit" | WaitsFor; /** What they wrote with it, for the row. */ note: string }
/** What a note on a task asks of `me`: to look at it, to give it back, or to change what came back; or that they still wait for the reader. Also whether a task `me` asked for is what they needed. Null for any other notification. */
export function askedOf(n: OrgNotification, me: string | undefined): Asked | null {
  if (me && asksFit(n, me)) return { asks: "fit", note: ASKED_WORDS };
  if (!me || n.kind !== "task") return null;
  const again = remindNote(n.body);
  return again?.to === me ? { asks: again.about, note: "" } : (requestNote(n.body, me) ?? null);
}

/** Whether a teammate asks `me` how a task goes ("How is this going?"), which has answers of its own. */
export const asksHowOf = (n: OrgNotification, me: string | undefined): boolean => !!me && n.kind === "task" && asksHow(n.body) === me;

/**
 * A question with answers to pick, in an item's discussion, whose answers a row offers. The Portal says that it is one; an older Portal
 * does not, and the row shows its text. What is picked is checked against the message itself (`pickAnswer`). Null for anything else.
 */
export const pickable = (n: OrgNotification): Question | null =>
  n.kind === "message" && n.question && n.workspaceId && parseDiscussionTitle(n.title) ? parseQuestion({ from: "user:-" as Address, subject: QUESTION_SUBJECT, body: n.body }) : null;

/** Whether what somebody wrote asks the reader something: it has answers to pick, or a sentence in it ends in a question mark. A link's own "?" is none. */
export const isQuestion = (n: OrgNotification): boolean => (n.kind === "message" || n.kind === "task") && (pickable(n) !== null || /[?？][)"'”’*_]*(?:\s|$)/.test(withoutItemLinks(splitItems(n.body).text)));

/**
 * The place in an item that a message is about: its last line is a link to one and nothing else, as an app writes it when it tells
 * somebody about a comment or asks them to read something (apps/notes/src/notices/notice.ts). The row opens that place; the words are
 * what comes before it. Null for a link in a sentence, and for a message with nothing but a link.
 */
export function linkedIn(n: OrgNotification): { link: ItemLink; words: string } | null {
  if (n.kind !== "message") return null;
  const at = n.body.trimEnd().lastIndexOf("\n"), words = at < 0 ? "" : n.body.slice(0, at).trim();
  const link = words ? parseItemLink(n.body.slice(at + 1).trim()) : null;
  return link && { link, words };
}

/** An app's channel for asking people something: "a request to read the note “Launch plan”", with a link to it in the message. */
const REQUEST = /^a request to (\p{L}+) (\S.*)$/u;
export interface Request { /** "read". */ to: string; /** "the note “Launch plan”". */ what: string }
export function requestIn(n: OrgNotification): Request | null {
  const m = linkedIn(n) && REQUEST.exec(n.title ?? "");
  return m ? { to: m[1], what: m[2] } : null;
}

/** What somebody wrote, for the row; undefined for a row whose title says it all (a task's assignment, a review, "has"). */
export function saidIn(n: OrgNotification, me: string | undefined, nameOf?: (id: string) => string | undefined, /** Keep the lines it was written in. */ lines = false): string | undefined {
  if (n.kind !== "message" && n.kind !== "task") return undefined;
  // The row already says they wrote to the reader, so a leading "@you" only takes room. What is left starts like the sentence it now is,
  // and so does the note of a hand-over, which was written after "over to you:".
  const over = handedOver(n, me);
  const words = plainWords((over ?? outcomeOf(n, me) ?? askedOf(n, me))?.note ?? linkedIn(n)?.words ?? n.body, me, nameOf, lines);
  const rest = words.replace(/^@you\b[,:]?\s*/, ""), first = [...rest][0] ?? "";
  return (rest === words && !(over && /^\p{Ll}+(?=[\s,.!?]|$)/u.test(rest)) ? rest : first.toUpperCase() + rest.slice(first.length)).replace(/: @you$/, "") || words || undefined;
}

/** A task's comment as the Portal answers it, or null for anything else. */
export const commentIn = readComment;

/** Whether a thumbs up is seen where it was written: on a task and in Portal's Messages, and not yet beside an item, in a Canvas room's chat or at the place in an item that an app told of. */
const showsMarks = (n: OrgNotification): boolean => n.kind === "task" || (n.kind === "message" && !parseDiscussionTitle(n.title) && !n.title?.startsWith("canvas:") && !linkedIn(n));

/** Which answers a row offers. `take` is "I have this", for something that was given to the reader; `back` gives a task to whoever wants it back; `good` is "Looks good", for work the reader was asked to look at; `fit` is "This is it" and "Not quite", for work they asked for with a request form; `how` is "On track" and "Stuck", for "How is this going?"; `nod` is a thumbs up on what was written, in these words. */
export interface Answers { reply: boolean; take: boolean; back: boolean; good?: true; fit?: true; how?: true; nod?: Nod }
export type Nod = "Thanks" | "Got it";
/** What a nod leaves on the comment or the message. The writer sees it there, and nobody is notified. */
export const NOD = "👍";
export const NO_ANSWERS: Answers = { reply: false, take: false, back: false };
export function answersFor(n: OrgNotification, me: string | undefined): Answers {
  if (!me) return NO_ANSWERS;
  // A reminder of a saved message is answered as that message; one of their own that did not go has nobody to answer.
  if (isThanks(n) || "made" in n) return NO_ANSWERS;
  if (n.kind === "message" && isOwnNotice(n)) return { ...NO_ANSWERS, reply: n.why === "saved" };
  if (n.kind === "message" || n.kind === "task") {
    const asked = askedOf(n, me)?.asks, came = outcomeOf(n, me)?.came, take = asked === "return" || asked === "change" || asked === "answer" || handedOver(n, me) !== null;
    // Only for words that ask nothing: a question, or work to take, needs more than a thumbs up.
    const nod = asked || take || came === "taken" || came === "returned" || came === "stuck" || came === "help" || !showsMarks(n) ? undefined : came === "finished" || came === "looked" ? "Thanks" as const : isQuestion(n) ? undefined : "Got it" as const;
    return { reply: true, take, back: asked === "return", ...(asked === "review" || asked === "look" ? { good: true as const } : {}), ...(asked === "fit" ? { fit: true as const } : {}), ...(asksHowOf(n, me) ? { how: true as const } : {}), ...(nod ? { nod } : {}) };
  }
  const holder = n.kind === "task_assigned" ? addressParts(n.assignee) : null;
  const mine = holder?.kind === "user" && holder.id === me;
  return { reply: mine, take: mine, back: false };
}

// ---------------------------------------------------------------- who an answer reaches

/** What was read before anything is sent. */
export interface Target {
  /** Who is told, when the Portal can tell them. */
  to?: { id: string; name: string } | undefined;
  /** Who hears of it and who else can read it, in words. */
  reads: string;
  /** Why this cannot be answered here (then nothing can be sent). */
  closed?: string | undefined;
  /** The comment the answer replies to. */
  parentId?: string | undefined;
  /** The reader already said "I have this", "Looks good" where they were asked for a look, or how it goes where they were asked that. */
  taken?: boolean;
  /** Why "I have this" is not true any more: the work moved on, or what a reminder is about is gone. A reply can still go. */
  moved?: string | undefined;
  /** The column the task is in, which goes with how it goes. */
  place?: string | undefined;
}

/** What "I have this" meets when it is not with the reader now. */
export const movedOn = (holder: { id: string; name?: string | null } | null | undefined, me: string): string | undefined =>
  holder === undefined || holder?.id === me ? undefined : holder?.name ? `${holder.name} has this now.` : "This is no longer with you.";
/** The person a task is with. A bot's task is with nobody here. */
export const holderOf = (task: TaskNow): { id: string; name?: string | null } | null => { const id = personOf(task.assignee); return id ? { id, name: task.assigneeLabel ?? null } : null; };

export const personOf = (a: unknown): string | undefined => { const p = typeof a === "string" ? addressParts(a) : null; return p?.kind === "user" && p.host === null ? p.id : undefined; };

/** One thing said, for a person who is about to answer. */
export interface Line { id: string; who: string; words: string; /** What the row is about. */ here?: true }
/** Lines shown above the box: what came just before the words answered, and what came after. */
const BEFORE = 3, AFTER = 2;
/** The lines around the one with this id; the last ones when it is not among them. Nothing when that line is all there is. */
function around(lines: readonly Line[], id: string | undefined): Line[] {
  const at = id ? lines.findIndex((l) => l.id === id) : -1;
  if (at < 0) return id ? [] : lines.slice(-BEFORE);
  const out = lines.slice(Math.max(0, at - BEFORE), at + 1 + AFTER).map((l) => (l.id === id ? { ...l, here: true as const } : l));
  return out.length > 1 ? out : [];
}
/** What was said in a conversation around a message, oldest first. An id is never shown. */
export function linesOfTalk(n: Extract<OrgNotification, { kind: "message" }>, conv: MailItem, said: readonly Message[], me: string): Line[] {
  const names: Names = conv.names ?? {}, nameOf = (id: string) => names[`user:${id}` as Address];
  const lines = [...said].sort((a, b) => a.seq - b.seq).flatMap((m): Line[] => {
    if (m.notice) return []; // from the Portal itself
    const words = m.body ? plainWords(m.body, me, nameOf) : "", id = personOf(m.from);
    return words ? [{ id: m.id, who: id === me ? "You" : (names[m.from as Address] ?? (m.id === n.messageId ? n.sender : "Someone")), words }] : [];
  });
  return around(lines, n.messageId);
}
/** The last comments of a task, or those around the one that mentions the reader, oldest first. */
export function linesOfTask(comments: readonly HandoverComment[], me: string, commentId?: string): Line[] {
  const nameOf = (id: string) => comments.find((c) => c.author.id === id)?.author.name;
  const lines = [...comments].sort((a, b) => a.createdAt - b.createdAt).flatMap((c): Line[] => { const words = plainWords(c.body, me, nameOf); return words ? [{ id: c.id, who: c.author.id === me && !c.from ? "You" : c.author.name, words }] : []; });
  return around(lines, commentId);
}

export const READ_ONLY = "You can read this conversation but not write in it.";

/** Answering a message: the writer is named in the answer, because a reply alone tells nobody. In a direct message it does not have to be. */
export function messageTarget(n: Extract<OrgNotification, { kind: "message" }>, conv: MailItem, said: readonly Message[], me: string): Target {
  const names: Names = conv.names ?? {};
  const from = personOf(said.find((m) => m.id === n.messageId)?.from);
  const dm = conv.kind === "dm";
  const to = !dm && from && from !== me && conv.members.includes(`user:${from}` as Address) ? { id: from, name: names[`user:${from}` as Address] ?? n.sender } : undefined;
  const hosts = outsideHosts(conv.members);
  const everyone = dm ? `${n.sender} reads it in your direct messages.`
    : parseDiscussionTitle(conv.title) ? "Everyone who can open the item can read it."
      : conversationWords(conv.title) ? "Everyone in the canvas chat can read it."
        : `Everyone in ${conv.kind === "mail" ? "this mail" : conv.title?.trim() || "this channel"} can read it.`;
  return {
    to, closed: canWrite(conv, `user:${me}` as Address) ? undefined : READ_ONLY,
    reads: [to && `${to.name} is told.`, everyone, hosts.length && `It also goes to ${hosts.join(", ")}.`].filter(Boolean).join(" "),
  };
}

export interface TaskNow { assignee?: string | null; assigneeLabel?: string | null; assignedBy?: string | null; column?: string | null; notes?: unknown }
/** What the board calls the column a task is in. Undefined when it cannot be told: the answer goes without it. */
export const placeOf = (board: unknown, task: TaskNow): string | undefined => {
  const columns = (board as { board?: { columns?: unknown } } | null | undefined)?.board?.columns;
  const at = Array.isArray(columns) ? columns.find((c) => c?.id === task.column) : undefined;
  return typeof at?.name === "string" && at.name ? at.name : undefined;
};
const BOARD = "Everyone on the board can read it.";
const tells = (to: { name: string } | undefined): string => (to ? `${to.name} is told. ${BOARD}` : BOARD);

/** What a reminder is about: the newest thing its writer asked of `me` before it. A bot's reminder, and what a bot wrote, are nobody's ask. */
function remindedOf(c: HandoverComment, about: WaitsFor, comments: readonly HandoverComment[], me: string): HandoverComment | undefined {
  const asks = (x: HandoverComment) => (about === "look" ? readyNote(x) !== undefined && requestNote(x.body, me) !== undefined : about === "answer" && handoverOf(x)?.to === me);
  return c.from ? undefined : comments.filter((x) => x.id !== c.id && x.author.id === c.author.id && x.createdAt <= c.createdAt && asks(x)).sort((a, b) => a.createdAt - b.createdAt).at(-1);
}

/** Answering a comment that mentions the reader. */
export function commentTarget(n: Extract<OrgNotification, { kind: "task" }>, comments: readonly HandoverComment[], me: string): Target {
  const c = comments.find((x) => x.id === n.commentId);
  if (!c) return { reads: "", closed: "This comment is no longer on the task." };
  const to = c.author.id && c.author.id !== me ? c.author : undefined;
  const again = remindNote(c.body);
  if (again?.to === me) {
    // Whatever answers the ask answers the reminder, so it goes under the ask. Without one, only a reply still makes sense.
    const ask = remindedOf(c, again.about, comments, me);
    if (!ask) return { to, reads: tells(to), parentId: c.id, moved: again.about === "decision" ? undefined : "What was asked is no longer on the task. Reply, or open the task." };
    return { to, reads: tells(to), parentId: ask.id, taken: again.about === "look" ? saidLooksGood(comments, ask, me) : handoverState(comments, me).answer === "taken" };
  }
  // Said after the giver asked for it back, or sent the work back, "I have this" answers that; what was said before does not.
  const about = wantsBack(c) || askedOf(n, me)?.asks === "change" ? comments.filter((x) => x.createdAt > c.createdAt) : isHandoverNote(c.body) ? comments : [];
  if (readyNote(c) !== undefined) return { to, reads: tells(to), parentId: c.id, taken: saidLooksGood(comments, c, me) };
  if (asksHow(c.body) === me) return { to, reads: tells(to), parentId: c.id, taken: howAsked(comments, me) === undefined };
  return { to, reads: tells(to), parentId: c.id, taken: handoverState(about, me).answer === "taken" };
}

/** Answering a task that was given to the reader: whoever gave it is told. Closed once somebody else has it. */
export function givenTarget(n: OrgNotification, task: TaskNow, comments: readonly HandoverComment[], me: string): Target {
  if (personOf(task.assignee) !== me) return { reads: "", closed: task.assigneeLabel ? `${task.assigneeLabel} has this task now.` : "This task is no longer with you." };
  const state = handoverState(comments, me), by = personOf(task.assignedBy);
  // A note from an earlier round, by somebody other than whoever gave the task now, says nothing about this one.
  const note = state.handover && (!by || state.handover.by.id === by) ? state.handover : undefined;
  const id = note?.by.id ?? by;
  const to = id && id !== me ? { id, name: note?.by.name ?? comments.find((c) => c.author.id === id)?.author.name ?? n.sender } : undefined;
  return { to, reads: tells(to), parentId: note?.id, taken: state.answer === "taken" && (state.answeredAt ?? 0) >= n.createdAt };
}

/** Answering what Board told of a task the reader follows: it goes on the task, and whoever did it is told. */
export function followedTarget(n: Extract<OrgNotification, { kind: "message" }>, from: string | undefined, me: string): Target {
  const to = from && from !== me ? { id: from, name: n.sender } : undefined;
  return { to, reads: tells(to) };
}

/** Asking a teammate about a task the reader gave them. Closed once it is with somebody else. */
export const heldTarget = (who: { id: string; name: string }, task: TaskNow): Target =>
  personOf(task.assignee) === who.id ? { to: who, reads: tells(who) } : { reads: "", closed: `${who.name} does not have this task any more.` };
/** Asking a teammate again to look at something. Closed once they answered. */
export const lookTarget = (who: { id: string; name: string }, answered: boolean): Target =>
  answered ? { reads: "", closed: `${who.name} already answered this.` } : { to: who, reads: tells(who) };

// ---------------------------------------------------------------- what is sent

/** What goes out for what was typed. */
export const answerBody = (n: OrgNotification, t: Target, text: string): string =>
  t.to ? `${n.kind === "message" && taskIn(n) === null ? mentionToken(`user:${t.to.id}` as Address) : `@{${t.to.id}}`} ${text.trim()}` : text.trim();
/** "I have this", as the discussion or the task's comments keep it. */
export const haveBody = (n: OrgNotification, t: Target): string => (n.kind === "message" ? answerBody(n, t, "I have this.") : takeBody(t.to?.id));

/** "Looks good", for whoever asked for a look. */
export const goodBody = (t: Target): string => (t.to ? looksGoodBody(t.to.id) : "Looks good.");
/** "On track", or with `why` what is in the way, for whoever asked how it goes. */
export const howBody = (t: Target, why?: string): string => (why === undefined ? trackBody(t.to?.id ?? "", t.place) : stuckBody(t.to?.id ?? "", why, t.place));
/** What goes with a task the reader gives back, for whoever wanted it. */
export const backBody = (to: { id: string }): string => giveBackBody(to.id);

/** A comment sent before whose answer was lost, if it did arrive. `known`: the comments that were there before it was sent. */
export function arrived(comments: readonly HandoverComment[], me: string, sent: { body: string; known: readonly string[] }): boolean {
  return comments.some((c) => !sent.known.includes(c.id) && !c.from && c.author.id === me && c.body === sent.body);
}
