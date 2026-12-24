// "What did the team do while I was away?" for an agent (docs/design/collaboration-framework.md, "For agents"): what teammates
// said, kept, handed over, settled and did to tasks in the workspace or project the person is in, since a time. Every line says
// where it comes from, so the agent can point to it and open more. Reads only: no channel is joined and no read mark moves.
//
// It is built from what the Portal keeps, and says what that cannot tell: a discussion the person never opened gives who wrote
// last and when, not the words, and who changed a task is known only while the Portal's change feed still holds it.
import type { WorkerCtx } from "@mini/sdk/worker";
import type { Names } from "@mini/sdk/conversations";
import { notificationWords, parseConversation, parseMessage, userAddress, type MailItem, type Message, type OrgNotification } from "@mini/types";
import { parseEntry, type DiscussionEntry } from "@mini/types/discussionIndex";
import { discussionTitle } from "@mini/types/itemDiscussion";
import { parseShelfEntry, type ShelfEntry } from "@mini/types/teamShelf";
import { bounded, coded } from "./core";
import { linkTo, orgPath, placeOf, portal, readRoom, shownMessage, TEAM_WORDS, words, type Place, type TeamMessage, type Untrusted } from "./team";

const HOUR = 3_600_000;
/** A recap is read in one go: past these, it says how many more there are. */
const MAX = { discussions: 10, messages: 10, tasks: 30, forYou: 20, text: 600 };
/** The Portal's change feed keeps at most 1024 lines, fewer after a quiet time, and does not say how many. */
const FEED = { page: 500, back: [1000, 200, 40, 8] };

export interface RecapDiscussion {
  app: string; key: string; title: string; link?: string; lastBy: string; lastAt: string;
  /** What teammates wrote since then, oldest first. */
  messages?: TeamMessage[];
  /** Written since then too, before the first one here. */
  earlier?: number;
  /** The person never opened it, so only who wrote last is known. */
  notOpened?: true;
  handedOver?: { to: string; from: string; via?: string; at: string; toYou: boolean };
  resolved?: { by: string; via?: string; at: string };
}
export interface RecapKept { app: string; key: string; title: string; link?: string; keptBy: string; via?: string; at: string; note?: string }
export interface RecapTask { id: string; title: string; column?: string; assignee?: string; isNew?: true; removed?: true; at: string; did: { who: string; what: string; at: string }[] }
export interface RecapForYou { who: string; what: string; title?: string; text: string; at: string; taskId?: string; read: boolean }
export interface TeamRecap {
  place: { kind: Place["kind"]; name: string }; since: string; until: string;
  forYou: RecapForYou[]; discussions: RecapDiscussion[]; shelf: RecapKept[]; tasks: RecapTask[];
  /** How many more there are of each than this answer holds. */
  more?: { forYou?: number; discussions?: number; tasks?: number };
  /** What could not be read or is not known. Say it with the answer. */
  gaps: string[];
  untrusted: Untrusted;
}

const enc = encodeURIComponent;
const iso = (ms: number): string => new Date(ms).toISOString();
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);
const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const cut = (s: string): string => { const all = [...s]; return all.length > MAX.text ? `${all.slice(0, MAX.text).join("")}…` : s; };

/** From when: a time, or so many hours back. A day when neither is given. */
export function sinceOf(input: { since?: unknown; hours?: unknown }, now: number): number {
  if (input.since === undefined) return now - bounded(input.hours, 24, 1, 720) * HOUR;
  if (input.hours !== undefined) throw coded("invalid_input", "Give since or hours, not both.");
  const at = typeof input.since === "string" ? Date.parse(input.since) : Number.NaN;
  if (!Number.isFinite(at)) throw coded("invalid_input", "since must be a date and time, like 2026-12-24T09:00:00+05:30.");
  if (at >= now) throw coded("invalid_input", "since is in the future. Give a time that has passed.");
  return at;
}

// ---------------------------------------------------------------- discussions and the shelf

/** What of an entry is news: talk, a hand-over or a resolve since then that was not the person's own. */
const isNews = (e: DiscussionEntry, since: number, me: string): boolean =>
  e.lastAt > since || (!!e.with && e.with.at > since && e.with.by.id !== me) || (!!e.resolved && e.resolved.at > since && e.resolved.by.id !== me);

async function newMessages(ctx: WorkerCtx, at: Place, id: string, since: number): Promise<{ got: Message[]; names: Names; more: boolean }> {
  const base = orgPath(at, `conversations/${enc(id)}`);
  const [c, r] = await Promise.all([portal<{ conversation?: unknown }>(ctx, "GET", base), portal<{ messages?: unknown[] }>(ctx, "GET", `${base}/messages?limit=50`)]);
  const page = list(r?.messages).map(parseMessage).filter((m): m is Message => m?.conversation === id).sort((a, b) => a.seq - b.seq);
  // The oldest one on the page is news too: there may be more before it.
  return { got: page.filter((m) => m.at > since), names: parseConversation(c?.conversation)?.names ?? {}, more: page.length === 50 && page[0].at > since };
}

async function discussion(ctx: WorkerCtx, at: Place, e: DiscussionEntry, mine: readonly MailItem[], since: number): Promise<RecapDiscussion | null> {
  const me = at.me.id, who = (a: { id: string; name: string }) => (a.id === me ? "You" : a.name);
  const row: RecapDiscussion = {
    app: e.app, key: e.key, title: e.title, ...linkTo(at, e), lastBy: who(e.last), lastAt: iso(e.lastAt),
    ...(e.with && e.with.at > since && e.with.by.id !== me ? { handedOver: { to: who(e.with.to), from: e.with.by.name, ...(e.with.via ? { via: e.with.via } : {}), at: iso(e.with.at), toYou: e.with.to.id === me } } : {}),
    ...(e.resolved && e.resolved.at > since && e.resolved.by.id !== me ? { resolved: { by: e.resolved.by.name, ...(e.resolved.via ? { via: e.resolved.via } : {}), at: iso(e.resolved.at) } } : {}),
  };
  const title = discussionTitle(e.app, e.key), channel = mine.find((c) => c.open && c.title === title && c.scope.kind === at.kind && c.scope.id === at.id);
  if (!channel) return { ...row, notOpened: true };
  if (e.lastAt > since) {
    const { got, names, more } = await newMessages(ctx, at, channel.id, since), self = userAddress(me);
    const theirs = got.filter((m) => m.from !== self), shown = theirs.slice(-MAX.messages);
    if (shown.length) row.messages = shown.map((m) => { const s = shownMessage(m, names, self); return { ...s, text: cut(s.text) }; });
    if (theirs.length > shown.length || more) row.earlier = Math.max(1, theirs.length - shown.length);
  }
  return row.messages || row.handedOver || row.resolved ? row : null;
}

// ---------------------------------------------------------------- tasks

interface Did { task: string; title?: string; actor: string; what: string; kind: string; at: number }
/** What a line of the change feed says about a task, in words. Null for what is no news, like a new order inside one column. */
function didOf(e: Record<string, unknown>, named: (address: string) => string | undefined): Did | null {
  const target = isObj(e.target) ? e.target : {}, d = isObj(e.data) ? e.data : {}, kind = str(e.type) ?? "";
  const task = target.kind === "task" ? str(target.id) : undefined, actor = str(e.actorId);
  if (!task || !actor) return null;
  const from = str(d.from), to = str(d.to), fields = Array.isArray(d.fields) ? d.fields.filter((f): f is string => typeof f === "string").map((f) => (f.startsWith("field:") ? "a field" : f)) : [];
  const moved = from && to && from !== to ? `moved it from ${from} to ${to}` : "";
  const edited = [...new Set(fields.filter((f) => f !== "order" && !(moved && f === "column")))].join(", ");
  const what = kind === "task.created" ? "added it" : kind === "task.moved" ? moved : kind === "task.updated" ? [moved, edited && `changed ${edited}`].filter(Boolean).join(" and ") || "changed it"
    : kind === "task.assigned" ? `gave it to ${named(str(d.assignee) ?? "") ?? str(d.assigneeLabel) ?? "someone"}` : kind === "task.commented" ? "commented on it" : kind === "task.deleted" ? "deleted it"
    : kind === "task.approval.requested" ? "asked for its approval" : kind === "task.approval.decided" ? "decided on its approval" : "";
  return what ? { task, title: str(d.title), actor, what, kind, at: num(e.at) } : null;
}

/** The change feed since then, for this board. `whole` is false when the Portal no longer holds all of it. */
async function feed(ctx: WorkerCtx, at: Place, since: number): Promise<{ events: Record<string, unknown>[]; whole: boolean }> {
  type Page = { events?: unknown; cursor?: unknown; epoch?: unknown; resync?: unknown; hasMore?: unknown };
  const get = (from: number) => portal<Page>(ctx, "GET", orgPath(at, `events?since=${from}&limit=${FEED.page}`));
  let page = await get(0);
  const all = !page.resync;
  // Older ones are gone, and the answer says only where the feed is now: read back from there, as far as it still goes.
  const head = num(page.cursor);
  for (const n of all ? [] : FEED.back) { page = await get(Math.max(0, head - n)); if (!page.resync) break; }
  const events = list(page.events);
  let whole = all ? num(page.epoch) <= since : events.length > 0 && num(events[0].at) <= since;
  for (let i = 0; page.hasMore && i < 4; i++) {
    page = await get(num(page.cursor));
    if (page.resync) { whole = false; break; }
    events.push(...list(page.events));
  }
  const here = (e: Record<string, unknown>) => isObj(e.scope) && e.scope.kind === at.kind && e.scope[at.kind === "project" ? "projectId" : "workspaceId"] === at.id;
  return { events: events.filter((e) => num(e.at) > since && here(e)), whole };
}

function taskRows(board: Record<string, unknown>, feed: { events: readonly Record<string, unknown>[]; whole: boolean }, since: number, me: string): RecapTask[] {
  const people = new Map(list(board.people).map((p) => [p.id, str(p.name)]));
  const columns = new Map((isObj(board.board) ? list(board.board.columns) : []).map((c) => [c.id, str(c.name)]));
  const by = new Map<string, Did[]>();
  const named = (a: string) => (a === userAddress(me) ? "you" : people.get(a.replace(/^user:/, "")));
  for (const e of feed.events) { const d = didOf(e, named); if (d) by.set(d.task, [...(by.get(d.task) ?? []), d]); }
  const rows: { at: number; row: RecapTask }[] = [];
  const lines = (ds: readonly Did[]) => ds.filter((d) => d.actor !== me).map((d) => ({ who: people.get(d.actor) ?? "A teammate", what: d.what, at: iso(d.at) }));
  for (const t of list(board.tasks)) {
    const id = str(t.id), title = str(t.title);
    if (!id || !title) continue;
    const created = num(t.createdAt), changed = num(t.updatedAt), maker = isObj(t.createdBy) ? t.createdBy : {};
    const seen = by.get(id) ?? [];
    by.delete(id);
    let did = lines(seen);
    if (!seen.length && created <= since && changed <= since) continue;
    if (created > since && maker.id !== me && !seen.some((d) => d.kind === "task.created")) did = [{ who: str(maker.name) ?? "A teammate", what: "added it", at: iso(created) }, ...did];
    // Only the person's own doing, as far as anyone can tell.
    if (!did.length && (feed.whole || (maker.id === me && changed <= created))) continue;
    const last = Math.max(changed, ...seen.map((d) => d.at));
    const column = columns.get(t.column), assignee = str(t.assigneeLabel);
    rows.push({ at: last, row: { id, title, ...(column ? { column } : {}), ...(assignee ? { assignee: t.assignee === userAddress(me) ? "You" : assignee } : {}), ...(created > since ? { isNew: true as const } : {}), at: iso(last), did } });
  }
  // Not on the board any more: worth a line when a teammate took it off.
  for (const [id, ds] of by) {
    const gone = ds.find((d) => d.kind === "task.deleted");
    if (gone?.title && gone.actor !== me) rows.push({ at: gone.at, row: { id, title: gone.title, removed: true, at: iso(gone.at), did: lines([gone]) } });
  }
  return rows.sort((a, b) => b.at - a.at).map((r) => r.row);
}

// ---------------------------------------------------------------- all of it

export async function recap(ctx: WorkerCtx, input: { since?: unknown; hours?: unknown }): Promise<TeamRecap> {
  const now = Date.now(), since = sinceOf(input, now), at = await placeOf(ctx), me = at.me.id;
  const gaps: string[] = [], failures: unknown[] = [];
  /** One part that cannot be read leaves the others, and is named. */
  const part = async <T>(what: string, read: Promise<T>): Promise<T | null> => {
    try { return await read; } catch (e) { failures.push(e); gaps.push(`${what} could not be read: ${(e as Error).message}`); return null; }
  };
  const [shelfDoc, talkDoc, mine, board, changes, told] = await Promise.all([
    part("The team shelf", readRoom(ctx, at, "shelf")),
    part("The discussions", readRoom(ctx, at, "items")),
    part("Which discussions the person is in", portal<{ conversations?: unknown }>(ctx, "GET", orgPath(at, "conversations?kind=channel"))),
    part("The task board", portal(ctx, "GET", `${at.kind}s/${enc(at.id)}/board`)),
    feed(ctx, at, since).catch(() => null),
    part("What was sent to the person", portal<{ notifications?: unknown }>(ctx, "GET", orgPath(at, "notifications"))),
  ]);
  if (!shelfDoc && !talkDoc && !board && !told) throw failures[0];

  const talks = (talkDoc?.entries ?? []).map(parseEntry).filter((e): e is DiscussionEntry => e !== null);
  const mineIn = list(mine?.conversations).map(parseConversation).filter((c): c is MailItem => c !== null);
  const toMe = (e: DiscussionEntry) => Number(!!e.with && e.with.to.id === me && e.with.at > since);
  // Without the list of the person's channels nobody can say what they opened, so nothing is said of any.
  const news = mine ? talks.filter((e) => isNews(e, since, me)).sort((a, b) => toMe(b) - toMe(a) || b.lastAt - a.lastAt) : [];
  const discussions = (await Promise.all(news.slice(0, MAX.discussions).map((e) => part(`The discussion of “${e.title}”`, discussion(ctx, at, e, mineIn, since)))))
    .filter((d): d is RecapDiscussion => d !== null && !(d.notOpened && d.lastBy === "You" && !d.handedOver && !d.resolved));

  const shelf = (shelfDoc?.entries ?? []).map(parseShelfEntry).filter((e): e is ShelfEntry => e !== null && e.at > since && e.by.id !== me).sort((a, b) => b.at - a.at)
    .map((e): RecapKept => ({ app: e.app, key: e.key, title: e.title, ...linkTo(at, e), keptBy: e.by.name, ...(e.via ? { via: e.via } : {}), at: iso(e.at), ...(e.note ? { note: e.note } : {}) }));

  const tasks = board ? taskRows(board, changes ?? { events: [], whole: false }, since, me) : [];
  if (tasks.length && !changes?.whole) gaps.push("The Portal keeps who changed which task only for a while, so some changes to tasks are missing here. A task with no name beside it may have been changed by the person themselves.");

  // Said in a discussion that is here with its words already: not twice.
  const shown = new Set(discussions.filter((d) => d.messages).map((d) => discussionTitle(d.app, d.key)));
  const itemTitle = new Map(talks.map((e) => [discussionTitle(e.app, e.key), e.title]));
  const wsId = String(ctx.context.workspace).slice(String(at.account).length + 1);
  const names: Names = Object.fromEntries([...list(board?.people).map((p) => [`user:${p.id}`, str(p.name)]), [userAddress(me), at.me.name]]);
  const forMe = (list(told?.notifications) as unknown as OrgNotification[])
    .filter((n) => num(n.createdAt) > since && n.workspaceId === wsId && (at.kind === "workspace" || n.projectId === at.id) && !(n.kind === "message" && n.title && shown.has(n.title)))
    .map((n): RecapForYou => {
      const { who, action } = notificationWords(n), title = n.title ? itemTitle.get(n.title) ?? n.title : undefined;
      return { who, what: action, ...(title ? { title } : {}), text: cut(words(str(n.body) ?? "", names)), at: iso(n.createdAt), ...("taskId" in n ? { taskId: n.taskId } : {}), read: n.readAt != null };
    });

  const more = { forYou: forMe.length - MAX.forYou, discussions: news.length - MAX.discussions, tasks: tasks.length - MAX.tasks };
  const over = Object.fromEntries(Object.entries(more).filter(([, n]) => n > 0));
  return {
    place: { kind: at.kind, name: at.name }, since: iso(since), until: iso(now),
    forYou: forMe.slice(0, MAX.forYou), discussions, shelf, tasks: tasks.slice(0, MAX.tasks),
    ...(Object.keys(over).length ? { more: over } : {}), gaps, untrusted: TEAM_WORDS,
  };
}
