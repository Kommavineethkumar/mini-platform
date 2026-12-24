// "What did the team do while I was away?" for an agent (docs/design/collaboration-framework.md, "For agents"): what teammates
// said, kept, handed over, settled and did to items and tasks in the workspace or project the person is in, since a time. Every line says
// where it comes from, so the agent can point to it and open more. Reads only: no channel is joined and no read mark moves.
//
// It is built from what the Portal keeps, and says what that cannot tell: a discussion the person never opened gives who wrote
// last and when, not the words, and who changed a task is known only while the Portal's change feed still holds it.
import type { WorkerCtx } from "@mini/sdk/worker";
import type { Names } from "@mini/sdk/conversations";
import { notificationWords, parseConversation, parseMessage, userAddress, type MailItem, type Message, type OrgNotification } from "@mini/types";
import { parseEntry, type Actor, type Decision, type DiscussionEntry } from "@mini/types/discussionIndex";
import { discussionTitle } from "@mini/types/itemDiscussion";
import { DID_ITS_DISCUSSION, DID_SHELF, didHandOver, parseActivity, type ActivityEntry } from "@mini/types/teamActivity";
import { parseShelfEntry, type ShelfEntry } from "@mini/types/teamShelf";
import { bounded, coded } from "./core";
import { leftForYou, type LeftForYou } from "./teamCover";
import { openQuestions, type AskedQuestion } from "./teamQuestion";
import { askedPerson, decisionOf, kept, linkTo, orgPath, placeOf, portal, readRoom, shownMessage, TEAM_WORDS, words, type Place, type TeamDecision, type TeamMessage, type Untrusted } from "./team";

const HOUR = 3_600_000;
/** A recap is read in one go: past these, it says how many more there are. */
const MAX = { questions: 5, discussions: 10, look: 30, messages: 10, tasks: 30, changes: 30, forYou: 20, text: 600 };
/** The Portal's change feed keeps at most 1024 lines, fewer after a quiet time, and does not say how many. */
const FEED = { page: 500, back: [1000, 200, 40, 8] };

export interface DidLine { who: string; what: string; at: string }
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
  /** What was marked as decided since then, the newest first. */
  decided?: TeamDecision[];
}
export interface RecapKept { app: string; key: string; title: string; link?: string; keptBy: string; via?: string; at: string; note?: string }
/** What teammates did to one item in its app, as the app told of it ("What changed" in Mini): the newest first. */
export interface RecapChange { app: string; key: string; title: string; link?: string; at: string; did: DidLine[] }
export interface RecapTask { id: string; title: string; column?: string; assignee?: string; isNew?: true; removed?: true; at: string; did: DidLine[] }
export interface RecapForYou { who: string; what: string; title?: string; text: string; at: string; taskId?: string; read: boolean }
export interface TeamRecap {
  place: { kind: Place["kind"]; name: string }; since: string; until: string;
  /** Whose doings these are, when one person was asked about: a teammate, or "You". */
  person?: string;
  /** Open questions of teammates the person has not answered yet, also from before `since`. Not there when one person was asked about. */
  questions?: AskedQuestion[];
  /** What those who looked after the person's work while they were away wrote down for them. It stands until they say in Mini that they read it, so also from before `since`. */
  leftForYou?: LeftForYou[];
  forYou: RecapForYou[]; discussions: RecapDiscussion[]; shelf: RecapKept[]; changes: RecapChange[]; tasks: RecapTask[];
  /** How many more there are of each than this answer holds. */
  more?: { questions?: number; forYou?: number; discussions?: number; changes?: number; tasks?: number };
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

/** What a recap tells of: since when, and whose doings. Every teammate's but the person's own, or those of the `one` asked about. */
interface Ask { since: number; by: (id: string) => boolean; one: Actor | null; /** Discussions where that one may have written too: nobody can say. */ unsure: Set<string> }

const newlyDecided = (e: DiscussionEntry, { since, by }: Pick<Ask, "since" | "by">): Decision[] => (e.decided ?? []).filter((d) => d.at > since && by(d.by.id));
/** What of an entry is news: talk since then, or a hand-over, a resolve or a decision by one of them. */
const isNews = (e: DiscussionEntry, { since, by }: Ask): boolean =>
  e.lastAt > since || (!!e.with && e.with.at > since && by(e.with.by.id)) || (!!e.resolved && e.resolved.at > since && by(e.resolved.by.id)) || !!newlyDecided(e, { since, by }).length;

async function newMessages(ctx: WorkerCtx, at: Place, id: string, since: number): Promise<{ got: Message[]; names: Names; more: boolean }> {
  const base = orgPath(at, `conversations/${enc(id)}`);
  const [c, r] = await Promise.all([portal<{ conversation?: unknown }>(ctx, "GET", base), portal<{ messages?: unknown[] }>(ctx, "GET", `${base}/messages?limit=50`)]);
  const page = list(r?.messages).map(parseMessage).filter((m): m is Message => m?.conversation === id).sort((a, b) => a.seq - b.seq);
  // The oldest one on the page is news too: there may be more before it.
  return { got: page.filter((m) => m.at > since), names: parseConversation(c?.conversation)?.names ?? {}, more: page.length === 50 && page[0].at > since };
}

async function discussion(ctx: WorkerCtx, at: Place, e: DiscussionEntry, mine: readonly MailItem[], ask: Ask): Promise<RecapDiscussion | null> {
  const { since, by, one } = ask;
  const me = at.me.id, who = (a: { id: string; name: string }) => (a.id === me ? "You" : a.name), newly = newlyDecided(e, ask);
  const row: RecapDiscussion = {
    app: e.app, key: e.key, title: e.title, ...linkTo(at, e), lastBy: who(e.last), lastAt: iso(e.lastAt),
    ...(e.with && e.with.at > since && by(e.with.by.id) ? { handedOver: { to: who(e.with.to), from: who(e.with.by), ...(e.with.via ? { via: e.with.via } : {}), at: iso(e.with.at), toYou: e.with.to.id === me } } : {}),
    ...(e.resolved && e.resolved.at > since && by(e.resolved.by.id) ? { resolved: { by: who(e.resolved.by), ...(e.resolved.via ? { via: e.resolved.via } : {}), at: iso(e.resolved.at) } } : {}),
    ...(newly.length ? { decided: newly.map((d) => decisionOf(d, me)) } : {}),
  };
  const title = discussionTitle(e.app, e.key), channel = mine.find((c) => c.open && c.title === title && c.scope.kind === at.kind && c.scope.id === at.id);
  if (!channel) {
    const wrote = e.lastAt > since && by(e.last.id);
    if (one && !wrote && e.lastAt > since) ask.unsure.add(e.id);
    return wrote || row.handedOver || row.resolved || row.decided ? { ...row, notOpened: true } : null;
  }
  if (e.lastAt > since) {
    const { got, names, more } = await newMessages(ctx, at, channel.id, since), self = userAddress(me);
    const theirs = got.filter((m) => by(m.from.replace(/^user:/, ""))), shown = theirs.slice(-MAX.messages);
    if (shown.length) row.messages = shown.map((m) => { const s = shownMessage(m, names, self); return { ...s, text: cut(s.text) }; });
    if (one && more) ask.unsure.add(e.id);
    if (theirs.length > shown.length || (more && !one)) row.earlier = Math.max(1, theirs.length - shown.length);
  }
  return row.messages || row.handedOver || row.resolved || row.decided ? row : null;
}

// ---------------------------------------------------------------- what changed

/** The most the room of changes holds before the oldest go (ui/shell/src/state/teamActivityLogic.ts, ACTIVITY_KEEP). */
const ROOM_KEEP = 180;
export const didLine = (e: ActivityEntry, me: string, did: readonly string[] = e.did): DidLine => ({ who: e.by.id === me ? "You" : e.by.name, what: did.join(" and ") || "changed it", at: iso(e.at) });

/** By item, the newest first. What Mini itself tells of there and this recap has already is not said twice. */
function changeRows(at: Place, all: readonly ActivityEntry[], { since, by }: Ask, discussions: readonly RecapDiscussion[], shelf: readonly RecapKept[]): RecapChange[] {
  const rows = new Map<string, RecapChange>(), same = (e: ActivityEntry) => (o: { app: string; key: string }) => o.app === e.app && o.key === e.key;
  for (const e of all.filter((x) => x.at > since && by(x.by.id)).sort((a, b) => b.seq - a.seq)) {
    const talk = discussions.find(same(e)), told = [talk?.resolved && DID_ITS_DISCUSSION, talk?.handedOver && didHandOver(talk.handedOver.toYou ? at.me.name : talk.handedOver.to), shelf.some(same(e)) && DID_SHELF];
    const did = e.did.filter((d) => !told.includes(d));
    if (e.did.length && !did.length) continue;
    const id = `${e.app} ${e.key}`, row = rows.get(id) ?? { app: e.app, key: e.key, title: e.title, ...linkTo(at, e), at: iso(e.at), did: [] };
    row.did.push(didLine(e, at.me.id, did));
    rows.set(id, row);
  }
  return [...rows.values()];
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

function taskRows(board: Record<string, unknown>, feed: { events: readonly Record<string, unknown>[]; whole: boolean }, { since, by, one }: Ask, me: string): RecapTask[] {
  const people = new Map(list(board.people).map((p) => [p.id, str(p.name)]));
  const columns = new Map((isObj(board.board) ? list(board.board.columns) : []).map((c) => [c.id, str(c.name)]));
  const changes = new Map<string, Did[]>();
  const named = (a: string) => (a === userAddress(me) ? "you" : people.get(a.replace(/^user:/, "")));
  for (const e of feed.events) { const d = didOf(e, named); if (d) changes.set(d.task, [...(changes.get(d.task) ?? []), d]); }
  const rows: { at: number; row: RecapTask }[] = [];
  const lines = (ds: readonly Did[]) => ds.filter((d) => by(d.actor)).map((d) => ({ who: d.actor === me ? "You" : people.get(d.actor) ?? "A teammate", what: d.what, at: iso(d.at) }));
  for (const t of list(board.tasks)) {
    const id = str(t.id), title = str(t.title);
    if (!id || !title) continue;
    const created = num(t.createdAt), changed = num(t.updatedAt), maker = isObj(t.createdBy) ? t.createdBy : {};
    const seen = changes.get(id) ?? [];
    changes.delete(id);
    let did = lines(seen);
    if (!seen.length && created <= since && changed <= since) continue;
    if (created > since && by(str(maker.id) ?? "") && !seen.some((d) => d.kind === "task.created")) did = [{ who: maker.id === me ? "You" : str(maker.name) ?? "A teammate", what: "added it", at: iso(created) }, ...did];
    // Not by the one asked about, or only the person's own doing, as far as anyone can tell.
    if (!did.length && (one || feed.whole || (maker.id === me && changed <= created))) continue;
    const last = Math.max(changed, ...seen.map((d) => d.at));
    const column = columns.get(t.column), assignee = str(t.assigneeLabel);
    rows.push({ at: last, row: { id, title, ...(column ? { column } : {}), ...(assignee ? { assignee: t.assignee === userAddress(me) ? "You" : assignee } : {}), ...(created > since ? { isNew: true as const } : {}), at: iso(last), did } });
  }
  // Not on the board any more: worth a line when a teammate took it off.
  for (const [id, ds] of changes) {
    const gone = ds.find((d) => d.kind === "task.deleted");
    if (gone?.title && by(gone.actor)) rows.push({ at: gone.at, row: { id, title: gone.title, removed: true, at: iso(gone.at), did: lines([gone]) } });
  }
  return rows.sort((a, b) => b.at - a.at).map((r) => r.row);
}

// ---------------------------------------------------------------- all of it

export async function recap(ctx: WorkerCtx, input: { since?: unknown; hours?: unknown; person?: unknown }): Promise<TeamRecap> {
  const now = Date.now(), since = sinceOf(input, now), at = await placeOf(ctx), me = at.me.id, one = await askedPerson(ctx, at, input.person);
  const ask: Ask = { since, by: one ? (id) => id === one.id : (id) => id !== me, one, unsure: new Set() };
  const gaps: string[] = [], failures: unknown[] = [];
  /** One part that cannot be read leaves the others, and is named. */
  const part = async <T>(what: string, read: Promise<T>): Promise<T | null> => {
    try { return await read; } catch (e) { failures.push(e); gaps.push(`${what} could not be read: ${(e as Error).message}`); return null; }
  };
  const [shelfDoc, talkDoc, changeDoc, mine, board, changes, told, asks, left] = await Promise.all([
    part("The team shelf", readRoom(ctx, at, "shelf")),
    part("The discussions", readRoom(ctx, at, "items")),
    part("What changed in the apps", readRoom(ctx, at, "activity")),
    part("Which discussions the person is in", portal<{ conversations?: unknown }>(ctx, "GET", orgPath(at, "conversations?kind=channel"))),
    part("The task board", portal(ctx, "GET", `${at.kind}s/${enc(at.id)}/board`)),
    feed(ctx, at, since).catch(() => null),
    part("What was sent to the person", portal<{ notifications?: unknown }>(ctx, "GET", orgPath(at, "notifications"))),
    one ? null : part("Which questions wait for the person", openQuestions(ctx, at, "waiting", MAX.questions)),
    one?.id === me ? null : part("What was kept for the person while they were away", leftForYou(ctx, at, one?.id ?? null)),
  ]);
  if (!shelfDoc && !talkDoc && !changeDoc && !board && !told) throw failures[0];

  const talks = (talkDoc?.entries ?? []).map(parseEntry).filter((e): e is DiscussionEntry => e !== null);
  const mineIn = list(mine?.conversations).map(parseConversation).filter((c): c is MailItem => c !== null);
  const toMe = (e: DiscussionEntry) => Number(!!e.with && e.with.to.id === me && e.with.at > since);
  // Without the list of the person's channels nobody can say what they opened, so nothing is said of any.
  const news = mine ? talks.filter((e) => isNews(e, ask)).sort((a, b) => toMe(b) - toMe(a) || b.lastAt - a.lastAt) : [];
  // Whose words are in one shows only once it is read, so for one person more of them are.
  const looked = news.slice(0, one ? MAX.look : MAX.discussions);
  const talked = (await Promise.all(looked.map((e) => part(`The discussion of “${e.title}”`, discussion(ctx, at, e, mineIn, ask))))).filter((d): d is RecapDiscussion => d !== null);
  const discussions = talked.slice(0, MAX.discussions);
  if (one) {
    const name = one.id === me ? "they" : one.name, left = news.length - looked.length;
    if (ask.unsure.size) gaps.push(`${ask.unsure.size === 1 ? "One more discussion has" : `${ask.unsure.size} more discussions have`} new messages this person has not opened or that go back too far, so whether ${name} wrote there too is not known.`);
    if (list(board?.people).filter((p) => p.name === one.name).length > 1) gaps.push(`More than one person here is called ${one.name}, so what is listed as sent to the person may be from either.`);
    if (left > 0) gaps.push(`Only the ${MAX.look} newest discussions were looked through; ${left} more changed since then.`);
  }

  const shelf = (shelfDoc?.entries ?? []).map(parseShelfEntry).filter((e): e is ShelfEntry => e !== null && e.at > since && ask.by(e.by.id)).sort((a, b) => b.at - a.at)
    .map((e): RecapKept => ({ app: e.app, key: e.key, title: e.title, ...linkTo(at, e), keptBy: e.by.id === me ? "You" : e.by.name, ...(e.via ? { via: e.via } : {}), at: iso(e.at), ...(e.note ? { note: e.note } : {}) }));

  const activity = changeDoc ? kept(changeDoc, parseActivity) : [], changed = changeRows(at, activity, ask, discussions, shelf);
  if (activity.length >= ROOM_KEEP && activity.every((e) => e.at > since)) gaps.push("Mini keeps only the newest changes to items, so changes from the start of this time are missing here.");

  const tasks = board ? taskRows(board, changes ?? { events: [], whole: false }, ask, me) : [];
  if (one && board && !changes?.whole) gaps.push("The Portal keeps who changed which task only for a while, so some of what was done to tasks is missing here.");
  else if (tasks.length && !changes?.whole) gaps.push("The Portal keeps who changed which task only for a while, so some changes to tasks are missing here. A task with no name beside it may have been changed by the person themselves.");

  // Said in a discussion that is here with its words already: not twice.
  const shown = new Set(discussions.filter((d) => d.messages).map((d) => discussionTitle(d.app, d.key)));
  const itemTitle = new Map(talks.map((e) => [discussionTitle(e.app, e.key), e.title]));
  const wsId = String(ctx.context.workspace).slice(String(at.account).length + 1);
  const names: Names = Object.fromEntries([...list(board?.people).map((p) => [`user:${p.id}`, str(p.name)]), [userAddress(me), at.me.name]]);
  const forMe = (list(told?.notifications) as unknown as OrgNotification[])
    .filter((n) => num(n.createdAt) > since && (!one || n.sender === one.name) && n.workspaceId === wsId && (at.kind === "workspace" || n.projectId === at.id) && !(n.kind === "message" && n.title && shown.has(n.title)))
    .map((n): RecapForYou => {
      const { who, action } = notificationWords(n), title = n.title ? itemTitle.get(n.title) ?? n.title : undefined;
      return { who, what: action, ...(title ? { title } : {}), text: cut(words(str(n.body) ?? "", names)), at: iso(n.createdAt), ...("taskId" in n ? { taskId: n.taskId } : {}), read: n.readAt != null };
    });

  gaps.push(...(asks?.gaps ?? []));
  const more = { questions: asks?.more ?? 0, forYou: forMe.length - MAX.forYou, discussions: (one ? talked : news).length - MAX.discussions, changes: changed.length - MAX.changes, tasks: tasks.length - MAX.tasks };
  const over = Object.fromEntries(Object.entries(more).filter(([, n]) => n > 0));
  return {
    place: { kind: at.kind, name: at.name }, since: iso(since), until: iso(now), ...(one ? { person: one.id === me ? "You" : one.name } : {}),
    ...(asks?.questions.length ? { questions: asks.questions } : {}), ...(left?.length ? { leftForYou: left } : {}), forYou: forMe.slice(0, MAX.forYou), discussions, shelf, changes: changed.slice(0, MAX.changes), tasks: tasks.slice(0, MAX.tasks),
    ...(Object.keys(over).length ? { more: over } : {}), gaps, untrusted: TEAM_WORDS,
  };
}
