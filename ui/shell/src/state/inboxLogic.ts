// The shell inbox and presence, as pure functions (no signals, no fetch): what the top-bar button counts, how rows are
// worded, grouped, de-duplicated and ordered, what a row opens, and who counts as online. `inbox.ts` feeds these.
// The rows are the Portal's own (`GET /orgs/{org}/notifications`); nothing here invents a notification type.

import { notificationWords, type Context, type ContextsTree, type OrgNotification } from "@mini/types";

export const TEAMBOARD_APP = "dev.mini.teamboard";
export const PORTAL_APP = "dev.mini.portal";

/** A notification with the account and organisation it came from (the inbox may read several). */
export interface InboxItem {
  key: string;
  account: string;
  org: string;
  orgName: string;
  note: OrgNotification;
}

export interface InboxView {
  item: InboxItem;
  who: string;
  what: string;
  title: string;
  where: string;
  when: string;
  unread: boolean;
  /** The sentence a screen reader gets for the row. */
  label: string;
  openLabel: string;
}

export interface InboxGroup { id: "new" | "earlier"; label: string; items: InboxView[] }

const bare = (id: string | null | undefined): string => (id ? id.slice(id.lastIndexOf("/") + 1) : "");

export const itemKey = (account: string, org: string, id: string): string => `${account}\u0000${org}\u0000${id}`;

export function toItems(account: string, org: string, orgName: string, notes: readonly OrgNotification[]): InboxItem[] {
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

export const unreadCount = (items: readonly InboxItem[]): number => items.reduce((n, it) => n + (it.note.readAt === null ? 1 : 0), 0);

/** "Inbox", "Inbox, 3 unread" — the button's accessible name. */
export const inboxLabel = (unread: number): string => (unread > 0 ? `Inbox, ${unread} unread` : "Inbox");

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
  const d = Math.round(h / 24);
  if (d === 1) return "Yesterday";
  if (d < 7) return `${d} days ago`;
  return new Date(at).toISOString().slice(0, 10);
}

/** Where it happened, from the connected tree: "Project X in Workspace Y", "Workspace Y", or the organisation's name. */
export function placeText(tree: ContextsTree | null, item: InboxItem): string {
  const { workspaceId, projectId } = item.note;
  const org = tree?.accounts.find((a) => a.id === item.account)?.orgs.find((o) => o.id === item.org || bare(o.id) === bare(item.org));
  const ws = workspaceId ? org?.workspaces.find((w) => bare(w.id) === bare(workspaceId)) : undefined;
  const wsName = ws?.name ?? null;
  const project = projectId ? ws?.projects.find((p) => bare(p.id) === bare(projectId)) : undefined;
  if (project && wsName) return `${project.name} in ${wsName}`;
  if (wsName) return wsName;
  return item.orgName;
}

export function view(tree: ContextsTree | null, item: InboxItem, now: number): InboxView {
  const n = item.note;
  const { who, action } = notificationWords(n);
  const title = n.title?.trim() || (n.kind === "message" ? "a message" : "a task");
  const where = placeText(tree, item);
  const when = whenText(n.createdAt, now);
  const unread = n.readAt === null;
  return {
    item, who, what: action, title, where, when, unread,
    label: `${unread ? "Unread. " : ""}${who} ${action} ${title}. ${where}. ${when}.`,
    openLabel: n.kind === "message" ? "Open in Portal" : "Open in Team Board",
  };
}

/** Unread rows first (“New”), then the rest (“Earlier”); each newest first. An empty group is left out. */
export function group(tree: ContextsTree | null, items: readonly InboxItem[], now: number): InboxGroup[] {
  const sorted = [...items].sort(newestFirst).map((it) => view(tree, it, now));
  const fresh = sorted.filter((v) => v.unread);
  const earlier = sorted.filter((v) => !v.unread);
  return [
    ...(fresh.length ? [{ id: "new" as const, label: "New", items: fresh }] : []),
    ...(earlier.length ? [{ id: "earlier" as const, label: "Earlier", items: earlier }] : []),
  ];
}

/** The rows in the order they are drawn (what arrow keys walk). */
export const flatten = (groups: readonly InboxGroup[]): InboxView[] => groups.flatMap((g) => g.items);

/** Where a row opens: Team Board for task rows (the task's sheet), Portal's Messages for a mention in a message. */
export interface OpenTarget { appId: string; viewId: string; params: Record<string, unknown>; context?: Context }

export function targetOf(item: InboxItem): OpenTarget {
  const n = item.note;
  if (n.kind === "message") return { appId: PORTAL_APP, viewId: "main", params: { section: "messages", conversation: n.conversationId, message: n.messageId } };
  const ws = bare(n.workspaceId);
  const project = bare(n.projectId);
  const context: Context | undefined = ws
    ? { account: item.account, org: bare(item.org), workspace: item.account ? `${item.account}/${ws}` : ws, ...(project ? { project } : {}) }
    : undefined;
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
export function arrivalSentence(tree: ContextsTree | null, fresh: readonly InboxItem[], now: number): string {
  if (!fresh.length) return "";
  const v = view(tree, fresh[0], now);
  const head = `${v.who} ${v.what} ${v.title}.`;
  return fresh.length === 1 ? head : `${head} ${fresh.length - 1} more in your inbox.`;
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
  data?: { session?: unknown; bye?: unknown; peer?: { id?: unknown; name?: unknown } };
}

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
  next.set(key, { id, name: str(ev.data?.peer?.name).trim() || "A teammate", seenAt: now, scope: key, account, org, workspace, project });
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
