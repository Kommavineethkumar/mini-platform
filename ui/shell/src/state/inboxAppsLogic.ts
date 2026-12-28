// What an app made with Mini may send to a person's inbox, as pure functions (no signals, no fetch): the choice, the rows it keeps back,
// and the rows made here for a person who asked for everything. `inboxApps.ts` keeps the choice, `inboxAppsAll.ts` reads the rooms.
//
// One choice for each app in an organisation, for this person alone:
// - "mine", as Mini comes: what names them, answers them, is handed to them or waits for their yes. The Portal sends exactly that.
// - "all": what teammates add to the app's shared records and every comment on them too. The Portal tells nobody of those, so the rows are
//   made here from what the person can read in the app anyway, and only of what came after they asked.
// - "none": nothing counts, rings or shows in the list. What came stays findable under Muted at the end, so work given to them is not lost.
//
// A message a teammate wrote to the person themselves is theirs, not the app's: no choice about an app keeps it back.
import { isAppNotification } from "@mini/types";
import { isMiniAppId } from "@mini/types/appNames";
import type { CoreEntry } from "@mini/types/coreRoom";
import { discussionTitle, parseDiscussionTitle } from "@mini/types/itemDiscussion";
import { isRecordsKey, recordKeyOf } from "@mini/types/recordLinks";
import { appLine, upper, type MadeTable } from "@mini/sdk/madeRecords";
import { bare, isDiscussion, itemKey, leadsTo, madeOf, waitsOnMe, type InboxItem, type InboxNote, type MadeRow, type NoteWords } from "./inboxLogic";

/** The core settings the choices are kept in, and what was read of the rows made here. */
export const APPS_KEY = "inbox.apps";
export const APPS_READ_KEY = "inbox.appsRead";
const APPS_MAX = 100, READ_MAX = 200, TABLES_MAX = 8;
/** The most rows of one app, and how far back they go. */
export const MADE_MAX = 50;
export const MADE_DAYS = 14;
/** More than this many of one table by one person, one right after the other, are said in one row. */
const APART_MAX = 3, BURST_MS = 10 * 60_000;
/** The Portal's own row about a comment is written within moments of it, or when the person's Mini is back. */
const SAME_SAID_MS = 10 * 60_000;

export type Level = "mine" | "all" | "none";
/** Of a table, what its rows need: the words, and the names its title field has had. */
export interface FollowedTable { table: string; one: string; many: string; names: string[] }
export interface Followed { team: string; tables: FollowedTable[] }
export interface AppChoice {
  account: string; org: string; app: string;
  /** What the app was called, for a place where it is not installed. */
  name: string;
  level: Exclude<Level, "mine">;
  /** When it was chosen: "all" begins there. */
  at: number;
  /** Where the app keeps what it shares, from when it was last seen here. */
  from?: Followed;
}
type Whose = Pick<AppChoice, "account" | "org" | "app">;
export const choiceKey = (c: Whose): string => JSON.stringify([c.account, bare(c.org), c.app]);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() && v.length <= max ? v : null);

function parseFollowed(raw: unknown): Followed | undefined {
  if (!isObj(raw) || !isRecordsKey(raw.team) || !Array.isArray(raw.tables)) return undefined;
  const tables = raw.tables.flatMap((t: unknown): FollowedTable[] => {
    const v = isObj(t) ? t : {}, table = text(v.table, 40), one = appLine(v.one), many = appLine(v.many), names = Array.isArray(v.names) ? v.names.filter((n): n is string => typeof n === "string" && !!n).slice(0, 9) : [];
    return table && one && many && names.length ? [{ table, one, many, names }] : [];
  }).slice(0, TABLES_MAX);
  return tables.length ? { team: raw.team, tables } : undefined;
}
/** The stored list, with anything that is not a choice left out, newest first and each app once. */
export function parseChoices(raw: unknown): AppChoice[] {
  if (!Array.isArray(raw)) return [];
  const out = new Map<string, AppChoice>();
  for (const r of raw as unknown[]) {
    if (!isObj(r)) continue;
    const account = text(r.account, 200), org = text(r.org, 200), app = text(r.app, 200), name = appLine(r.name, 80);
    if (!account || !org || !app || !name || !isMadeApp(app) || (r.level !== "all" && r.level !== "none") || typeof r.at !== "number" || !Number.isFinite(r.at)) continue;
    const from = parseFollowed(r.from), c: AppChoice = { account, org, app, name, level: r.level, at: r.at, ...(from ? { from } : {}) }, k = choiceKey(c);
    if ((out.get(k)?.at ?? Number.NEGATIVE_INFINITY) < c.at) out.set(k, c);
  }
  return [...out.values()].sort((a, b) => b.at - a.at).slice(0, APPS_MAX);
}
/** The list with this app at `level`; "mine" is how Mini comes, and is not kept. */
export const withLevel = (list: readonly AppChoice[], c: Omit<AppChoice, "level">, level: Level): AppChoice[] => {
  const rest = list.filter((x) => choiceKey(x) !== choiceKey(c));
  return level === "mine" ? rest : parseChoices([{ ...c, level }, ...rest]);
};
export const levelOf = (list: readonly AppChoice[], w: Whose): Level => list.find((c) => choiceKey(c) === choiceKey(w))?.level ?? "mine";

/** The ids of the rows made here that were read, by app; the last ones when there are too many. */
export function parseRead(raw: unknown): Record<string, string[]> {
  return isObj(raw) ? Object.fromEntries(Object.entries(raw).flatMap(([k, ids]) => (Array.isArray(ids) ? [[k, ids.filter((i): i is string => typeof i === "string").slice(-READ_MAX)]] : [])).slice(0, APPS_MAX)) : {};
}
export function withRead(read: Record<string, string[]>, rows: readonly InboxItem[]): Record<string, string[]> {
  const next = { ...read };
  for (const it of rows) {
    const made = madeOf(it.note);
    if (!made) continue;
    const k = choiceKey({ ...it, app: made.app }), has = next[k] ?? [];
    if (!has.includes(it.note.id)) next[k] = [...has, it.note.id].slice(-READ_MAX);
  }
  return next;
}

// ------------------------------------------------------------------ whose a row is

/** An app that did not come with Mini. */
export const isMadeApp = (id: string): boolean => id !== "core" && !isMiniAppId(id);

/** The made app a row comes from: the one whose item is discussed, or that a message in a conversation leads to. Null for any other row, and for a message to the person themselves. */
export function appOfRow(n: InboxNote, words?: NoteWords): string | null {
  if (isAppNotification(n)) return null;
  const app = madeOf(n)?.app ?? (isDiscussion(n) ? parseDiscussionTitle(n.title)?.appId : n.kind === "message" && n.why === undefined ? leadsTo(n, words)?.app : undefined);
  return app && isMadeApp(app) ? app : null;
}

/** The rows without those of the apps that send nothing, and what was taken out, by `choiceKey`. Only unread rows are kept back: what was read is history. */
export function holdApps(items: readonly InboxItem[], choices: readonly AppChoice[], words?: NoteWords): { heard: InboxItem[]; held: Map<string, InboxItem[]> } {
  const held = new Map<string, InboxItem[]>(), off = new Set(choices.filter((c) => c.level === "none").map(choiceKey));
  if (!off.size) return { heard: [...items], held };
  const heard = items.filter((it) => {
    const app = it.note.readAt === null ? appOfRow(it.note, words) : null, k = app && choiceKey({ ...it, app });
    if (!k || !off.has(k)) return true;
    held.set(k, [...(held.get(k) ?? []), it]);
    return false;
  });
  return { heard, held };
}

/** "Nothing new", "2 updates", "2 updates, 1 waits on you": what an app that sends nothing kept back. */
export function keptWords(rows: readonly InboxItem[], me: (account: string) => string | undefined): string {
  const waits = rows.filter((it) => waitsOnMe(it.note, me(it.account))).length;
  if (!rows.length) return "Nothing new";
  return `${rows.length === 1 ? "1 update" : `${rows.length} updates`}${waits ? `, ${waits === 1 ? "1 waits" : `${waits} wait`} on you` : ""}`;
}

// ------------------------------------------------------------------ the rows of "everything"

/** What of an app's tables the rows need. Undefined for one that shares nothing. */
export function followedOf(tables: readonly MadeTable[], app: string): Followed | undefined {
  const own = tables.filter((t) => t.appId === app && t.team), team = own[0]?.team;
  return team ? { team, tables: own.slice(0, TABLES_MAX).map((t) => ({ table: t.table, one: t.one, many: t.many, names: [t.title, ...(t.moved?.[t.title] ?? [])] })) } : undefined;
}

/** Everything new in one app in one workspace, unread. */
export interface MadeFrom {
  account: string; org: string; orgName: string;
  /** Its bare id. */
  workspace: string;
  app: string; name: string;
  /** Only what is newer than this. */
  since: number;
  me: string;
  from: Followed;
  comments: readonly CoreEntry[];
  /** By table. */
  records: ReadonlyMap<string, readonly CoreEntry[]>;
  /** Who is in the workspace, by id. */
  people: ReadonlyMap<string, string>;
}
interface Added { table: FollowedTable; id: string; by: string; who: string; at: number; name: string }

const nameOf = (t: FollowedTable, value: Record<string, unknown>): string => t.names.map((n) => appLine(value[n], 120)).find(Boolean) || `${upper(t.one)} without a name`;

/** One row made here. Two that are about the same comment have the same id, whatever they were made for. */
export function madeRow(f: Pick<MadeFrom, "account" | "org" | "orgName" | "workspace" | "app">, id: string, by: string, at: number, body: string, made: Omit<MadeRow, "app">): InboxItem {
  const title = made.key ? discussionTitle(f.app, made.key) : null, noteId = `made:${f.workspace}:${f.app}:${id}`;
  const note: InboxNote = {
    id: noteId, kind: "message", conversationId: `made:${f.workspace}:${title ?? id}`, messageId: noteId, title, sender: by, body, workspaceId: f.workspace, projectId: null,
    createdAt: at, readAt: null, made: { app: f.app, ...made },
  };
  return { key: itemKey(f.account, f.org, noteId), account: f.account, org: f.org, orgName: f.orgName, note };
}
export const whoIs = (people: ReadonlyMap<string, string>, id: string, said: unknown): string => appLine(people.get(id), 80) || appLine(said, 80) || "A teammate";

export function rowsMade(f: MadeFrom, now: number): InboxItem[] {
  const since = Math.max(f.since, now - MADE_DAYS * 86_400_000), tables = new Map(f.from.tables.map((t) => [t.table, t]));
  const row = (id: string, by: string, at: number, body: string, made: Omit<MadeRow, "app">): InboxItem => madeRow(f, id, by, at, body, made);
  // A name comes from who is in the workspace; what an entry says of itself is somebody's word, and is for a person who has left.
  const who = (id: string, said: unknown): string => whoIs(f.people, id, said);
  const fieldsOf = (t: string, id: string): Record<string, unknown> | null => { const v = f.records.get(t)?.find((e) => e.id === id)?.value; return isObj(v) ? v : null; };

  const added: Added[] = [];
  for (const [table, t] of tables) for (const e of f.records.get(table) ?? []) {
    const v = isObj(e.value) ? e.value : null, made = v?.createdAt, by = typeof v?.addedById === "string" && v.addedById ? v.addedById : e.by;
    // A record that was there before it was shared, or was changed since, is as old as its making.
    if (!v || typeof made !== "number" || by === f.me) continue;
    const at = Math.min(made, e.at);
    if (at > since) added.push({ table: t, id: e.id, by, who: who(by, v.addedBy), at, name: nameOf(t, v) });
  }
  added.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  const runs: Added[][] = [], open = new Map<string, Added[]>();
  for (const a of added) {
    const k = `${a.table.table} ${a.by}`, run = open.get(k), last = run?.at(-1);
    if (run && last && a.at - last.at <= BURST_MS) run.push(a); else { const fresh = [a]; runs.push(fresh); open.set(k, fresh); }
  }
  const news = runs.flatMap((run): InboxItem[] => {
    const first = run[0], last = run[run.length - 1];
    // The count is part of the id: when more come, it is news again.
    if (run.length > APART_MAX) return [row(`many:${first.table.table}:${first.id}:${run.length}`, last.who, last.at, "", { what: "added", name: `${run.length} ${first.table.many} in ${f.name}` })];
    return run.map((a) => row(`new:${a.table.table}:${a.id}`, a.who, a.at, "", { what: "added", key: recordKeyOf({ table: a.table.table, id: a.id }), name: `${a.name} in ${f.name}` }));
  });

  const said = f.comments.flatMap((e): InboxItem[] => {
    const v = isObj(e.value) ? e.value : {}, t = typeof v.t === "string" ? tables.get(v.t) : undefined, id = typeof v.r === "string" ? v.r : "", words = typeof v.text === "string" ? v.text.trim() : "";
    const record = t && id ? fieldsOf(t.table, id) : null;
    if (!t || !record || !words || e.by === f.me || e.at <= since) return [];
    return [row(`said:${e.id}`, who(e.by, v.by), e.at, words, { what: "said", key: recordKeyOf({ table: t.table, id }), name: `${nameOf(t, record)} in ${f.name}` })];
  });
  return [...news, ...said].sort((a, b) => b.note.createdAt - a.note.createdAt || (a.key < b.key ? -1 : 1)).slice(0, MADE_MAX);
}

const MENTION = /@\{[^{}]*\}/;
/** Is `words` what this notification tells? It has a person's id where the comment has their name, and may end early. */
function tells(body: string, words: string): boolean {
  let at = 0;
  for (const part of body.replace(/…$/, "").split(MENTION).map((p) => p.trim()).filter(Boolean)) {
    const there = words.indexOf(part, at);
    if (there < 0) return false;
    at = there + part.length;
  }
  return true;
}
/**
 * The rows made here that the Portal has not told already: a comment that names the person or answers them is its row. The others go with
 * its rows about the same record (`talk`: the conversation of a record's discussion, when there is one), so one piece of work is one row.
 */
export function besidePortal(made: readonly InboxItem[], portal: readonly InboxItem[], talk?: (it: InboxItem) => string | undefined): InboxItem[] {
  const told = new Map<string, Extract<InboxNote, { kind: "message" }>[]>(), place = (it: InboxItem) => JSON.stringify([it.account, bare(it.org), bare(it.note.workspaceId), it.note.title]);
  for (const it of portal) if (it.note.kind === "message" && isDiscussion(it.note)) told.set(place(it), [...(told.get(place(it)) ?? []), it.note]);
  return made.flatMap((it): InboxItem[] => {
    const n = it.note;
    if (n.kind !== "message" || !n.title) return [it];
    const same = told.get(place(it)) ?? [], comment = madeOf(n)?.what === "said" ? n.id.slice(n.id.lastIndexOf(":said:") + 6) : null;
    if (comment !== null && same.some((p) => (comment.startsWith("m-") ? comment.slice(2) === p.messageId : p.sender === n.sender && Math.abs(p.createdAt - n.createdAt) < SAME_SAID_MS && tells(p.body, n.body)))) return [];
    const conversation = same[0]?.conversationId ?? talk?.(it);
    return conversation ? [{ ...it, note: { ...n, conversationId: conversation } }] : [it];
  });
}
