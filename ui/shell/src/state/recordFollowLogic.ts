// "Tell me what is new" on a shared record of an app made with Mini, as pure functions (no signals, no fetch): the records a person asked
// to hear about, and the rows their inbox gets of each. `recordFollows.ts` keeps the choice and reads the team's rooms.
//
// The Portal tells nobody that a record changed, so the rows are made here, like those of an app somebody wants everything of
// (inboxAppsLogic.ts): from what the Portal keeps of the record's changes and what was said of it, both of which only somebody who may see
// the record can read. A person's own changes are never their news. Nothing of it is written anywhere the team can see.
import type { CoreEntry } from "@mini/types/coreRoom";
import { isRecordsKey, recordKeyOf } from "@mini/types/recordLinks";
import { fieldValue, short } from "@mini/sdk/fieldWords";
import { joinedFrom } from "@mini/sdk/joinedRecords";
import { appLine, recordName, upper, type MadeField, type MadeTable } from "@mini/sdk/madeRecords";
import { settled } from "./appRecordsModel";
import { isMadeApp, MADE_DAYS, MADE_MAX, madeRow, whoIs } from "./inboxAppsLogic";
import { bare, type InboxItem } from "./inboxLogic";

/** The core setting the choices are kept in. */
export const FOLLOWS_KEY = "inbox.follows";
/** The most records one person hears about: each is read by itself. */
export const FOLLOWS_MAX = 50;
/** The most changes of one record in the inbox, and the most fields one of them names. */
const CHANGES_MAX = 10, FIELDS_MAX = 4;
const DAY_MS = 86_400_000;

/** What the rows need of a table, for when the app is not in the workspace in front. */
export type FollowTable = Pick<MadeTable, "table" | "one" | "many" | "title" | "fields" | "moved"> & { team: string };
export interface Follow {
  account: string; org: string; workspace: string; app: string;
  /** What the app is called. */
  appName: string;
  table: string; id: string;
  /** What the record was called when it was last seen here. */
  name: string;
  /** News begins here. */
  at: number;
  /** The record's number at the Portal then: what is above it is news, whatever this computer's clock says. Left out when it could not be read. */
  seq?: number;
}
export interface Follows { list: Follow[]; /** By `tableKey`: many records are of one table. */ tables: Record<string, FollowTable> }
export const NO_FOLLOWS: Follows = { list: [], tables: {} };

export const followKey = (f: Pick<Follow, "account" | "org" | "workspace" | "app" | "table" | "id">): string => JSON.stringify([f.account, bare(f.org), bare(f.workspace), f.app, f.table, f.id]);
export const tableKey = (f: Pick<Follow, "app" | "table">): string => `${f.app} ${f.table}`;

/** An entry with every field under the name it has now, and its times on this person's clock. */
const asNow = (t: FollowTable, e: CoreEntry): CoreEntry => settled(e, { kind: t, ...(t.moved ? { moved: t.moved } : {}) });
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() && v.length <= max ? v : null);
const TYPES: ReadonlySet<string> = new Set(["text", "long", "number", "date", "datetime", "yesno", "choice", "link", "email", "url", "list"]);

function parseTable(raw: unknown): FollowTable | null {
  if (!isObj(raw) || !isRecordsKey(raw.team) || !Array.isArray(raw.fields)) return null;
  const table = text(raw.table, 40), title = text(raw.title, 40), one = appLine(raw.one), many = appLine(raw.many);
  const fields = raw.fields.flatMap((f: unknown): MadeField[] => {
    const name = isObj(f) ? text(f.name, 40) : null, words = isObj(f) ? appLine(f.words) : "";
    return isObj(f) && name && words && typeof f.type === "string" && TYPES.has(f.type) ? [{ name, words, type: f.type as MadeField["type"] }] : [];
  });
  if (!table || !title || !one || !many || !fields.some((f) => f.name === title)) return null;
  const moved = isObj(raw.moved) ? Object.fromEntries(Object.entries(raw.moved).flatMap(([k, v]) => (Array.isArray(v) ? [[k, v.filter((x): x is string => typeof x === "string")]] : []))) : undefined;
  return { team: raw.team, table, title, one, many, fields, ...(moved ? { moved } : {}) };
}
/** Of a table, what is kept. */
export const keptTable = (t: FollowTable): FollowTable => ({ team: t.team, table: t.table, title: t.title, one: t.one, many: t.many, fields: t.fields.map((f) => ({ name: f.name, words: f.words, type: f.type })), ...(t.moved ? { moved: t.moved } : {}) });

/** What is stored, with anything that is not a choice left out, newest first and each record once. */
export function parseFollows(raw: unknown): Follows {
  if (!isObj(raw) || !Array.isArray(raw.list) || !isObj(raw.tables)) return NO_FOLLOWS;
  const all = new Map<string, FollowTable>(Object.entries(raw.tables).flatMap(([k, v]) => { const t = parseTable(v); return t ? [[k, t] as const] : []; })), list = new Map<string, Follow>();
  for (const r of raw.list as unknown[]) {
    if (!isObj(r)) continue;
    const account = text(r.account, 200), org = text(r.org, 200), workspace = text(r.workspace, 200), app = text(r.app, 200), table = text(r.table, 40), id = text(r.id, 200), appName = appLine(r.appName, 80), name = appLine(r.name, 120);
    if (!account || !org || !workspace || !app || !table || !id || !appName || !name || !isMadeApp(app) || typeof r.at !== "number" || !Number.isFinite(r.at) || !all.has(tableKey({ app, table }))) continue;
    const f: Follow = { account, org, workspace, app, appName, table, id, name, at: r.at, ...(typeof r.seq === "number" && Number.isFinite(r.seq) ? { seq: r.seq } : {}) };
    if (!list.has(followKey(f))) list.set(followKey(f), f);
  }
  return used([...list.values()].sort((a, b) => b.at - a.at).slice(0, FOLLOWS_MAX), Object.fromEntries(all));
}
/** Without the tables that no record of the list is of. */
const used = (list: Follow[], tables: Record<string, FollowTable>): Follows => {
  const keys = new Set(list.map(tableKey));
  return { list, tables: Object.fromEntries(Object.entries(tables).filter(([k]) => keys.has(k))) };
};
export const withFollow = (all: Follows, f: Follow, t: FollowTable): Follows =>
  used([f, ...all.list.filter((x) => followKey(x) !== followKey(f))], { ...all.tables, [tableKey(f)]: keptTable(t) });
export const withoutFollows = (all: Follows, keys: ReadonlySet<string>): Follows => used(all.list.filter((f) => !keys.has(followKey(f))), all.tables);

// ------------------------------------------------------------------ what happened to a record

/** One change as the Portal keeps it (crates/mini-portal/src/service/collab_past.rs): `began` to `at` when somebody went on with the record for a while. */
export interface Change { seq: number; kind: "add" | "edit" | "gone" | "back"; by: string; began: number; at: number; before: Record<string, unknown> | null; after: Record<string, unknown> | null }
export interface Past {
  changes: Change[];
  /** Who made them, by id: also somebody who has left. */
  names: ReadonlyMap<string, string>;
  /** The record as it is; null for one that is not there. */
  now: Record<string, unknown> | null;
  /** The number at which each of its fields was last written, where the Portal says. */
  wrote?: Readonly<Record<string, number>>;
}
const KINDS: ReadonlySet<unknown> = new Set(["add", "edit", "gone", "back"]);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
export function parsePast(raw: unknown, id: string): Past {
  const r = isObj(raw) ? raw : {}, value = (v: unknown) => (isObj(v) ? v : null);
  return {
    changes: (Array.isArray(r.changes) ? r.changes : []).flatMap((c: unknown): Change[] => (isObj(c) && c.id === id && KINDS.has(c.kind) ? [{
      seq: num(c.seq), kind: c.kind as Change["kind"], by: typeof c.by === "string" ? c.by : "", began: num(c.began), at: num(c.at), before: value(c.before), after: value(c.after),
    }] : [])),
    names: new Map(Object.entries(isObj(r.names) ? r.names : {}).flatMap(([k, v]) => (typeof v === "string" ? [[k, v] as const] : []))),
    now: isObj(r.now) ? value(r.now.value) : null,
    ...(isObj(r.now) && isObj(r.now.fieldVersions) ? { wrote: Object.fromEntries(Object.entries(r.now.fieldVersions).map(([k, v]) => [k, num(v)])) } : {}),
  };
}
/** The same from the entry alone, for a Portal that keeps no changes: who changed it last, and not what. */
export function pastOf(e: CoreEntry | undefined, gone?: { by: string; at: number; seq: number }): Past {
  const v = e && isObj(e.value) ? e.value : null, changes: Change[] = [];
  if (gone) changes.push({ seq: gone.seq, kind: "gone", by: gone.by, began: gone.at, at: gone.at, before: null, after: null });
  else if (e && v) changes.push({ seq: e.seq, kind: "edit", by: e.by, began: e.at, at: e.at, before: null, after: null });
  return { changes, names: new Map(), now: v };
}

/** Who removed a record, from the room as the Portal gives it: `{tomb, by, at}` stands where it was. Without that, nobody knows. */
export function removedIn(raw: unknown, id: string): { by: string; at: number; seq: number } {
  const entries = isObj(raw) ? raw.entries : null, e = Array.isArray(entries) ? (entries as unknown[]).find((x) => isObj(x) && x.id === id) : isObj(entries) ? entries[id] : null;
  return isObj(e) && e.tomb ? { by: typeof e.by === "string" ? e.by : "", at: num(e.at), seq: num(e.seq) } : { by: "", at: 0, seq: 0 };
}

const blank = (v: unknown): boolean => v === undefined || v === null || v === "" || v === false || (Array.isArray(v) && !v.length);
const same = (a: unknown, b: unknown): boolean => (blank(a) && blank(b)) || JSON.stringify(a) === JSON.stringify(b);
/** The fields somebody changed, in the app's order, or `every` one. One that a new version of the app added empty is not a change. */
export function changedIn(t: FollowTable, before: Record<string, unknown> | null, after: Record<string, unknown> | null, every = false): { field: MadeField; value: unknown }[] {
  const as = (v: Record<string, unknown> | null) => { const e = asNow(t, { id: "", value: v ?? {}, seq: 0, by: "", at: 0 }).value; return isObj(e) ? e : {}; };
  const was = as(before), is = as(after);
  return t.fields.filter((f) => every || !same(was[f.name], is[f.name])).map((field) => ({ field, value: is[field.name] }));
}
/** "Status: Won; Due: 5 Jan 2027; Notes": what each of them holds now, or only which it was where that is long or leads elsewhere. */
export function changedWords(all: readonly { field: MadeField; value: unknown }[]): string {
  const parts = all.slice(0, FIELDS_MAX).map(({ field, value }) => {
    const v = Array.isArray(value) ? (value.length && value.every((x) => typeof x === "string") ? short(value.join(", "), 60) : value.length ? "" : "empty") : fieldValue(value, field.type);
    return v ? `${upper(field.words)}: ${v.replace(/[{}]/g, "")}` : upper(field.words);
  });
  const more = all.length - parts.length;
  return [...parts, ...(more ? [`${more} more`] : [])].join("; ");
}

/** What a record is called: as it is now, else as it was before it was removed, else as it was last seen here. */
export function nameNow(f: Pick<Follow, "name">, t: FollowTable, past: Past): string {
  const v = past.now ?? past.changes.find((c) => c.before)?.before;
  if (!v) return f.name;
  return recordName(t as unknown as MadeTable, asNow(t, { id: "", value: v, seq: 0, by: "", at: 0 }).value);
}
/** Of the record this one was joined into: what is new since then, the joining itself included. */
export function sinceJoined(past: Past, id: string): Past {
  const at = past.changes.findIndex((c) => joinedFrom(c.after).includes(id) && !joinedFrom(c.before).includes(id));
  return at < 0 ? past : { ...past, changes: past.changes.slice(0, at + 1) };
}
/** What was said of any of these records that are one now, as said of the one that is followed. */
export const saidOfAll = (comments: readonly CoreEntry[], f: Pick<Follow, "table" | "id">, ids: readonly string[]): CoreEntry[] =>
  comments.map((e) => (isObj(e.value) && e.value.t === f.table && typeof e.value.r === "string" && ids.includes(e.value.r) ? { ...e, value: { ...e.value, r: f.id } } : e));
/** Removed so long ago that nobody puts it back: there is nothing left to hear of. */
export const overFor = (past: Past, now: number): boolean => !past.now && !!past.changes[0] && past.changes[0].kind === "gone" && past.changes[0].at < now - MADE_DAYS * DAY_MS;

export interface FollowedNow { orgName: string; me: string; past: Past; /** The comments of the whole app. */ comments: readonly CoreEntry[]; people: ReadonlyMap<string, string> }
/** The rows of one record, unread, newest first. */
export function followRowsOf(f: Follow, t: FollowTable, { orgName, me, past, comments, people }: FollowedNow, now: number): InboxItem[] {
  const since = Math.max(f.at, now - MADE_DAYS * DAY_MS), key = recordKeyOf({ table: f.table, id: f.id }), name = `${nameNow(f, t, past)} in ${f.appName}`;
  const at = { account: f.account, org: f.org, orgName, workspace: bare(f.workspace), app: f.app }, who = new Map([...past.names, ...people]);
  const changes = past.changes.filter((c) => (f.seq === undefined ? c.at > since : c.seq > f.seq && c.at > now - MADE_DAYS * DAY_MS) && c.by !== me).slice(0, CHANGES_MAX).flatMap((c): InboxItem[] => {
    // Somebody who goes on with a record for a while made one change of it for the Portal, also when it was added or begun before it was asked for.
    const over = c.kind === "add" || (c.kind === "edit" && c.began <= f.at);
    if (c.kind === "add" && f.seq === undefined && c.began > f.at) return [];
    // Some of its fields put back is a change to it; the record itself put back is news of its own.
    const what = c.kind === "gone" ? "removed" as const : c.kind === "back" && !c.before && c.after ? "back" as const : "changed" as const;
    let all = what === "changed" && (c.before || c.after) && c.kind !== "add" ? changedIn(t, c.before, c.after) : [];
    if (over && f.seq !== undefined && past.wrote) {
      const since = f.seq, at = (x: MadeField) => Math.max(...[x.name, ...(t.moved?.[x.name] ?? [])].map((n) => past.wrote?.[n] ?? 0));
      if (!t.fields.some((x) => at(x) > since)) return [];
      all = changedIn(t, null, c.after ?? past.now, true).filter(({ field }) => at(field) > since && at(field) <= c.seq);
    } else if (what === "changed" && c.kind !== "add" && (c.before || c.after) && !all.length) return []; // something of the app's own, such as its place in a list
    // Somebody typing is one piece of news, and is news again once another field changes.
    const id = `${what}:${f.table}:${f.id}:${c.began}${all.length ? `:${all.map((x) => x.field.name).join(",")}` : ""}`;
    return [madeRow(at, id, whoIs(who, c.by, undefined), c.at, changedWords(all), { what, key, name })];
  });
  // What was said of a record that is gone went with it, and comes back with it.
  const said = !past.now ? [] : comments.flatMap((e): InboxItem[] => {
    const v = isObj(e.value) ? e.value : {}, words = typeof v.text === "string" ? v.text.trim() : "";
    return v.t === f.table && v.r === f.id && words && e.by !== me && e.at > since ? [madeRow(at, `said:${e.id}`, whoIs(who, e.by, v.by), e.at, words, { what: "said", key, name })] : [];
  });
  return [...changes, ...said].sort((a, b) => b.note.createdAt - a.note.createdAt || (a.key < b.key ? -1 : 1)).slice(0, MADE_MAX);
}
/** The rows made here for both reasons: an app somebody wants everything of can also have a record they asked for. */
export const together = (apps: readonly InboxItem[], records: readonly InboxItem[]): InboxItem[] => {
  const has = new Set(apps.map((i) => i.key));
  return [...apps, ...records.filter((i) => !has.has(i.key))];
};
