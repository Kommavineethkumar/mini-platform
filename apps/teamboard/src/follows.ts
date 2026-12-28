// Following a task on a team's board: a person who waits for a task or cares about it is told when it moves, is finished,
// changes hands, changes its due date, gets a comment or has something linked to it. Pure: who follows what, what a saved change is worth, and the words.
// useFollows.ts keeps and sends, FollowTask.tsx draws.
//
// Who follows is kept in a room of its own beside the board, one entry a task and person, so a task does not change and an
// older Board knows nothing of it. A person can only follow for themselves: an entry somebody else wrote is not read.
//
// Whoever made the change tells the followers, once it is saved: their Mini posts one short message that names them in an open
// channel about the task, and the Portal puts it in their inbox, as Notes does for a comment (apps/notes/src/notices/).
import { mentionToken } from "@mini/sdk/conversations";
import { userAddress, type CollabScope } from "@mini/types";
import { itemLink } from "@mini/types/itemLink";
import { ASKED_WORDS } from "@mini/briefs/handover";
import { assignedUserId, assigneeInValue, assigneeKind, assigneeName, assigneeValue, bare, boardDoneColumn } from "./core";
import type { Board, Comment, Person, Task } from "./core";
import { dueWords } from "./howGoing";
import { TASK_ID, rec, type Work } from "./linkedWork";
import { told } from "./mentionPick";
import type { BoardApi, TaskPatch } from "./portal";

/** Board's own room for who follows what, in the same scope as the board. */
export const FOLLOW_ROOM = "board.follows";
const APP = "dev.mini.teamboard";

// ---------------------------------------------------------------- who follows what

export interface StoredFollow { t: "follow"; v: 1; task: string; person: string; at: number }
export const followKey = (task: string, person: string): string => `f:${task}:${person}`;
export const followOf = (task: string, person: string, at: number): StoredFollow | null =>
  TASK_ID.test(task) && TASK_ID.test(person) ? { t: "follow", v: 1, task, person, at } : null;

/** Why a value cannot be an entry of the room, or null. */
export function followProblem(id: string, value: unknown): string | null {
  const r = rec(value);
  return r?.t === "follow" && r.v === 1 && typeof r.task === "string" && TASK_ID.test(r.task) && typeof r.person === "string" && TASK_ID.test(r.person)
    && typeof r.at === "number" && Number.isFinite(r.at) && id === followKey(r.task, r.person) ? null : "not a followed task";
}

export type FollowsByTask = ReadonlyMap<string, readonly StoredFollow[]>;
export const NO_FOLLOWS: FollowsByTask = new Map();
/** The followers of each task, who came first at the front. */
export function followsByTask(entries: Iterable<{ id: string; value: unknown; by: string }>): FollowsByTask {
  const out = new Map<string, StoredFollow[]>();
  for (const e of entries) {
    if (followProblem(e.id, e.value) !== null) continue;
    const f = e.value as StoredFollow;
    if (bare(e.by) !== f.person) continue;
    const list = out.get(f.task);
    if (list) list.push(f); else out.set(f.task, [f]);
  }
  for (const list of out.values()) list.sort((a, b) => a.at - b.at || (a.person < b.person ? -1 : 1));
  return out;
}

/** "Priya follows this", "You, Priya and 1 more follow this": people still on the board. Empty for nobody. */
export function followWords(follows: readonly StoredFollow[], people: readonly Pick<Person, "id" | "name">[], meId: string): string {
  const mine = follows.some((f) => f.person === meId);
  const others = follows.flatMap((f) => { const p = f.person === meId ? undefined : people.find((x) => x.id === f.person); return p ? [p.name] : []; });
  const names = [...(mine ? ["You"] : []), ...others], shown = names.slice(0, names.length > 3 ? 2 : 3), more = names.length - shown.length;
  if (more) shown.push(`${more} more`);
  const last = shown.pop();
  if (!last) return "";
  return `${shown.length ? `${shown.join(", ")} and ` : ""}${last} ${names.length === 1 && !mine ? "follows" : "follow"} this`;
}

// ---------------------------------------------------------------- what a saved change is worth

type Was = Pick<Task, "column" | "assignee" | "assigneeLabel" | "due">;
/** One change this person made to a task, saved. `was` is the task before it. */
export type Heard = { task: Task; was: Was; sent: Pick<TaskPatch, "column" | "assignee" | "due"> } | { task: Task; comment: Comment }
  /** A request made with a form (forms.ts) that the team did not take on, with the reason or "", or that is on the board again. Its asker hears of it, follower or not. */
  | { task: Task; asker: string; no: string } | { task: Task; asker: string; back: true }
  /** Something everyone on this board can open was linked to it: what only its owner can open is told to nobody (privateWork.ts). */
  | { task: Task; link: Pick<Work, "title"> };

/** Words that tell nobody: the Portal reads `@Name`, `@email` and `@{id}` as a mention wherever they stand. On one line, cut to `most`. */
export function plain(text: string, most: number, people: readonly Pick<Person, "id" | "name">[] = []): string {
  const named = text.replace(/@\{(?:user:)?([^{}]*)\}/g, (_, id: string) => people.find((p) => p.id === id)?.name ?? "a teammate");
  const line = named.replace(/@(?=\{)|(^|[^\p{L}\p{N}])@+/gu, "$1").replace(/\s+/g, " ").trim(), all = [...line];
  return all.length > most ? `${all.slice(0, most - 1).join("").trimEnd()}…` : line;
}
const NAME_CHARS = 60, QUOTE_CHARS = 200, WHY_CHARS = 500;

type Saved = Extract<Heard, { was: Was }>;
const handed = ({ task, was, sent }: Saved): boolean => sent.assignee !== undefined && assigneeInValue(sent.assignee) === assigneeValue(task) && assigneeValue(task) !== assigneeValue(was);
/** Whether it is what finished the task. */
const finishes = (h: Heard, board: Pick<Board, "columns" | "reviewWorkflow">): h is Saved =>
  "was" in h && h.sent.column !== undefined && h.task.column === h.sent.column && h.task.column !== h.was.column && h.task.column === boardDoneColumn(board as Board);
/** What happened, one short sentence each. Only what this person sent counts: the rest of the answer may be a teammate's. */
export function heardWords(h: Heard, board: Pick<Board, "columns" | "reviewWorkflow">, people: readonly Pick<Person, "id" | "name">[]): string[] {
  if ("comment" in h) return [`New comment: “${plain(h.comment.body, QUOTE_CHARS, people)}”`];
  if ("no" in h) return [`Not taken on${h.no ? `: “${plain(h.no, WHY_CHARS, people)}”` : ", with no reason given"}`];
  if ("back" in h) return ["It is back on the board."];
  if ("link" in h) return [`Linked “${plain(h.link.title, NAME_CHARS, people)}”.`];
  const { task, was, sent } = h, out: string[] = [];
  const column = (id: string) => plain(board.columns.find((c) => c.id === id)?.name ?? "another column", NAME_CHARS);
  if (sent.column !== undefined && task.column === sent.column && task.column !== was.column) {
    out.push(`${task.column === boardDoneColumn(board as Board) ? "Finished: moved" : "Moved"} from ${column(was.column)} to ${column(task.column)}.`);
  }
  if (handed(h)) {
    const now = assigneeKind(task) ? plain(assigneeName(task), NAME_CHARS) : "", before = assigneeKind(was) ? plain(assigneeName(was), NAME_CHARS) : "";
    out.push(now ? `Now with ${now}${before ? `, was with ${before}` : ""}.` : `Nobody has it now, was with ${before}.`);
  }
  if (sent.due !== undefined && (task.due ?? null) === (sent.due || null) && (task.due ?? null) !== (was.due ?? null)) {
    const before = was.due ? `, was ${dueWords(was.due)}` : "";
    out.push(task.due ? `Due ${dueWords(task.due)}${before}.` : `The due date was taken away${before}.`);
  }
  return out;
}

/** Who hears of it: followers still on the board, but not who did it, nor whom the Portal tells of it by itself. */
export function followersToTell(h: Heard, follows: readonly StoredFollow[], people: readonly Person[], meId: string): Person[] {
  const known = new Set("comment" in h ? told(h.comment.body, people, meId).map((p) => p.id) : []);
  // Whoever is given a task hears that from the Portal.
  if ("was" in h && handed(h)) known.add(assignedUserId(h.task) ?? "");
  const who = new Set([..."asker" in h ? [h.asker] : [], ...follows.map((f) => f.person)]);
  return [...who].flatMap((id) => { const p = people.find((x) => x.id === id); return p && p.id !== meId && !known.has(p.id) ? [p] : []; });
}

// ---------------------------------------------------------------- the message

export interface FollowNotice { people: Person[]; channel: string; body: string; /** It goes to whoever asked for the task. */ asker?: true }
/** The channel's title is what the inbox shows: "Asha mentioned you in the task “Launch page”". */
export const channelOf = (title: string): string => `the task “${plain(title, NAME_CHARS) || "Untitled"}”`;

interface NoticeOf {
  board: Pick<Board, "columns" | "reviewWorkflow">; follows: readonly StoredFollow[]; people: readonly Person[]; meId: string; scope: Pick<CollabScope, "workspaceId" | "projectId">;
  /** Who asked for the task with a request form. */
  asker?: string | undefined;
}
/**
 * The messages for one saved change. Whoever asked for the task hears that it is finished whether they follow it or not, in a message of
 * their own that asks "Is this what you needed?" (@mini/briefs `ASKED_WORDS`): the answer is theirs alone.
 */
export function followNotices(h: Heard, o: NoticeOf): FollowNotice[] {
  const asker = o.asker && o.asker !== o.meId && finishes(h, o.board) ? o.people.find((p) => p.id === o.asker) : undefined;
  if (!asker) return [followNotice(h, o)].flatMap((n) => n ?? []);
  const theirs = o.follows.filter((f) => f.person === asker.id), rest = o.follows.filter((f) => f.person !== asker.id);
  const own = theirs[0] ?? { t: "follow" as const, v: 1 as const, task: h.task.id, person: asker.id, at: 0 };
  // Somebody who can only view the board has nothing to answer with, and whoever has the task does not judge their own work.
  const first = followNotice(h, { ...o, follows: [own] }, asker.role === "viewer" || assignedUserId(h.task) === asker.id ? "" : ASKED_WORDS), others = followNotice(h, { ...o, follows: rest });
  return [...(first ? [{ ...first, asker: true as const }] : []), ...(others ? [others] : [])];
}

/** One message for one saved change, or null when it is worth none or nobody is to be told. `ask` is put to them after what happened. */
export function followNotice(h: Heard, o: NoticeOf, ask = ""): FollowNotice | null {
  const people = followersToTell(h, o.follows, o.people, o.meId).filter((p) => userAddress(p.id));
  const words = people.length ? heardWords(h, o.board, o.people) : [];
  if (!words.length) return null;
  const link = "no" in h ? "" : itemLink({ app: APP, key: `task:${h.task.id}`, workspace: o.scope.workspaceId, ...(o.scope.projectId ? { project: o.scope.projectId } : {}) });
  const names = people.flatMap((p) => { const a = userAddress(p.id); return a ? [mentionToken(a)] : []; });
  // The inbox draws a name as "@you" or "@teammate" and leaves "@you" out where the message starts with it: one follower reads only what
  // happened. Several share one message, so the channel says it once, and their names come last, after why they are told.
  const said = names.length === 1 ? `${names[0]}: ${[...words, ask].filter(Boolean).join(" ")}` : `${words.join(" ")}${"comment" in h || "no" in h ? "." : ""} For those who follow this task: ${names.join(" ")}`;
  return { people, channel: channelOf(h.task.title), body: `${said}${link ? `\n${link}` : ""}` };
}

/**
 * The board's own calls, saying what this person changed once it is saved and confirmed. `known` is the task as the board had it.
 * What it says never holds up or fails the change.
 */
export function hearing(api: BoardApi, known: (id: string) => Task | undefined, hear: (h: Heard) => void): BoardApi {
  const say = (make: () => Heard | undefined) => { try { const h = make(); if (h) hear(h); } catch { /* the change is saved */ } };
  return {
    ...api,
    updateTask: async (id, patch) => {
      // Read before it is sent: the board may draw the change meanwhile.
      const before = known(id), was = before && { ...before, ...patch.base }, task = await api.updateTask(id, patch);
      say(() => (was && task?.id === id ? { task, was, sent: patch } : undefined));
      return task;
    },
    moveTask: async (id, to, index) => {
      const was = known(id), task = await api.moveTask(id, to, index);
      say(() => (was && task?.id === id ? { task, was, sent: { column: typeof to === "string" ? to : to.column } } : undefined));
      return task;
    },
    addComment: async (id, body, ...rest) => {
      const comment = await api.addComment(id, body, ...rest), task = known(id);
      say(() => (task && comment?.taskId === id && comment.body === body ? { task, comment } : undefined));
      return comment;
    },
  };
}
