// Portal home's "Needs you" (PTL-01): ONE list of what waits on this person, merged from records Home already reads —
// their tasks (`GET /orgs/{o}/tasks?assignee=me`), their inbox rows (`GET /orgs/{o}/notifications`), the approvals
// count (only for someone who may open Approvals) and the document reviews that wait for them (docNeeds.ts). Pure: the
// section renders each item and turns it into navigation.
//
// The same thing is listed once:
//   * a notice the portal sent twice (same id, same message, same comment, or the same kind of notice about one task)
//     is one row, the newest unread one; the others are marked read with it (`also`);
//   * a hand-over note and the "assigned you" that came with it are one row: the assignment, which shows the note's words;
//   * a reminder ("Still waiting for your look.") and what it reminds of are one row: the ask, which says when they were reminded.
//     Answering the ask reads both, and a reminder about an ask that was only read brings the ask back;
//   * "Is this what you needed?" and the "Finished" note about the same task are one row, the newest: the answer goes on the task;
//   * unread direct messages are one row for each conversation; a mention in one of them has its own row, which then says how
//     many more are unread there;
//   * a task that is due AND has a notice about it is one row: the notice (it carries the actions), with the due date on it.
import { isHandoverNote, outcomeNote, remindNote, requestNote, type WaitsFor } from "@mini/briefs/handover";
import { isOwnNotice, type Address, type Conversation, type OrgNotification } from "@mini/types";
import { unreadOf } from "@mini/sdk/conversations";
import { FILTER_LABEL, INBOX_FILTERS, inboxKind, type InboxFilter, type InboxKind } from "./inboxFilter";
import { dueText, isDueSoon, isMine, isOverdue } from "./projects";
import { fitTask } from "./noticeLink";
import type { DocNeed } from "./docNeeds";
import type { RunHandoff } from "./runHandoffs";
import type { OrgTask } from "./types";
import type { TalkRow } from "./unreadTalk";
import { bare } from "./util";

export interface NeedDue { date: string; text: string; overdue: boolean }
export type NeedItem =
  | { type: "approvals"; key: string; count: number }
  | { type: "unread"; key: string; unread: UnreadMessages }
  | { type: "task"; key: string; task: OrgTask; due: NeedDue }
  | { type: "talk"; key: string; talk: TalkRow }
  /** A shared document whose review waits for this person. */
  | { type: "doc"; key: string; doc: DocNeed; due?: NeedDue }
  /** A run a teammate offers, or (`answered`) the answer to one this person offered. */
  | { type: "offer"; key: string; offer: RunHandoff; answered: boolean }
  | { type: "notice"; key: string; notice: OrgNotification; kind: InboxKind; /** Unread copies of the same notice, marked read with it. */ also: string[]; due?: NeedDue; /** Other unread messages in the same direct messages. */ more?: number; /** When they were last reminded of it. */ remindedAt?: number; /** The finished task this person asked for, and the message that asks whether it is what they needed. */ fit?: { task: string; ask: string } };

export interface NeedsInput {
  tasks: readonly OrgTask[];
  meId: string;
  today: string;
  /** The inbox rows, read and unread. Read rows stay listed, last. */
  notifications: readonly OrgNotification[];
  /** Approvals waiting; `undefined` for someone who may not open Approvals. */
  approvals?: number | undefined;
  /** Direct message conversations with something unread. */
  talks?: readonly TalkRow[] | undefined;
  /** Agent runs offered to this person, and the answers to those they offered. */
  offers?: { waiting: readonly RunHandoff[]; answered: readonly RunHandoff[] } | undefined;
  /** Reviews of shared documents that wait for this person. */
  docs?: readonly DocNeed[] | undefined;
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

export type NeedFilter = InboxFilter | "task" | "talk";
export const NEED_FILTERS: readonly NeedFilter[] = [...INBOX_FILTERS, "talk", "task"];
export const NEED_FILTER_LABEL: Record<NeedFilter, string> = { ...FILTER_LABEL, talk: "Messages", task: "Tasks due" };

/** A task of this person that is overdue or due this week: it is listed in Needs you, so Your work does not repeat it. */
export const isNeededTask = (t: OrgTask, meId: string, today: string): boolean =>
  isMine(t, meId) && (isOverdue(t, today) || isDueSoon(t, today));

const taskOf = (n: OrgNotification): string | null => ("taskId" in n && n.taskId ? bare(n.taskId) : null);

/** What makes two inbox rows the same notice. Plan notices are only ever the same by id: each stage has its own preview. */
function sameAs(n: OrgNotification): string {
  switch (n.kind) {
    // A reminder, and a message that did not go, are rows of their own beside what others wrote there.
    case "message": return isOwnNotice(n) ? `own:${n.id}` : `m:${n.conversationId}:${n.messageId}`;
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

/** Is this row what a reminder of that kind, written at `at`, is about? */
function asksFor(about: WaitsFor, n: OrgNotification, meId: string, at: number): boolean {
  if (n.createdAt > at) return false;
  if (about === "decision") return n.kind === "review_requested";
  if (about === "answer") return n.kind === "task_assigned" || (n.kind === "task" && isHandoverNote(n.body));
  return n.kind === "task" && requestNote(n.body, bare(meId))?.asks === "review";
}

/** Reminders join what they remind of; without that row, they are one row for each thing, the newest. */
function joinReminders(list: Notice[], meId: string): Notice[] {
  const remindOf = (n: Notice) => { const r = n.notice.kind === "task" ? remindNote(n.notice.body) : undefined; return r?.to === bare(meId) ? r.about : undefined; };
  const rows = list.filter((n) => !remindOf(n));
  for (const n of list.filter(remindOf).sort((a, b) => b.notice.createdAt - a.notice.createdAt)) {
    const about = remindOf(n), task = taskOf(n.notice), at = n.notice.createdAt;
    if (!about) continue;
    const ask = rows.filter((r) => taskOf(r.notice) === task && asksFor(about, r.notice, meId, at)).sort((a, b) => b.notice.createdAt - a.notice.createdAt)[0];
    const row = ask ?? rows.find((r) => taskOf(r.notice) === task && remindOf(r) === about);
    if (!row) { rows.push(n); continue; }
    if (ask) row.remindedAt = Math.max(at, row.remindedAt ?? 0);
    if (n.notice.readAt) continue;
    row.also.push(n.notice.id, ...n.also);
    if (row.notice.readAt) row.notice = { ...row.notice, readAt: null };
  }
  return rows;
}

/**
 * Board asks whoever wanted a task whether it is what they needed, in a message, and whoever finished it may have written what was done
 * on the task: one row for a task, the newest of them. It keeps the key of the message when the note comes after it.
 */
function joinFits(list: Notice[], meId: string): Notice[] {
  const me = bare(meId), asks = new Map<string, Notice[]>(), gone = new Set<Notice>();
  for (const n of list) { const task = fitTask(n.notice, me); if (task) asks.set(task, [...(asks.get(task) ?? []), n]); }
  const newest = (a: Notice, b: Notice) => b.notice.createdAt - a.notice.createdAt;
  for (const [task, rows] of asks) {
    const told = list.filter((n) => n.notice.kind === "task" && taskOf(n.notice) === task && outcomeNote(n.notice.body, me)?.came === "finished");
    const [row, ...older] = [...rows, ...told].sort(newest), ask = [...rows].sort(newest)[0];
    if (!row || !ask) continue;
    for (const n of older) {
      // A note of an earlier round that was read is history.
      if (n.notice.readAt && !rows.includes(n)) continue;
      gone.add(n);
      if (n.notice.readAt) continue;
      row.also.push(n.notice.id, ...n.also);
      if (row.notice.readAt) row.notice = { ...row.notice, readAt: null };
    }
    row.key = ask.key;
    row.fit = { task, ask: ask.notice.id };
  }
  return list.filter((n) => !gone.has(n));
}

/** Unread direct messages: a conversation with an unread mention is told by that mention's row, the newest when there are several. */
function joinTalks(list: Notice[], talks: readonly TalkRow[]): NeedItem[] {
  return talks.flatMap((talk): NeedItem[] => {
    const said = list.filter((n) => n.notice.kind === "message" && !isOwnNotice(n.notice) && !n.notice.readAt && n.notice.conversationId === talk.id)
      .sort((a, b) => b.notice.createdAt - a.notice.createdAt);
    if (!said[0]) return [{ type: "talk", key: `d:${talk.id}`, talk }];
    said[0].more = Math.max(0, talk.count - said.length);
    return [];
  });
}

// Which notice a due task joins when several are about it: a review someone waits on, then the hand-off, a mention, bot work.
const HOST: Record<InboxKind, number> = { review: 0, handoff: 1, mention: 2, work: 3 };

/** 0 approvals · 1 overdue · 2 unread reviews, document reviews and offered runs · 3 other unread · 4 due this week · 5 already read. */
function rank(i: NeedItem): number {
  if (i.type === "approvals") return 0;
  if (i.type === "offer") return i.answered ? 3 : 2;
  if (i.type === "talk") return 3;
  if (i.type === "unread") return 3;
  if (i.due?.overdue) return 1;
  if (i.type === "doc") return 2;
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
  const notices = joinFits(joinReminders(joinHandovers(uniqueNotices(input.notifications)), input.meId), input.meId);
  const items: NeedItem[] = [];
  if (input.approvals && input.approvals > 0) items.push({ type: "approvals", key: "approvals", count: input.approvals });
  // A mention is a row of its own, so its conversation is not counted a second time.
  const told = new Set(input.notifications.flatMap((n) => (n.kind === "message" && !n.readAt && !isOwnNotice(n) ? [n.conversationId] : [])));
  // Direct messages say who wrote (`talks`); channels and mail are one row together.
  for (const t of input.talks ?? []) told.add(t.id);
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
  items.push(...joinTalks(notices, input.talks ?? []), ...notices);
  for (const offer of input.offers?.waiting ?? []) items.push({ type: "offer", key: `h:${offer.id}`, offer, answered: false });
  for (const offer of input.offers?.answered ?? []) items.push({ type: "offer", key: `h:${offer.id}`, offer, answered: true });
  for (const doc of input.docs ?? []) items.push({ type: "doc", key: `r:${doc.id}:${doc.revision}`, doc, ...(doc.day ? { due: { date: doc.day, text: dueText(doc.day, input.today), overdue: doc.day < input.today } } : {}) });
  const at = (i: NeedItem) => (i.type === "notice" ? i.remindedAt ?? i.notice.createdAt : i.type === "talk" ? i.talk.at : i.type === "doc" ? i.doc.at
    : i.type === "offer" ? (i.answered ? i.offer.decidedAt : i.offer.createdAt) ?? 0 : 0);
  const dueOf = (i: NeedItem) => (i.type === "task" || i.type === "notice" || i.type === "doc" ? i.due : undefined);
  items.sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r) return r;
    const da = dueOf(a), db = dueOf(b);
    if (da && db && (rank(a) === 1 || rank(a) === 4)) return da.date.localeCompare(db.date);
    return at(b) - at(a);
  });
  return { items, waiting: needCounts(items).all };
}

const filterOf = (i: NeedItem): NeedFilter | null => (i.type === "notice" ? i.kind : i.type === "task" || i.type === "talk" ? i.type
  : i.type === "doc" ? "review" : i.type === "offer" && !i.answered ? "handoff" : null);

/** The chips worth showing: All, and each kind that has a row. With one kind only, no chips at all. */
export function needFilters(items: readonly NeedItem[]): NeedFilter[] {
  const present = new Set(items.map(filterOf).filter((f): f is NeedFilter => !!f));
  return present.size < 2 ? [] : NEED_FILTERS.filter((f) => f === "all" || present.has(f));
}

/** Rows still waiting, per chip. "All" counts everything that waits, so one line for five approvals is five. */
export function needCounts(items: readonly NeedItem[]): Record<NeedFilter, number> {
  const c: Record<NeedFilter, number> = { all: 0, mention: 0, handoff: 0, review: 0, work: 0, task: 0, talk: 0 };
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
