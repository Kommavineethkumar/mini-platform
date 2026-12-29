// What a team says about a record of a made app is one conversation (docs/design/made-app-links.md): the comments in the app, kept in
// `<key>.comments` beside its tables, and Mini's own discussion of that record, which is what reaches the inbox. The Mini of whoever
// said something puts it in the other place, as that person and in their own words: a comment that names a teammate with "@" goes to
// the discussion with that mention, and what is said in the discussion, from the inbox too, stands with the record's comments. A
// comment that names nobody goes along once there is a discussion, and makes none. Loaded with the first of these (recordLinksOpen.ts).
//
// Never in a circle, and never twice: what came from the app carries the comment's id as its `clientId` (`rcm-…`), what came from the
// discussion carries the message's id as its own (`m-…`), and neither is brought back.
//
// An answer to one comment (`re`, sdk/js/src/commentTalk.ts) is an answer to that message, and so tells whoever it is for, by name or
// not; and the other way round. Words changed in one place change in the other: `said` in a comment says that they were changed, and
// `heard` that it was in the discussion, where nothing is to be done about it any more.
import type { Person } from "@mini/sdk/conversations";
import { namedIn } from "@mini/sdk/atNames";
import { answeredBy, talkOf, type InTalk } from "@mini/sdk/commentTalk";
import { recordName } from "@mini/sdk/madeRecords";
import { parseConversation, parseMessage, type CollabScope, type Message, type MiniEvent } from "@mini/types";
import { parseCoreDoc } from "@mini/types/coreRoom";
import { discussionTitle, parseDiscussionTitle } from "@mini/types/itemDiscussion";
import { QUESTION_SUBJECT } from "@mini/types/itemQuestion";
import { commentsRoom, recordKeyOf, recordOfKey, whoFieldOf } from "@mini/types/recordLinks";
import { api, HostError } from "../api/client";
import { readTeamRoom, writeTeamRoom } from "./coreRooms";
import { membersIn } from "./firstDayStore";
import { HAVE, plainWords } from "./inboxAnswerLogic";
import { bareId, entryOf, indexOf, loadIndex, orgPath, teamOfRow } from "./itemDiscussions";
import type { DiscussedItem } from "./itemDiscussionsLogic";
import { joinTalk, sendKept } from "./itemThread";
import { isRecord, nameForAll, recordAt, readRecord, setRecord, type SharedTable, sharedTables } from "./madeRecords";
import { hiddenFrom, resetDirectForTests, takeBackDirectly, tellDirectly } from "./recordDirect";
import { placePath } from "./starters";
import { randomWord } from "./starterValues";
import { toast } from "./store";

const session = `talk-${randomWord(12)}`;
const enc = encodeURIComponent;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
/** The most a comment in the app holds (sdk/js/src/teamRecords.ts `COMMENT_CHARS`). */
const COMMENT_CHARS = 1000;
/** Mini's own marks on a message about a record: said in the app, and what this person answered when asked for approval. */
const FROM_APP = "rcm-";
/** Such a mark also says where the app keeps its comments: a teammate who does not have the app can answer from the inbox, and the answer still stands with them. */
const markOf = (comment: string, team: string): string => `${FROM_APP}${comment}_${team}`;
const MARK = /^rcm-([^_]+)(?:_([a-z0-9]{2,16}))?$/;
export const FROM_ANSWER = "rca-";
/** Somebody is named in a note of the record (recordNames.ts): the note says it already, and the app's comments do not say it again. */
export const FROM_NOTE = "rnm-";
const quietly = (work: Promise<unknown>): void => { work.catch((e) => console.warn("[mini] what was said about a record could not be brought along", e)); };

// ---------------------------------------------------------------- which record a conversation is about

const get = <T>(scope: CollabScope, path: string): Promise<T> => api.portal<T>(scope.account ?? "", "GET", orgPath(scope, path));
/** The workspace an event is about. Null for a project: records are the whole workspace's, and so is what is said of them. */
export function workspaceIn(ev: MiniEvent): CollabScope | null {
  const e = ev as unknown as Record<string, unknown>, at = isObj(ev.scope) ? ev.scope : { kind: e.projectId ? "project" : "workspace", workspaceId: e.workspaceId };
  if (at.kind !== "workspace" || !str(at.workspaceId)) return null;
  const scope = teamOfRow({ account: str(e.account), org: str(e.orgId), note: { workspaceId: str(at.workspaceId), projectId: null } as never });
  return scope?.self ? scope : null;
}

export interface TalkedRecord { item: DiscussedItem; table: SharedTable; id: string; conversation: string; nameOf(address: string): string | undefined }
const conversations = new Map<string, Promise<{ app: string; key: string } | null>>();
const namesOf = new Map<string, Readonly<Record<string, string | undefined>>>();
async function readConversation(scope: CollabScope, id: string): Promise<{ app: string; key: string } | null> {
  const c = parseConversation((await get<{ conversation?: unknown }>(scope, `conversations/${enc(id)}`))?.conversation);
  if (c?.names) namesOf.set(id, c.names as Record<string, string>);
  // Only the workspace's own open channel: what is said anywhere else is not for everyone who sees the records.
  const ref = c?.open && c.kind === "channel" && c.scope.kind === "workspace" && c.scope.id === bareId(scope.workspaceId) ? parseDiscussionTitle(c.title) : null;
  if (!ref || ref.appId.startsWith("dev.mini.")) return null;
  if (ref.key) return { app: ref.appId, key: ref.key };
  await loadIndex(scope);
  const e = [...(indexOf(scope)?.entries.values() ?? [])].find((x) => discussionTitle(x.app, x.key) === c?.title);
  return e ? { app: e.app, key: e.key } : null;
}
/** The shared record a conversation is about, by its title. Null for any other conversation, and for an app that is not here. */
export async function recordOf(scope: CollabScope, conversation: string): Promise<TalkedRecord | null> {
  // Nobody here has an app that shares records: nothing is asked of the Portal.
  if (!(await sharedTables()).length) return null;
  const ref = `${scope.key} ${conversation}`, under = conversations.get(ref) ?? readConversation(scope, conversation);
  conversations.set(ref, under);
  under.catch(() => conversations.delete(ref));
  const is = await under, at = is && (await recordAt(is.app, is.key));
  if (!is || !at) return null;
  return { item: { scope, appId: is.app, key: is.key, title: "" }, table: at.table, id: at.on.id, conversation, nameOf: (a) => namesOf.get(conversation)?.[a] };
}
/** What is known of a record without its app: where the team keeps it. */
type Kept<T = Pick<SharedTable, "appId" | "team" | "table">> = Omit<TalkedRecord, "table"> & { table: T };
/** The same for somebody who does not have the app. A comment that went from the app to the discussion says where it is kept, and it has to stand there, about this very record. */
async function recordAway(scope: CollabScope, conversation: string): Promise<Kept | null> {
  const ref = `${scope.key} ${conversation}`, under = conversations.get(ref) ?? readConversation(scope, conversation);
  conversations.set(ref, under);
  under.catch(() => conversations.delete(ref));
  const is = await under, on = is && recordOfKey(is.key);
  if (!is || !on) return null;
  const there = new Map<string, Spoken[]>();
  for (const m of (await latest(scope, conversation)).reverse()) {
    const [, comment, team] = MARK.exec(m.clientId ?? "") ?? [];
    if (!comment || !team) continue;
    if (!there.has(team)) there.set(team, await spoken(scope, is.app, team, on.table));
    if (!there.get(team)?.some((c) => c.key === comment && c.record === on.id)) continue;
    return { item: { scope, appId: is.app, key: is.key, title: "" }, table: { appId: is.app, team, table: on.table }, id: on.id, conversation, nameOf: (a) => namesOf.get(conversation)?.[a] };
  }
  return null;
}
/** The same, with everybody's name in it who wrote or is named there now. */
export async function withNames<R extends Kept>(scope: CollabScope, r: R, who: readonly string[]): Promise<R> {
  if (who.some((a) => !r.nameOf(a))) await readConversation(scope, r.conversation);
  return r;
}

/** What happens to one record is done one after the other. */
const lines = new Map<string, Promise<unknown>>();
export function inLine(ref: string, work: () => Promise<unknown>): void {
  const run = (lines.get(ref) ?? Promise.resolve()).then(work);
  lines.set(ref, run.catch(() => undefined).finally(() => { if (lines.get(ref) === kept) lines.delete(ref); }));
  const kept = lines.get(ref);
  quietly(run);
}

// ---------------------------------------------------------------- from the app to the discussion, and so to the inbox

const list = new Intl.ListFormat("en");
interface Spoken extends InTalk { by: string; record: string }
/** What is said about the records of one table in its app, as it stands on the Portal. Not of one record alone: it can have been joined into another since. */
async function spoken(scope: CollabScope, app: string, key: string, table: string): Promise<Spoken[]> {
  return (await readTeamRoom(scope, app, commentsRoom(key))).flatMap((e) => {
    const v = isObj(e.value) ? e.value : {};
    return v.t === table && str(v.text).trim() ? [{ key: e.id, ...(str(v.re) ? { re: str(v.re) } : {}), at: typeof v.said === "number" ? Math.min(v.said, e.at) : e.at, by: e.by, record: str(v.r) }] : [];
  });
}
/** What this window changed in a discussion because it was changed in the app: word of it comes back, and the app keeps its own words. */
const corrected = new Map<string, string>();
/** How far back an answer looks for what it answers. */
const LATEST = 100;
const latest = async (scope: CollabScope, conversation: string): Promise<Message[]> =>
  ((await get<{ messages?: unknown[] }>(scope, `conversations/${enc(conversation)}/messages?limit=${LATEST}`))?.messages ?? []).flatMap((m) => parseMessage(m) ?? []);
/** A message as the comment it is in the app, and back. */
const commentOf = (m: Message): string => MARK.exec(m.clientId ?? "")?.[1] ?? `m-${m.id}`;
/** This person's own comment as a message there, by id. Undefined where it never got there. */
async function messageOf(scope: CollabScope, conversation: string, comment: string, team: string): Promise<string | undefined> {
  if (comment.startsWith("m-")) return comment.slice(2);
  try { return str((await get<{ receipt?: { messageId?: unknown } }>(scope, `conversations/${enc(conversation)}/messages/receipts/${enc(markOf(comment, team))}`))?.receipt?.messageId) || undefined; }
  catch (e) { if (e instanceof HostError && e.status === 404) return undefined; throw e; }
}
async function forward(scope: CollabScope, app: string, key: string, comment: { id: string; value: unknown }): Promise<void> {
  const v = isObj(comment.value) ? comment.value : {}, text = str(v.text).trim(), table = (await sharedTables()).find((t) => t.appId === app && t.team === key && t.table === v.t), me = scope.self?.id;
  if (!text || !table || !str(v.r) || !me || !scope.capabilities.canWrite) return;
  const record = await readRecord(scope, table, str(v.r));
  if (!record) return;
  const item: DiscussedItem = { scope, appId: app, key: recordKeyOf({ table: table.table, id: str(v.r) }), title: await nameForAll(scope, table, record.value) };
  const at = !!str(v.re) || /(?:^|[^\p{L}\p{N}@])@[\p{L}\p{N}]/u.test(text), team = at ? await membersIn(scope, placePath(scope)).catch(() => null) : [];
  if (!team) { toast("Your comment is there, but Mini could not reach your team, so nobody it names was told.", { icon: "warn" }); return; }
  const people = team.map((m) => ({ id: m.userId, name: m.name }));
  const { named, unclear } = namedIn(text, people), told = [...new Map(named.filter((n) => n.person.id !== me).map((n) => [n.person.id, n.person])).values()];
  if (unclear.length) toast(`More than one of your team is called ${list.format(unclear)}. Write the whole name after the @ to tell one of them.`, { icon: "warn" });
  if (indexOf(scope)?.status !== "ready") await loadIndex(scope);
  // Somebody in the workspace cannot see these records: then nothing of them is said where everybody can read it.
  const hidden = await hiddenFrom(scope, app, key), there = hidden ? undefined : entryOf(item)?.conversation, changed = typeof v.said === "number";
  // Whoever is answered is told as well, by the message they wrote. One they wrote in the app alone is no message: then by name.
  const all = str(v.re) && !changed ? await spoken(scope, app, key, table.table) : [], own = all.find((c) => c.key === comment.id), to = own && answeredBy(all, own, (c) => c.by === me);
  // They may be new to that discussion. Where it cannot be read, whoever they answer is told by name.
  const heard = to && there ? await joinTalk(item).then(() => latest(scope, there)).catch(() => []) : [];
  const reply = to && heard.find((m) => commentOf(m) === to.key && !m.removed)?.id, asked = to && people.find((p) => p.id === to.by);
  const byName = !!asked && !reply && !told.includes(asked);
  if (byName) told.unshift(asked);
  if (hidden) {
    await tellDirectly({ item: { ...item, title: recordName(table, record.value) }, appName: table.app, roles: hidden, comment: comment.id, text, told: team.filter((m) => told.some((p) => p.id === m.userId)), clientId: markOf(comment.id, key) });
    return;
  }
  if (!told.length && !there) return;
  let body = "", from = 0;
  for (const n of named) { body += `${text.slice(from, n.from)}@{user:${n.person.id}}`; from = n.to; }
  body += text.slice(from);
  const sent = changed && there ? await messageOf(scope, there, comment.id, key) : undefined;
  if (sent) { corrected.set(sent, body); await api.portal(scope.account ?? "", "PATCH", orgPath(scope, `conversations/${enc(there ?? "")}/messages/${enc(sent)}`), { body }); return; }
  // Changed, and it was never there: there is something to tell only where it names somebody now.
  if (changed && !told.length) return;
  const said = await sendKept(item, told.map((p): Person => ({ address: `user:${p.id}`, name: p.name })), byName ? `@{user:${asked.id}} ${body}` : body, markOf(comment.id, key), reply);
  if (told.length && (!said.ok || said.warning)) toast(said.ok ? (said.warning ?? "") : `Your comment is there, but ${list.format(told.map((p) => p.name))} did not get it in the inbox: ${said.message}`, { icon: "warn" });
}

/** The most discussions of one app that are looked in for something that was taken back: the ones where something was said last. */
const LOOK_IN = 20;
/** A comment was taken back in the app: so is what it was in the discussion, and with it the word of it in the inbox. */
async function takeBack(scope: CollabScope, app: string, key: string, id: string): Promise<void> {
  if (await takeBackDirectly(scope, id)) return;
  if (indexOf(scope)?.status !== "ready") await loadIndex(scope);
  const talks = [...(indexOf(scope)?.entries.values() ?? [])].filter((e) => e.app === app).sort((a, b) => b.lastAt - a.lastAt).slice(0, LOOK_IN);
  for (const { conversation } of talks) {
    try {
      const at = `conversations/${enc(conversation)}/messages`;
      const message = id.startsWith("m-") ? id.slice(2) : (await get<{ receipt?: { messageId?: unknown } }>(scope, `${at}/receipts/${enc(markOf(id, key))}`))?.receipt?.messageId;
      if (!str(message)) continue;
      await api.portal(scope.account ?? "", "DELETE", orgPath(scope, `${at}/${enc(str(message))}`));
      return;
    } catch { /* not in this one */ }
  }
}

/** This person said something about a record in its app, or took it back. */
export function commentsHeard(ev: MiniEvent, app: string, key: string): void {
  const scope = workspaceIn(ev), doc = parseCoreDoc(ev.data);
  if (!scope) return;
  for (const e of doc.entries) if (e.id.startsWith("c-") ? !isObj(e.value) || e.value.heard !== true : e.id.startsWith("m-") && isObj(e.value) && typeof e.value.said === "number" && e.value.heard !== true) inLine(`${scope.key} ${app}`, () => forward(scope, app, key, e));
  // Many at once is the app making room, not a person taking something back.
  const [gone, ...more] = doc.gone;
  if (gone && !more.length && /^[cm]-/.test(gone)) inLine(`${scope.key} ${app}`, () => takeBack(scope, app, key, gone));
}

// ---------------------------------------------------------------- from the discussion to the app

async function keepComment(scope: CollabScope, r: Kept, m: Message, again: boolean): Promise<void> {
  const id = commentOf(m), room = commentsRoom(r.table.team);
  // Whoever may only look has said it in the discussion, and the app's comments stay as they are.
  if (!scope.capabilities.canWrite || (!again && !id.startsWith("m-")) || (again && corrected.get(m.id) === m.body)) return;
  await withNames(scope, r, m.mentions);
  const words = m.removed ? "" : plainWords(m.body, undefined, (who) => r.nameOf(`user:${who}`), true), text = [...words].length > COMMENT_CHARS ? `${words.slice(0, COMMENT_CHARS - 1).replace(/[\ud800-\udbff]$/, "")}…` : words;
  const have = again ? (await readTeamRoom(scope, r.item.appId, room)).find((e) => e.id === id) : undefined;
  if (again ? !have : !text || !(await isRecord(scope, r.table, r.id))) return;
  const was = isObj(have?.value) ? have.value : undefined;
  if (was?.text === text) return;
  // The comment it answers may have gone since, or have been a line that is no comment: then it is one of its own.
  const parent = !have && m.replyTo ? (await latest(scope, r.conversation)).find((x) => x.id === m.replyTo) : undefined, to = parent && (await spoken(scope, r.item.appId, r.table.team, r.table.table)).find((c) => c.key === commentOf(parent));
  const re = to ? talkOf(to) : str(was?.re), more = { ...(re ? { re } : {}), ...(have ? { said: typeof was?.said === "number" ? was.said : have.at, heard: true } : {}) };
  await writeTeamRoom(scope, r.item.appId, room, session, [text ? { op: "set", id, value: { t: r.table.table, r: r.id, text, ...more, ...(scope.self?.name ? { by: scope.self.name.slice(0, 80) } : {}) }, ifSeq: have?.seq ?? 0 } : { op: "del", id, ifSeq: have?.seq ?? 0 }]);
}

/** "I have this", said to whoever handed the record over: the field that says whose it is follows, unless somebody else is in it. */
async function take(scope: CollabScope, r: TalkedRecord, from: string): Promise<void> {
  const field = whoFieldOf(r.table.fields, r.table.title), me = scope.self?.name;
  if (!field || !me || !scope.capabilities.canWrite) return;
  await withNames(scope, r, [`user:${from}`]);
  const now = (await readRecord(scope, r.table, r.id))?.value[field.name] ?? null, plain = (v: unknown) => str(v).replace(/\s+/g, " ").trim().toLowerCase();
  if (plain(now) && plain(now) !== plain(r.nameOf(`user:${from}`))) return;
  if (now === null || typeof now === "string") await setRecord(scope, r.item.appId, r.item.key, { [field.name]: me }, { [field.name]: now });
}

async function said(scope: CollabScope, conversation: string, seq: number, sent: unknown, again: boolean): Promise<void> {
  const r = await recordOf(scope, conversation), away = r ?? (await recordAway(scope, conversation));
  if (!away) return;
  const m = parseMessage(sent) ?? parseMessage((await get<{ messages?: unknown[] }>(scope, `conversations/${enc(conversation)}/messages?since=${seq - 1}&limit=1`))?.messages?.[0]);
  // An ask for approval and its answer stand in a line of their own, and what was written for a person is not their word.
  if (!m || m.seq !== seq || m.from !== `user:${scope.self?.id}` || m.via || m.subject === QUESTION_SUBJECT || m.clientId?.startsWith(FROM_ANSWER) || m.clientId?.startsWith(FROM_NOTE)) return;
  await keepComment(scope, away, m, again);
  const taken = r && !again ? HAVE.exec(m.body)?.[1] : undefined;
  if (r && taken) await take(scope, r, taken);
}

/** This person wrote in a conversation of a workspace, here or from the inbox. */
export function messageHeard(ev: MiniEvent): void {
  const scope = workspaceIn(ev), d = isObj(ev.data) ? ev.data : {}, id = str(d.conversation), seq = d.seq;
  if (scope && id && typeof seq === "number") inLine(`${scope.key} ${id}`, () => said(scope, id, seq, d.message, false));
}
/** They corrected it, or took it back. */
export function messageChanged(ev: MiniEvent): void {
  const e = ev as unknown as Record<string, unknown>, d = isObj(e.detail) ? e.detail : {}, scope = workspaceIn(ev), id = str(d.conversation), seq = d.seq;
  if (scope && id && typeof seq === "number") inLine(`${scope.key} ${id}`, () => said(scope, id, seq, undefined, true));
}

/** For tests. */
export function resetTalkForTests(): void { conversations.clear(); namesOf.clear(); corrected.clear(); lines.clear(); resetDirectForTests(); }
