// The shell inbox and presence, as pure functions (no signals, no fetch): what the top-bar button counts, how rows are
// worded, grouped, de-duplicated and ordered, what a row opens, and who counts as online. `inbox.ts` feeds these.
// The rows are the Portal's own (`GET /orgs/{org}/notifications`); nothing here invents a notification type.

import * as MINI from "@mini/types/appIds";
import { addressParts, appNotificationWords, isAppNotification, isKeepingNotification, isOwnNotice, isThanks, notificationWords, type AppKeepingNotification, type AppNotification, type Context, type ContextsTree, type OrgNotification } from "@mini/types";
import { conversationPhrase, parseDiscussionTitle } from "@mini/types/itemDiscussion";
import type { ItemLink } from "@mini/types/itemLink";
import { askedOf, asksHowOf, handedOver, isQuestion, linkedIn, outcomeOf, requestIn, saidIn, taskIn, type Asked, type Outcome } from "./inboxAnswerLogic";
import { dueWords } from "./crossSources";

export const TEAMBOARD_APP = MINI.teamboard;
export const PORTAL_APP = MINI.portal;
export const CANVAS_APP = MINI.canvas;
export const BUILDER_APP = MINI.builder;

/** A notification with the account and organisation it came from (the inbox may read several). */
export interface InboxItem {
  key: string;
  account: string;
  org: string;
  orgName: string;
  note: InboxNote;
  /** The place whose shared apps this is one of, when so many came from it that they make one row (`packShares`). */
  pack?: string;
}

/**
 * On a row made on this computer: what a teammate did in a made app, for somebody who asked for everything it has (inboxAppsLogic.ts) or
 * for what is new on one record (recordFollowLogic.ts).
 * The Portal does not know the row: it is marked read here, and there is nothing to answer.
 */
export interface MadeRow {
  app: string;
  what: "said" | "added" | "changed" | "removed" | "back";
  /** The record, as one of the team's items. Left out for several said at once. */
  key?: string;
  /** What it is about, in words: "Acme in Leads", "12 leads in Leads". */
  name: string;
}
/** What the Portal tells this person about: tasks and messages, apps people share, and announcements. `made` is never the Portal's. */
export type InboxNote = (OrgNotification & { made?: MadeRow }) | AppNotification;
export const madeOf = (n: InboxNote | OrgNotification): MadeRow | undefined => ("made" in n ? n.made : undefined);

/**
 * One row of the inbox: the work (a task, or a conversation) that one or more notifications are about. `item` is the one
 * the row words and opens (what waits on the reader, else the newest unread, else the newest); `keys` are all of them, which open and "mark read" clear.
 */
export interface InboxView {
  /** The work's key (`workKey`): stable while the row's notifications come and go. */
  id: string;
  item: InboxItem;
  keys: string[];
  /** Something unread here waits on the reader: a task or an item given to them, a review, a yes. */
  yours: boolean;
  /** How many notifications are about this work, and how many of them are unread. */
  count: number;
  unreadCount: number;
  who: string;
  /** `who`, with the agent that did it for them: "Ben via Claude". */
  by: string;
  what: string;
  title: string;
  /** What they wrote, for a mention or a hand-over. */
  said?: string | undefined;
  /** What somebody else wrote to the reader about the same work and is still unread, a question before the rest: the row is worded by what was given to them. */
  also?: { who: string; words: string } | undefined;
  where: string;
  /** `where` as the row shows it: without what the reader can see from where they are. */
  away: string;
  /** The date of a task that waits on the reader, in words, and whether it is past. */
  due?: { day: string; words: string; late: boolean } | undefined;
  when: string;
  unread: boolean;
  /** The sentence a screen reader gets for the row. */
  label: string;
  openLabel: string;
}

export interface InboxGroup { id: "yours" | "new" | "earlier"; label: string; items: InboxView[] }

/** An id without the account the host puts in front of it. */
export const bare = (id: string | null | undefined): string => (id ? id.slice(id.lastIndexOf("/") + 1) : "");

export const itemKey = (account: string, org: string, id: string): string => `${account}\u0000${org}\u0000${id}`;

/** About the reader's own list, or a thanks to them: each is work of its own. */
const own = (n: InboxNote): boolean => isOwnNotice(n) || isThanks(n);
/** A row that is said as it is: what its words may ask or hand over was not said to the reader there. */
const plain = (n: InboxNote): boolean => own(n) || !!madeOf(n);

/**
 * The work a notification is about, within its account and organisation: the task (its assignment, its review request,
 * mentions in its comments, its bot work and what Board says of it to who follows it), the conversation (mentions in its messages), the app (shared, asked about, answered), or the announcement. Rows group by it.
 */
export function workKey(item: InboxItem): string {
  const n = item.note;
  return `${item.account}\u0000${item.org}\u0000${n.kind === "time_away" ? `away:${n.id}` : n.kind === "project_share" ? `share:${n.id}` : n.kind === "announcement" ? `announcement:${n.announcementId}` : isAppNotification(n) ? (item.pack && n.kind === "app_shared" ? `apps:${item.pack}` : `app:${n.kind}:${n.packageId}`) : n.kind === "message" ? (own(n) ? `own:${n.id}` : taskIn(n) ? `task:${taskIn(n)}` : `conversation:${n.conversationId}`) : `task:${n.taskId}`}`;
}

/** From this many on, the apps people shared with one place are one row: thirty shares are one piece of news, and what waits on the reader stood under them. */
export const PACK_FROM = 4;
/** `items` with those shares marked, so that they are counted, read, snoozed and opened as one (`workKey`). Read ones count too: a row then doesn't fall apart once it is read. */
export function packShares(items: readonly InboxItem[]): InboxItem[] {
  const place = (i: InboxItem) => (i.note.kind === "app_shared" ? [i.account, i.org, bare(i.note.workspaceId), bare(i.note.projectId)].join("/") : null), many = new Map<string, Set<string>>();
  for (const i of items) { const p = place(i); if (p && isAppNotification(i.note) && "packageId" in i.note) many.set(p, (many.get(p) ?? new Set()).add(i.note.packageId)); }
  return items.map((i) => {
    const p = place(i), pack = p && (many.get(p)?.size ?? 0) >= PACK_FROM ? p : undefined;
    if (i.pack === pack) return i;
    const { pack: _was, ...rest } = i;
    return pack ? { ...rest, pack } : rest;
  });
}
/** What was done and to what, as one read sentence: "gave you Plan the launch", "shared an app with you: Team lunch". */
export const didTo = (what: string, title: string): string => `${what}${what.endsWith("with you") ? ":" : ""} ${title}`;
/** What a row of several shared apps says: who shared them, how many, and the newest by name. Null while there is one to tell of. */
function packWords(rows: readonly InboxItem[]): { by: string; what: string; title: string } | null {
  const apps = new Map(rows.flatMap((i) => (i.pack && isAppNotification(i.note) && "packageId" in i.note ? [[i.note.packageId, noteTitle(i)] as const] : []))), n = apps.size;
  if (n < 2) return null;
  const names = [...apps.values()], [first, ...rest] = [...new Set(rows.map((i) => i.note.sender))];
  return {
    by: rest.length > 1 ? `${first} and ${rest.length} others` : [first, ...rest].join(" and "),
    what: `shared ${n} apps with you`, title: n > 3 ? `${names.slice(0, 2).join(", ")} and ${n - 2} more` : `${names.slice(0, -1).join(", ")} and ${names[n - 1]}`,
  };
}

/** A mention in a Canvas room's chat: the channel Canvas keeps for the room (`canvas:<room>`, apps/canvas/src/chat.ts). */
export const isCanvasChat = (n: InboxNote): boolean => n.kind === "message" && typeof n.title === "string" && n.title.startsWith("canvas:");

/** A mention in the discussion of an item (`comments:<app>:<key>`, @mini/types/itemDiscussion), which its app can open. */
const discussed = (n: InboxNote) => (n.kind === "message" ? parseDiscussionTitle(n.title) : null);
export const isDiscussion = (n: InboxNote): boolean => { const d = discussed(n); return !!d && d.appId !== "core"; };

/** The item a message leads to: the place its last line links to, when that is in a team and its app is here. Null opens the conversation. */
export function leadsTo(n: InboxNote, words?: NoteWords): ItemLink | null {
  if (n.kind !== "message" || isDiscussion(n) || isCanvasChat(n)) return null;
  const link = linkedIn(n)?.link;
  return link?.workspace && words?.app(link.app) ? link : null;
}

/** Whether a notification waits on this person: it is given to them, so it comes first and no mute keeps it back. */
export function waitsOnMe(n: InboxNote, me: string | undefined): boolean {
  if (madeOf(n)) return false;
  if (isAppNotification(n)) return n.kind === "time_away" || n.kind === "project_share" || (n.kind === "announcement" ? n.confirm : n.kind === "app_review" || n.kind === "app_offer" || n.kind === "app_alone");
  switch (n.kind) {
    case "message": case "task": return isOwnNotice(n) || (!isThanks(n) && (handedOver(n, me) !== null || ["returned", "stuck"].includes(outcomeOf(n, me)?.came ?? "") || askedOf(n, me) !== null || asksHowOf(n, me)));
    case "task_assigned": return addressParts(n.assignee)?.kind !== "bot"; // their bot's task is the bot's to do
    case "task_work": return n.state === "waiting_owner";
    case "assigned_plan_revision_decided": case "assigned_plan_successor_decided": return false; // an answer they waited for
    default: return true;
  }
}

/** Good news that asks for nothing: a teammate has what this person handed them. */
const quiet = (n: InboxNote, me: string | undefined): boolean => !isAppNotification(n) && outcomeOf(n, me)?.came === "taken";
/** Quiet news arrives as read: it is in the list under Earlier, and is not counted, said aloud or part of a catch-up. */
export const hush = (items: readonly InboxItem[], me: string | undefined): InboxItem[] =>
  items.map((it) => (it.note.readAt === null && quiet(it.note, me) ? { ...it, note: { ...it.note, readAt: it.note.createdAt } } : it));

/** What this Mini knows that the notification does not say: an app's own name, and the name of the item a discussion is about. */
export interface NoteWords {
  app(appId: string): string | undefined;
  item(it: InboxItem): string | undefined;
  /** The reader's own id on an account: what was handed to them, and "you" for their name in what somebody wrote. */
  me?(account: string): string | undefined;
  /** The agent that handed the item over for a teammate, as the island's entry names it. */
  via?(it: InboxItem): string | undefined;
  /** How far an answer to a notification got: a row being answered keeps the words it answers when newer ones arrive. */
  answer?(key: string): "open" | "done" | undefined;
}

/** "Jan 5", "Jan 5 to Jan 9": the days of a row about time away. */
function daysText(from: string, until: string): string {
  const say = (d: string) => (isDay(d) ? new Date(`${d}T12:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : d);
  return from === until ? say(from) : `${say(from)} to ${say(until)}`;
}

/** What a row is about, as people say it. A channel Mini keeps for an item or a canvas is never shown by its own title. */
export function noteTitle(it: InboxItem, words?: NoteWords): string {
  const n = it.note, made = madeOf(n);
  if (made) return made.name;
  const kept = n.kind === "message" ? words?.item(it)?.trim() || conversationPhrase(n.title, words?.app) : null;
  if (n.kind === "time_away") return daysText(n.from, n.until);
  return kept || n.title?.trim() || (isAppNotification(n) ? "an app" : n.kind === "message" ? (n.why === "unsent" || n.why === "thanks" ? "a conversation" : "a message") : "a task");
}

export function toItems(account: string, org: string, orgName: string, notes: readonly InboxNote[]): InboxItem[] {
  return notes.filter((n) => n && typeof n.id === "string" && n.id).map((note) => ({ key: itemKey(account, org, note.id), account, org, orgName, note }));
}

/** Newest first; an unread row stays above every read one only inside its group (see `group`). */
const newestFirst = (a: InboxItem, b: InboxItem) => b.note.createdAt - a.note.createdAt || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/**
 * Merge a fresh read of one organisation into the rows we have: its old rows are replaced, other organisations' rows are
 * kept, duplicates (same account, organisation and id) collapse to one, and a row we marked read stays read even if a
 * slow answer still says unread.
 */
export function mergeOrg(current: readonly InboxItem[], account: string, org: string, incoming: readonly InboxItem[], locallyRead: ReadonlySet<string> = new Set()): InboxItem[] {
  const out = new Map<string, InboxItem>();
  for (const it of current) if (!(it.account === account && it.org === org)) out.set(it.key, it);
  for (const it of incoming) {
    const note = locallyRead.has(it.key) && it.note.readAt === null ? { ...it.note, readAt: it.note.createdAt } : it.note;
    out.set(it.key, { ...it, note });
  }
  return [...out.values()].sort(newestFirst);
}

export function markRead(items: readonly InboxItem[], key: string, at: number): InboxItem[] {
  return items.map((it) => (it.key === key && it.note.readAt === null ? { ...it, note: { ...it.note, readAt: at } } : it));
}

/** Every notification about the same work as `key` (itself included), or none when `key` is not there. */
export function sameWork(items: readonly InboxItem[], key: string): InboxItem[] {
  const it = items.find((i) => i.key === key);
  if (!it) return [];
  const w = workKey(it);
  return items.filter((i) => workKey(i) === w);
}

/** What the badge counts: pieces of work with something unread, so three mentions in one thread count once. */
export const unreadCount = (items: readonly InboxItem[]): number => new Set(items.filter((it) => it.note.readAt === null).map(workKey)).size;

/** "Inbox", "Inbox, 3 unread" — the button's accessible name; "3 waiting on you" where the bell counts only that. */
export const inboxLabel = (unread: number, waiting = false): string => (unread > 0 ? `Inbox, ${unread} ${waiting ? "waiting on you" : "unread"}` : "Inbox");

/** The count shown on the badge: `99+` past 99, nothing at 0. */
export const badgeText = (unread: number): string => (unread <= 0 ? "" : unread > 99 ? "99+" : String(unread));

/** How long ago, in words ("just now", "5 min ago", "3 h ago", "Yesterday", or a date). */
export function whenText(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  // By the calendar, not by 24 hours: on Thursday morning, Tuesday night is two days ago and not yesterday.
  const day = new Date(at), today = new Date(now), midnight = (t: Date) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  const d = Math.max(1, Math.round((midnight(today) - midnight(day)) / 86_400_000));
  if (d === 1) return "Yesterday";
  if (d < 7) return `${d} days ago`;
  return day.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(day.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) });
}

/** A time as its day here, `YYYY-MM-DD`, as a task's date is written. */
export const dayOf = (at: number): string => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
export const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v);

/** Where it happened, from the connected tree: "Project X in Workspace Y", "Workspace Y", or the organisation's name. */
export const placeText = (tree: ContextsTree | null, item: InboxItem): string => placeNames(tree, item).words;
function placeNames(tree: ContextsTree | null, item: InboxItem): { words: string; project?: string } {
  const { workspaceId, projectId } = item.note;
  const org = tree?.accounts.find((a) => a.id === item.account)?.orgs.find((o) => o.id === item.org || bare(o.id) === bare(item.org));
  const ws = workspaceId ? org?.workspaces.find((w) => bare(w.id) === bare(workspaceId)) : undefined;
  const wsName = ws?.name ?? null;
  const project = projectId ? ws?.projects.find((p) => bare(p.id) === bare(projectId)) : undefined;
  if (project && wsName) return { words: `${project.name} in ${wsName}`, project: project.name };
  return { words: wsName ?? item.orgName };
}

/** A place as the ids it is made of, `null` where it is the team's or the workspace's own. */
export interface PlaceIds { account?: string | null | undefined; org?: string | null | undefined; workspace?: string | null | undefined; project?: string | null | undefined }
/**
 * What of a place a row still has to say to someone who is at `at`: nothing of the place they are in, a project's own name in their
 * workspace, and `words` in full from anywhere else.
 */
export function placeFrom(at: PlaceIds | undefined, to: PlaceIds, words: string, project?: string): string {
  const same = (k: keyof PlaceIds) => bare(at?.[k]) === bare(to[k]);
  if (!at?.account || !to.workspace || !same("account") || !same("org") || !same("workspace")) return words;
  return same("project") ? "" : to.project && project ? project : words;
}

/** An app nobody here can name is left out of the button's words. */
const openInApp = (appId: string, words?: NoteWords): string => { const name = words?.app(appId)?.trim(); return name ? `Open in ${name}` : "Open"; };
const KEEPING_OPENS: Record<AppKeepingNotification["kind"], string> = { app_offer: "Answer", app_passed: "See the app", app_declined: "Choose someone else", app_given: "See the app", app_alone: "Choose someone", app_retired: "See what changes" };
const openLabelOf = (n: InboxNote, words?: NoteWords): string => (madeOf(n) ? openInApp(madeOf(n)?.app ?? "", words) : isDiscussion(n) || leadsTo(n, words) ? openInApp(discussed(n)?.appId ?? leadsTo(n, words)?.app ?? "core", words) : n.kind === "time_away" ? (n.asks ? "Answer" : "Choose someone else") : n.kind === "project_share" ? "Answer" : n.kind === "announcement" ? (n.confirm ? "Read and confirm" : "Read it") : n.kind === "app_shared" ? "See the app" : n.kind === "app_review" ? "Answer" : n.kind === "app_decided" ? "Open Builder" : isKeepingNotification(n) ? KEEPING_OPENS[n.kind] : isCanvasChat(n) ? "Open in Canvas" : n.kind === "message" ? "Open in Portal" : "Open in Board");

/** How a row words the answer to a hand-over, before the title: "Ben has", "Ben gave back", "Ben took back", "Ben finished", "Ben said “Looks good” to". */
const CAME: Record<Outcome["came"], string> = { taken: "has", returned: "gave back", retaken: "took back", finished: "finished", looked: "said “Looks good” to", help: "can help with", track: "is on track with", slow: "has a new date for", stuck: "is stuck on" };
/** And what a teammate asks of the reader about a task: "Ana wants you to look at", "Ana wants back", "Ana sent back", and as a reminder "Ana is still waiting for your look at". */
const ASKS: Record<Asked["asks"], string> = { review: "wants you to look at", return: "wants back", change: "sent back", fit: "finished", look: "is still waiting for your look at", answer: "is still waiting for your answer on", decision: "is still waiting for your decision on" };

const ended = (words: string): string => (/[.!?…]$/.test(words) ? words : `${words}.`);
/** What the Board itself says of a task that moved. */
const isMove = (n: InboxNote): boolean => !isAppNotification(n) && !!taskIn(n) && /^(?:@\{[^{}]+\}: )?(?:Finished: moved|Moved) from /.test("body" in n ? n.body : "");
/** What a teammate did in an app the reader wants everything of, or to a record they asked to hear about: "Ana commented on Acme in Leads". */
const MADE: Record<MadeRow["what"], string> = { said: "commented on", added: "added", changed: "changed", removed: "removed", back: "put back" };

/** A row for the notifications about one piece of work (`all`, newest first, at least one). */
export function view(tree: ContextsTree | null, all: readonly InboxItem[], now: number, words?: NoteWords): InboxView {
  const answered = (how: "open" | "done") => all.find((i) => words?.answer?.(i.key) === how);
  const fresh = all.filter((i) => i.note.readAt === null);
  // What a teammate has, took back or finished since is with them: an older "gave back" or hand-over under it asks for nothing any more.
  // One who was stuck and says since that it is on track is not stuck any more; what else they asked still stands.
  const cameOf = (i: InboxItem) => (isAppNotification(i.note) || plain(i.note) ? undefined : outcomeOf(i.note, words?.me?.(i.account))?.came);
  const since = (...came: Outcome["came"][]) => Math.max(0, ...all.filter((i) => came.includes(cameOf(i) as Outcome["came"])).map((i) => i.note.createdAt));
  const settled = since("taken", "retaken", "finished"), going = since("track", "slow");
  // "Is this what you needed?" is asked because it is finished: that answers nothing. It goes when the task moves on.
  const fits = (i: InboxItem) => !isAppNotification(i.note) && !plain(i.note) && askedOf(i.note, words?.me?.(i.account))?.asks === "fit";
  const moved = Math.max(0, ...all.filter((i) => isMove(i.note)).map((i) => i.note.createdAt));
  const open = fresh.filter((i) => (fits(i) ? i.note.createdAt >= moved : i.note.createdAt >= settled) && !(cameOf(i) === "stuck" && i.note.createdAt < going));
  // A question waits too, as does a request to read something, though a mute still keeps it back; work that was given leads it, since it has answers of its own.
  const given = open.find((i) => waitsOnMe(i.note, words?.me?.(i.account))) ?? open.find((i) => !isAppNotification(i.note) && !plain(i.note) && (isQuestion(i.note) || requestIn(i.note) !== null));
  const item = answered("open") ?? given ?? fresh.find((i) => !madeOf(i.note)) ?? fresh[0] ?? answered("done") ?? all[0];
  const n = item.note;
  const me = words?.me?.(item.account);
  const made = madeOf(n), { who, action: did } = isAppNotification(n) ? appNotificationWords(n) : made ? { who: n.sender, action: MADE[made.what] } : notificationWords(n);
  const came = isAppNotification(n) || plain(n) ? undefined : outcomeOf(n, me)?.came;
  const asks = isAppNotification(n) || plain(n) ? undefined : askedOf(n, me)?.asks;
  const request = isAppNotification(n) || plain(n) ? null : requestIn(n);
  const action = request ? `asks you to ${request.to}` : came ? CAME[came] : asks ? ASKS[asks] : isAppNotification(n) || plain(n) ? did : handedOver(n, me) ? "handed you" : isQuestion(n) ? "asked you in" : did;
  const via = action === "handed you" ? words?.via?.(item)?.trim() : n.kind === "task_assigned" && typeof n.via === "string" ? n.via.trim() : undefined, by = via ? `${who} via ${via}` : who;
  // What was done, when they wrote it on the task, stands before the question.
  const wrote = asks === "fit" ? all.find((i) => cameOf(i) === "finished" && !isAppNotification(i.note) && outcomeOf(i.note, me)?.note) : undefined;
  const said = isAppNotification(n) ? undefined : [wrote && !isAppNotification(wrote.note) && saidIn(wrote.note, me)?.replace(/[\p{L}\p{N}”")]$/u, "$&."), saidIn(n, me)].filter(Boolean).join(" ") || undefined;
  const spoken = !given || !waitsOnMe(given.note, words?.me?.(given.account)) ? [] : open.filter((i) => i !== item && i !== wrote && !isAppNotification(i.note) && (i.note.kind === "message" || i.note.kind === "task") && !plain(i.note) && !cameOf(i) && !isMove(i.note) && !handedOver(i.note, words?.me?.(i.account)));
  const other = (spoken.find((i) => isQuestion(i.note as OrgNotification)) ?? spoken[0])?.note as OrgNotification | undefined, theirs = other && saidIn(other, me);
  // Two people changed one record: the row says what each did, a comment before a change.
  const next = made && !item.pack ? fresh.filter((i) => i !== item && madeOf(i.note) && !isAppNotification(i.note) && saidIn(i.note, me)) : [], beside = (next.find((i) => madeOf(i.note)?.what === "said") ?? next[0])?.note as OrgNotification | undefined;
  const also = other && theirs ? { who: notificationWords(other).who, words: theirs } : beside ? { who: beside.sender, words: saidIn(beside, me) ?? "" } : undefined;
  const pack = item.pack ? packWords(fresh.length ? fresh : all) : null;
  const title = pack?.title ?? request?.what ?? noteTitle(item, words);
  const place = placeNames(tree, item), where = place.words;
  const away = placeFrom(tree?.active, { account: item.account, org: item.org, workspace: n.workspaceId, project: n.projectId }, where, place.project);
  const when = whenText(n.createdAt, now);
  const unreadCount = fresh.length;
  const unread = unreadCount > 0;
  const day = given && !isAppNotification(n) && n.kind !== "message" && isDay(n.due) ? n.due : null;
  const due = day ? { day, words: dueWords(day, now), late: day < dayOf(now) } : undefined;
  const more = all.length > 1 ? ` ${all.length} updates${unreadCount > 1 ? `, ${unreadCount} unread` : ""}.` : "";
  return {
    id: workKey(item), item, keys: all.map((i) => i.key), yours: !!given, count: all.length, unreadCount,
    who, by: pack?.by ?? by, what: pack?.what ?? action, title, said, also, where, away, when, due, unread,
    label: `${unread ? "Unread. " : ""}${pack?.by ?? by} ${didTo(pack?.what ?? action, title)}. ${unread && said ? `${ended(said)} ` : ""}${also ? `${also.who}: ${ended(also.words)} ` : ""}${due ? `${due.words}. ` : ""}${where}. ${when}.${more}`,
    openLabel: pack ? "See the apps" : openLabelOf(n, words),
  };
}

/** What waits on the reader first (“Waiting on you”), then the other unread rows (“New”), then the rest (“Earlier”); each newest first, except that a task due today or before leads what waits. An empty group is left out. */
export function group(tree: ContextsTree | null, items: readonly InboxItem[], now: number, words?: NoteWords): InboxGroup[] {
  const byWork = new Map<string, InboxItem[]>();
  for (const it of [...items].sort(newestFirst)) {
    const w = workKey(it);
    const list = byWork.get(w);
    if (list) list.push(it); else byWork.set(w, [it]);
  }
  const sorted = [...byWork.values()].map((all) => view(tree, all, now, words)).sort((a, b) => newestFirst(a.item, b.item));
  const today = dayOf(now), pressing = (v: InboxView) => (v.due && v.due.day <= today ? v.due.day : "9");
  const yours = sorted.filter((v) => v.yours).sort((a, b) => (pressing(a) < pressing(b) ? -1 : pressing(a) > pressing(b) ? 1 : 0));
  const fresh = sorted.filter((v) => v.unread && !v.yours);
  const earlier = sorted.filter((v) => !v.unread);
  return [
    ...(yours.length ? [{ id: "yours" as const, label: "Waiting on you", items: yours }] : []),
    ...(fresh.length ? [{ id: "new" as const, label: "New", items: fresh }] : []),
    ...(earlier.length ? [{ id: "earlier" as const, label: "Earlier", items: earlier }] : []),
  ];
}

/** What is under "Waiting on you" of these, with everything else about the same work. */
export function waiting(items: readonly InboxItem[], words?: NoteWords): InboxItem[] {
  const keys = new Set(group(null, items, 0, words).filter((g) => g.id === "yours").flatMap((g) => g.items).flatMap((v) => v.keys));
  return items.filter((i) => keys.has(i.key));
}

/** The rows in the order they are drawn (what arrow keys walk). */
export const flatten = (groups: readonly InboxGroup[]): InboxView[] => groups.flatMap((g) => g.items);

/**
 * Where a row opens: Team Board for task rows (the task's sheet), Canvas with its chat open for a mention in a Canvas
 * room's chat, Portal's Messages for any other mention in a message. Never an app's landing screen. A mention in an item's
 * discussion opens the item with its discussion instead (`openDiscussed`); this answers for one that leads to no item.
 */
export interface OpenTarget { appId: string; viewId: string; params: Record<string, unknown>; context?: Context }

/** The workspace, and the project of it, that a row is about. */
export function contextOf({ account, org, note }: InboxItem): Context | undefined {
  const ws = bare(note.workspaceId), project = bare(note.projectId);
  return ws ? { account, org: bare(org), workspace: account ? `${account}/${ws}` : ws, ...(project ? { project } : {}) } : undefined;
}
export function targetOf(item: InboxItem): OpenTarget {
  const n = item.note;
  const ws = bare(n.workspaceId), project = bare(n.projectId), context = contextOf(item);
  if (n.kind === "time_away") return { appId: PORTAL_APP, viewId: "main", params: { section: "people", view: "away" } };
  if (n.kind === "project_share") return { appId: PORTAL_APP, viewId: "main", params: { section: "projects" } };
  if (n.kind === "announcement") return { appId: PORTAL_APP, viewId: "main", params: { section: "announcements", announcement: n.announcementId } };
  // The Library with the add window for this app open. An app asked about is answered in a window of its own (`openInboxItem`).
  if (isAppNotification(n)) return n.kind === "app_decided" ? { appId: BUILDER_APP, viewId: "main", params: {}, context }
    : { appId: "core", viewId: "library", params: { tab: "apps", add: n.packageId, from: n.sender }, context };
  if (isThanks(n)) return { appId: PORTAL_APP, viewId: "main", params: { section: "thanks", thanks: n.id } };
  if (n.kind === "message" && n.why === "unsent") return { appId: PORTAL_APP, viewId: "main", params: { section: "messages", waiting: "1" } };
  if (n.kind === "message" && isCanvasChat(n) && context) {
    return { appId: CANVAS_APP, viewId: "main", context, params: { chat: true, conversation: n.conversationId, message: n.messageId } };
  }
  if (n.kind === "message") return { appId: PORTAL_APP, viewId: "main", params: { section: "messages", conversation: n.conversationId, message: n.messageId } };
  return {
    appId: TEAMBOARD_APP, viewId: "main", context,
    params: { account: item.account, org: bare(item.org), workspace: ws, project: project || undefined, task: n.taskId },
  };
}

/** What arrived since `known` (keys already seen) and is still unread. `known === null` is the first load: nothing is new. */
export function arrivals(known: ReadonlySet<string> | null, items: readonly InboxItem[]): InboxItem[] {
  if (!known) return [];
  return items.filter((it) => it.note.readAt === null && !known.has(it.key)).sort(newestFirst);
}

/** One polite sentence for new rows: the newest in words, then how many more. */
export function arrivalSentence(tree: ContextsTree | null, fresh: readonly InboxItem[], now: number, words?: NoteWords): string {
  if (!fresh.length) return "";
  const v = view(tree, fresh[0].pack ? fresh.filter((i) => i.pack === fresh[0].pack).sort(newestFirst) : [fresh[0]], now, words);
  const head = `${v.by} ${didTo(v.what, v.title)}.`;
  // "more" counts other pieces of work, not repeated notifications about the same one
  const others = new Set(fresh.map(workKey)).size - 1;
  return others === 0 ? head : `${head} ${others} more in your inbox.`;
}

// ------------------------------------------------------------------ presence

/** A heartbeat is sent every 20 s (sdk/js collab); a peer unheard for two and a half of them has gone. */
export const PRESENCE_TTL_MS = 50_000;

export interface Teammate { id: string; name: string; seenAt: number }
/** Who was last heard where: `scope|userId` → teammate. */
export type PresenceBook = ReadonlyMap<string, Teammate & { scope: string; account: string; org: string; workspace: string; project: string }>;

/** The parts of a `portal.collab.presence` host event we read. */
export interface PresenceEvent {
  account?: unknown; orgId?: unknown; mine?: unknown;
  scope?: { kind?: unknown; workspaceId?: unknown; projectId?: unknown };
  /** `ago`: how long (ms) before this it was heard, for who was here already when this window or its host began to listen. */
  data?: { session?: unknown; bye?: unknown; ago?: unknown; peer?: { id?: unknown; name?: unknown } };
}

/** When a heartbeat was heard: now, or as long ago as it says. */
export const heardAt = (ev: PresenceEvent, now: number): number => {
  const ago = ev.data?.ago;
  return typeof ago === "number" && ago > 0 ? now - Math.min(ago, PRESENCE_TTL_MS) : now;
};

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Fold one presence event into the book. Our own heartbeats, malformed events and `bye` (which removes the person) are handled. */
export function applyPresence(book: PresenceBook, ev: PresenceEvent, now: number): PresenceBook {
  if (ev.mine === true) return book;
  const id = str(ev.data?.peer?.id);
  const account = str(ev.account);
  const org = bare(str(ev.orgId));
  if (!id || !account || !org) return book;
  const workspace = bare(str(ev.scope?.workspaceId));
  const project = bare(str(ev.scope?.projectId));
  const key = `${account}|${org}|${workspace}|${project}|${id}`;
  const next = new Map(book);
  if (ev.data?.bye === true) { next.delete(key); return next; }
  const seenAt = heardAt(ev, now);
  if ((book.get(key)?.seenAt ?? 0) > seenAt) return book;
  next.set(key, { id, name: str(ev.data?.peer?.name).trim() || "A teammate", seenAt, scope: key, account, org, workspace, project });
  return next;
}

export function pruneBook(book: PresenceBook, now: number): PresenceBook {
  let stale = false;
  for (const t of book.values()) if (now - t.seenAt > PRESENCE_TTL_MS) { stale = true; break; }
  if (!stale) return book;
  return new Map([...book].filter(([, t]) => now - t.seenAt <= PRESENCE_TTL_MS));
}

/**
 * Teammates heard from in the active team context: its organisation; narrowed to the active workspace when one is open, and
 * to the active project (or the workspace's own rooms) when a project is. One entry per person, by name.
 */
export function onlineIn(book: PresenceBook, active: Context | undefined, now: number): Teammate[] {
  if (!active?.account || !active.org) return [];
  const org = bare(active.org);
  const ws = bare(active.workspace);
  const project = bare(active.project);
  const people = new Map<string, Teammate>();
  for (const t of book.values()) {
    if (now - t.seenAt > PRESENCE_TTL_MS || t.account !== active.account || t.org !== org) continue;
    if (ws && t.workspace && t.workspace !== ws) continue;
    if (project && t.project && t.project !== project) continue;
    const seen = people.get(t.id);
    if (!seen || t.seenAt > seen.seenAt) people.set(t.id, { id: t.id, name: t.name, seenAt: t.seenAt });
  }
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

/** "3 teammates online: A, B, C" (long lists end with "and N more"). Empty for nobody. */
export function presenceLabel(people: readonly Teammate[], limit = 8): string {
  if (!people.length) return "";
  const names = people.slice(0, limit).map((p) => p.name);
  const rest = people.length - names.length;
  const list = rest > 0 ? `${names.join(", ")} and ${rest} more` : names.join(", ");
  return `${people.length} ${people.length === 1 ? "teammate" : "teammates"} online: ${list}`;
}
