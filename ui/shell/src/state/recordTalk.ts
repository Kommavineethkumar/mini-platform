// What a team says about a record of a made app is one conversation (docs/design/made-app-links.md): the comments in the app, kept in
// `<key>.comments` beside its tables, and Mini's own discussion of that record, which is what reaches the inbox. The Mini of whoever
// said something puts it in the other place, as that person and in their own words: a comment that names a teammate with "@" goes to
// the discussion with that mention, and what is said in the discussion, from the inbox too, stands with the record's comments. A
// comment that names nobody goes along once there is a discussion, and makes none. Loaded with the first of these (recordLinksOpen.ts).
//
// Never in a circle, and never twice: what came from the app carries the comment's id as its `clientId` (`rcm-…`), what came from the
// discussion carries the message's id as its own (`m-…`), and neither is brought back.
import type { Person } from "@mini/sdk/conversations";
import { namedIn } from "@mini/sdk/atNames";
import { recordName } from "@mini/sdk/madeRecords";
import { parseConversation, parseMessage, type CollabScope, type Message, type MiniEvent } from "@mini/types";
import { parseCoreDoc } from "@mini/types/coreRoom";
import { discussionTitle, parseDiscussionTitle } from "@mini/types/itemDiscussion";
import { QUESTION_SUBJECT } from "@mini/types/itemQuestion";
import { commentsRoom, recordKeyOf } from "@mini/types/recordLinks";
import { api } from "../api/client";
import { readTeamRoom, writeTeamRoom } from "./coreRooms";
import { membersIn } from "./firstDayStore";
import { HAVE, plainWords } from "./inboxAnswerLogic";
import { bareId, entryOf, indexOf, loadIndex, orgPath, teamOfRow } from "./itemDiscussions";
import type { DiscussedItem } from "./itemDiscussionsLogic";
import { sendKept } from "./itemThread";
import { recordAt, readRecord, setRecord, type SharedTable, sharedTables } from "./madeRecords";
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
export const FROM_ANSWER = "rca-";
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
/** The same, with everybody's name in it who wrote or is named there now. */
export async function withNames(scope: CollabScope, r: TalkedRecord, who: readonly string[]): Promise<TalkedRecord> {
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
async function forward(scope: CollabScope, app: string, key: string, comment: { id: string; value: unknown }): Promise<void> {
  const v = isObj(comment.value) ? comment.value : {}, text = str(v.text).trim(), table = (await sharedTables()).find((t) => t.appId === app && t.team === key && t.table === v.t), me = scope.self?.id;
  if (!text || !table || !str(v.r) || !me || !scope.capabilities.canWrite) return;
  const record = await readRecord(scope, table, str(v.r));
  if (!record) return;
  const item: DiscussedItem = { scope, appId: app, key: recordKeyOf({ table: table.table, id: str(v.r) }), title: recordName(table, record.value) };
  const at = /(?:^|[^\p{L}\p{N}@])@[\p{L}\p{N}]/u.test(text), team = at ? await membersIn(scope, placePath(scope)).catch(() => null) : [];
  if (!team) { toast("Your comment is there, but Mini could not reach your team, so nobody it names was told.", { icon: "warn" }); return; }
  const people = team.map((m) => ({ id: m.userId, name: m.name }));
  const { named, unclear } = namedIn(text, people), told = [...new Map(named.filter((n) => n.person.id !== me).map((n) => [n.person.id, n.person])).values()];
  if (unclear.length) toast(`More than one of your team is called ${list.format(unclear)}. Write the whole name after the @ to tell one of them.`, { icon: "warn" });
  if (indexOf(scope)?.status !== "ready") await loadIndex(scope);
  if (!told.length && !entryOf(item)) return;
  let body = "", from = 0;
  for (const n of named) { body += `${text.slice(from, n.from)}@{user:${n.person.id}}`; from = n.to; }
  const said = await sendKept(item, told.map((p): Person => ({ address: `user:${p.id}`, name: p.name })), body + text.slice(from), FROM_APP + comment.id);
  if (told.length && (!said.ok || said.warning)) toast(said.ok ? (said.warning ?? "") : `Your comment is there, but ${list.format(told.map((p) => p.name))} did not get it in the inbox: ${said.message}`, { icon: "warn" });
}

/** The most discussions of one app that are looked in for something that was taken back: the ones where something was said last. */
const LOOK_IN = 20;
/** A comment was taken back in the app: so is what it was in the discussion, and with it the word of it in the inbox. */
async function takeBack(scope: CollabScope, app: string, id: string): Promise<void> {
  if (indexOf(scope)?.status !== "ready") await loadIndex(scope);
  const talks = [...(indexOf(scope)?.entries.values() ?? [])].filter((e) => e.app === app).sort((a, b) => b.lastAt - a.lastAt).slice(0, LOOK_IN);
  for (const { conversation } of talks) {
    try {
      const at = `conversations/${enc(conversation)}/messages`;
      const message = id.startsWith("m-") ? id.slice(2) : (await get<{ receipt?: { messageId?: unknown } }>(scope, `${at}/receipts/${enc(FROM_APP + id)}`))?.receipt?.messageId;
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
  for (const e of doc.entries) if (e.id.startsWith("c-")) inLine(`${scope.key} ${app}`, () => forward(scope, app, key, e));
  // Many at once is the app making room, not a person taking something back.
  const [gone, ...more] = doc.gone;
  if (gone && !more.length && /^[cm]-/.test(gone)) inLine(`${scope.key} ${app}`, () => takeBack(scope, app, gone));
}

// ---------------------------------------------------------------- from the discussion to the app

async function keepComment(scope: CollabScope, r: TalkedRecord, m: Message, again: boolean): Promise<void> {
  const id = m.clientId?.startsWith(FROM_APP) ? m.clientId.slice(FROM_APP.length) : `m-${m.id}`, room = commentsRoom(r.table.team);
  // Whoever may only look has said it in the discussion, and the app's comments stay as they are.
  if (!scope.capabilities.canWrite || (!again && !id.startsWith("m-"))) return;
  await withNames(scope, r, m.mentions);
  const words = m.removed ? "" : plainWords(m.body, undefined, (who) => r.nameOf(`user:${who}`), true), text = [...words].length > COMMENT_CHARS ? `${words.slice(0, COMMENT_CHARS - 1).replace(/[\ud800-\udbff]$/, "")}…` : words;
  const have = again ? (await readTeamRoom(scope, r.item.appId, room)).find((e) => e.id === id) : undefined;
  if (again ? !have : !text || !(await readRecord(scope, r.table, r.id))) return;
  if (isObj(have?.value) && have.value.text === text) return;
  await writeTeamRoom(scope, r.item.appId, room, session, [text ? { op: "set", id, value: { t: r.table.table, r: r.id, text, ...(scope.self?.name ? { by: scope.self.name.slice(0, 80) } : {}) }, ifSeq: have?.seq ?? 0 } : { op: "del", id, ifSeq: have?.seq ?? 0 }]);
}

const WHO = /^(?:owner|assignee|assigned|assigned to|who|person|responsible|in charge|taken by|handled by|lead|done by|with)$/;
/** "I have this", said to whoever handed the record over: the field that says whose it is follows, unless somebody else is in it. */
async function take(scope: CollabScope, r: TalkedRecord, from: string): Promise<void> {
  const field = r.table.fields.find((f) => f.type === "text" && f.name !== r.table.title && WHO.test(f.words.toLowerCase())), me = scope.self?.name;
  if (!field || !me || !scope.capabilities.canWrite) return;
  await withNames(scope, r, [`user:${from}`]);
  const now = (await readRecord(scope, r.table, r.id))?.value[field.name] ?? null, plain = (v: unknown) => str(v).replace(/\s+/g, " ").trim().toLowerCase();
  if (plain(now) && plain(now) !== plain(r.nameOf(`user:${from}`))) return;
  if (now === null || typeof now === "string") await setRecord(scope, r.item.appId, r.item.key, { [field.name]: me }, { [field.name]: now });
}

async function said(scope: CollabScope, conversation: string, seq: number, sent: unknown, again: boolean): Promise<void> {
  const r = await recordOf(scope, conversation);
  if (!r) return;
  const m = parseMessage(sent) ?? parseMessage((await get<{ messages?: unknown[] }>(scope, `conversations/${enc(conversation)}/messages?since=${seq - 1}&limit=1`))?.messages?.[0]);
  // An ask for approval and its answer stand in a line of their own, and what was written for a person is not their word.
  if (!m || m.seq !== seq || m.from !== `user:${scope.self?.id}` || m.via || m.subject === QUESTION_SUBJECT || m.clientId?.startsWith(FROM_ANSWER)) return;
  await keepComment(scope, r, m, again);
  const taken = again ? null : HAVE.exec(m.body)?.[1];
  if (taken) await take(scope, r, taken);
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
export function resetTalkForTests(): void { conversations.clear(); namesOf.clear(); lines.clear(); }
