// Portal home's "Needs you" (PTL-01): ONE list of what waits on this person, merged from records Home already reads —
// their tasks (`GET /orgs/{o}/tasks?assignee=me`), their inbox rows (`GET /orgs/{o}/notifications`) and the approvals
// count (only for someone who may open Approvals). Pure: the section renders each item and turns it into navigation.
//
// The same thing is listed once:
//   * a notice the portal sent twice (same id, same message, same comment, or the same kind of notice about one task)
//     is one row, the newest unread one; the others are marked read with it (`also`);
//   * a hand-over note and the "assigned you" that came with it are one row: the assignment, which shows the note's words;
//   * a task that is due AND has a notice about it is one row: the notice (it carries the actions), with the due date on it.
import { isHandoverNote } from "@mini/briefs/handover";
import type { Address, Conversation, OrgNotification } from "@mini/types";
import { unreadOf } from "@mini/sdk/conversations";
import { FILTER_LABEL, INBOX_FILTERS, inboxKind, type InboxFilter, type InboxKind } from "./inboxFilter";
import { dueText, isDueSoon, isMine, isOverdue } from "./projects";
import type { OrgTask } from "./types";
import { bare } from "./util";

export interface NeedDue { date: string; text: string; overdue: boolean }
export type NeedItem =
  | { type: "approvals"; key: string; count: number }
  | { type: "unread"; key: string; unread: UnreadMessages }
  | { type: "task"; key: string; task: OrgTask; due: NeedDue }
  | { type: "notice"; key: string; notice: OrgNotification; kind: InboxKind; /** Unread copies of the same notice, marked read with it. */ also: string[]; due?: NeedDue };

export interface NeedsInput {
  tasks: readonly OrgTask[];
  meId: string;
  today: string;
  /** The inbox rows, read and unread. Read rows stay listed, last. */
  notifications: readonly OrgNotification[];
  /** Approvals waiting; `undefined` for someone who may not open Approvals. */
  approvals?: number | undefined;
  /** This person's conversations, for what is unread in them; `undefined` for someone who may not open Messages. */
  conversations?: readonly Pick<Conversation, "id" | "mine">[] | undefined;
}

/** Unread messages by conversation, for this person: `conversation` is where to go when there is only one. */
export interface UnreadMessages { count: number; conversations: number; conversation?: string }

/** What is unread, leaving out the conversations that `told` already covers (a mention that is a row of its own). */
export function unreadIn(list: readonly Pick<Conversation, "id" | "mine">[], me: Address, told: ReadonlySet<string> = new Set()): UnreadMessages {
  const open = list.flatMap((c) => { const n = told.has(c.id) ? 0 : unreadOf(c, me); return n > 0 ? [{ id: c.id, n }] : []; });
  return { count: open.reduce((sum, c) => sum + c.n, 0), conversations: open.length, ...(open.length === 1 && open[0] ? { conversation: open[0].id } : {}) };
}

/** How many rows show before "Show all (N)": five keeps Home calm (docs/dev/SIMPLE_FIRST.md). */
export const NEEDS_LIMIT = 5;

export type NeedFilter = InboxFilter | "task";
export const NEED_FILTERS: readonly NeedFilter[] = [...INBOX_FILTERS, "task"];
export const NEED_FILTER_LABEL: Record<NeedFilter, string> = { ...FILTER_LABEL, task: "Tasks due" };

/** A task of this person that is overdue or due this week: it is listed in Needs you, so Your work does not repeat it. */
export const isNeededTask = (t: OrgTask, meId: string, today: string): boolean =>
  isMine(t, meId) && (isOverdue(t, today) || isDueSoon(t, today));

const taskOf = (n: OrgNotification): string | null => ("taskId" in n && n.taskId ? bare(n.taskId) : null);

/** What makes two inbox rows the same notice. Plan notices are only ever the same by id: each stage has its own preview. */
function sameAs(n: OrgNotification): string {
  switch (n.kind) {
    case "message": return `m:${n.conversationId}:${n.messageId}`;
    case "task": return `c:${n.taskId}:${n.commentId}`;
    case "task_assigned": case "review_requested": case "task_work": return `${n.kind}:${bare(n.taskId)}`;
    default: return `id:${n.id}`;
  }
}

/** Unread before read, then the newest. */
const newerFirst = (a: OrgNotification, b: OrgNotification) => Number(!!a.readAt) - Number(!!b.readAt) || b.createdAt - a.createdAt;

type Notice = Extract<NeedItem, { type: "notice" }>;

function uniqueNotices(list: readonly OrgNotification[]): Notice[] {
  const groups = new Map<string, OrgNotification[]>();
  const ids = new Set<string>();
  for (const n of list) {
    if (ids.has(n.id)) continue;
    ids.add(n.id);
    const k = sameAs(n);
    const g = groups.get(k);
    if (g) g.push(n); else groups.set(k, [n]);
  }
  return [...groups.values()].map((g) => {
    const [first, ...rest] = [...g].sort(newerFirst) as [OrgNotification, ...OrgNotification[]];
    return { type: "notice" as const, key: `n:${first.id}`, notice: first, kind: inboxKind(first), also: rest.filter((r) => !r.readAt).map((r) => r.id) };
  });
}

/** A hand-over tells its receiver twice, once for the assignment and once for the note. The note joins the assignment. */
function joinHandovers(list: Notice[]): Notice[] {
  const given = new Map(list.filter((n) => n.notice.kind === "task_assigned").map((n) => [taskOf(n.notice), n]));
  return list.filter((n) => {
    if (n.notice.kind !== "task" || !isHandoverNote(n.notice.body)) return true;
    const row = given.get(taskOf(n.notice));
    // An unread note never hides behind an assignment that was already read.
    if (!row || (!n.notice.readAt && row.notice.readAt)) return true;
    if (!n.notice.readAt) row.also.push(n.notice.id, ...n.also);
    return false;
  });
}

// Which notice a due task joins when several are about it: a review someone waits on, then the hand-off, a mention, bot work.
const HOST: Record<InboxKind, number> = { review: 0, handoff: 1, mention: 2, work: 3 };

/** 0 approvals · 1 overdue · 2 unread reviews · 3 other unread · 4 due this week · 5 already read. */
function rank(i: NeedItem): number {
  if (i.type === "approvals") return 0;
  if (i.type === "unread") return 3;
  if (i.due?.overdue) return 1;
  if (i.type === "notice" && !i.notice.readAt) return i.kind === "review" ? 2 : 3;
  return i.due ? 4 : 5;
}

/** Whether a row still waits on the person (everything but a read notice with nothing due). */
export const isWaiting = (i: NeedItem): boolean => rank(i) < 5;

/** How many things a row stands for: the approvals and the conversations it counts, otherwise itself. */
const things = (i: NeedItem): number => (i.type === "approvals" ? i.count : i.type === "unread" ? i.unread.conversations : 1);

/**
 * Everything that needs this person, most urgent first: approvals to decide, overdue work, unread reviews, other unread
 * notices (newest first), work due this week (earliest first), then what was already read.
 */
export function whatNeedsMe(input: NeedsInput): { items: NeedItem[]; waiting: number } {
  const notices = joinHandovers(uniqueNotices(input.notifications));
  const items: NeedItem[] = [];
  if (input.approvals && input.approvals > 0) items.push({ type: "approvals", key: "approvals", count: input.approvals });
  // A mention is a row of its own, so its conversation is not counted a second time.
  const told = new Set(input.notifications.flatMap((n) => (n.kind === "message" && !n.readAt ? [n.conversationId] : [])));
  const unread = unreadIn(input.conversations ?? [], `user:${input.meId}` as Address, told);
  if (unread.count > 0) items.push({ type: "unread", key: "unread", unread });
  const due = input.tasks
    .filter((t) => isNeededTask(t, input.meId, input.today))
    .sort((a, b) => (a.due ?? "").localeCompare(b.due ?? "") || a.title.localeCompare(b.title));
  const seen = new Set<string>();
  for (const t of due) {
    const id = bare(t.id);
    if (seen.has(id)) continue;
    seen.add(id);
    const date = t.due ?? input.today;
    const d: NeedDue = { date, text: dueText(date, input.today), overdue: isOverdue(t, input.today) };
    const host = notices
      .filter((n) => taskOf(n.notice) === id)
      .sort((a, b) => Number(!!a.notice.readAt) - Number(!!b.notice.readAt) || HOST[a.kind] - HOST[b.kind] || b.notice.createdAt - a.notice.createdAt)[0];
    if (host) host.due = d;
    else items.push({ type: "task", key: `t:${t.id}`, task: t, due: d });
  }
  items.push(...notices);
  const at = (i: NeedItem) => (i.type === "notice" ? i.notice.createdAt : 0);
  const dueOf = (i: NeedItem) => (i.type === "approvals" || i.type === "unread" ? undefined : i.due);
  items.sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r) return r;
    const da = dueOf(a), db = dueOf(b);
    if (da && db && (rank(a) === 1 || rank(a) === 4)) return da.date.localeCompare(db.date);
    return at(b) - at(a);
  });
  return { items, waiting: needCounts(items).all };
}

const filterOf = (i: NeedItem): NeedFilter | null => (i.type === "approvals" || i.type === "unread" ? null : i.type === "task" ? "task" : i.kind);

/** The chips worth showing: All, and each kind that has a row. With one kind only, no chips at all. */
export function needFilters(items: readonly NeedItem[]): NeedFilter[] {
  const present = new Set(items.map(filterOf).filter((f): f is NeedFilter => !!f));
  return present.size < 2 ? [] : NEED_FILTERS.filter((f) => f === "all" || present.has(f));
}

/** Rows still waiting, per chip. "All" counts everything that waits, so one line for five approvals is five. */
export function needCounts(items: readonly NeedItem[]): Record<NeedFilter, number> {
  const c: Record<NeedFilter, number> = { all: 0, mention: 0, handoff: 0, review: 0, work: 0, task: 0 };
  for (const i of items) {
    if (!isWaiting(i)) continue;
    c.all += things(i);
    const f = filterOf(i);
    if (f) c[f]++;
  }
  return c;
}

export const applyNeedFilter = (items: readonly NeedItem[], f: NeedFilter): NeedItem[] =>
  f === "all" ? [...items] : items.filter((i) => filterOf(i) === f);
