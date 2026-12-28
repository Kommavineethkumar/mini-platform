// `mini.appRecords` (CONTRACT § 5, "Records of the team's own apps"): one of Mini's own apps shows, together, the records that apps made
// in Builder share with a workspace, and changes one of them there. The window reads and writes those apps' own rooms with the person's
// own access, so the Portal decides what they may see and change, as in the app itself. Only the apps in `ASKERS` are answered: an app
// somebody made reads other apps through `mini.sharedData`, which asks the person. Which workspace it is comes from the frame, never
// from the message. Nothing read here is stored or logged, and the app's own examples are left out.
import { isArchived } from "@mini/types/archivedRecords";
import * as MINI from "@mini/types/appIds";
import { effect, signal } from "@preact/signals";
import { atLeast, isLevel, isOwn, readRoles, type TeamLevel, type TeamRoles } from "@mini/sdk/team-roles";
import type { CollabScope, Context, MiniEvent } from "@mini/types";
import { recordTimes } from "@mini/types/recordTimes";
import { APP_RECORDS, NO_APP_RECORDS, type AppFieldValue, type AppRecordKind, type AppRecordChanged, type AppRecordsRead } from "@mini/types/appRecords";
import { api, req } from "../api/client";
import { allFrames, handleCentrally, post, type FrameCtx } from "../frame/bridge";
import { alongside, checkedFields, declaredKinds, movedOn, readSharing, rememberedKey, settled, toRecord, type Declared } from "./appRecordsModel";
import { appCollabMode, scopeFor } from "./collabScope";
import { parseCoreDoc, readTeamRoom, roomClosed, teamRoomPath, type CoreAnswer, type CoreDoc, type CoreEntry } from "./coreRooms";
import { peopleOf } from "./firstDayStore";
import { eventIn } from "./itemDiscussions";
import { afterRead, missedOps } from "./itemDiscussionsLogic";
import { liveFrames } from "./liveFrames";
import { changed, comesBack, keepComing, refused, sharedTables } from "./madeRecords";
import { selfWindowId } from "./runtimeBus";
import { apps, connection, contexts, eventTaps } from "./store";
import { appsIn } from "./takeStore";

/** Mini's own apps that may ask. */
const ASKERS: ReadonlySet<string> = new Set([MINI.tables]);
export const mayAskRecords = (appId: string): boolean => ASKERS.has(appId);
/** Apps looked at together, how long what they share is believed without looking, and how long several changes are told as one. */
const LANES = 6, SHARES_MS = 15_000, TELL_MS = 120, RETRY_MS = 20_000, /** A refusal is believed this long: somebody may give the right to change meanwhile. */ LOOK_ONLY_MS = 120_000;
/** Lists kept live for one view; the one asked for longest ago goes first. */
const MOST_LISTS = 40;

type Asker = Pick<FrameCtx, "appId" | "context">;
export interface Place { scope: CollabScope; context: { workspace: string; account?: string; org?: string } }
/** A workspace of a team that this person is in, also with a project along: made apps share with the whole workspace. Null for any other. */
export function placeAt(at: Context, appId: string): Place | null {
  const tree = contexts.peek();
  if (!tree) return null;
  const context = { workspace: at.workspace, ...(at.account ? { account: at.account } : {}), ...(at.org ? { org: at.org } : {}) };
  const scope = scopeFor({ ...tree, active: context }, appCollabMode.peek()[appId]);
  return scope && scope.kind === "workspace" && scope.capabilities.canRead ? { scope, context } : null;
}
/** The workspace the view is in. Null in a personal one, and for an app that is not answered. */
export const placeFor = (from: Asker): Place | null => (mayAskRecords(from.appId) && from.context ? placeAt(from.context, from.appId) : null);
/** Where the views look that are not told by the workspace they are in: a project's page (state/projectPins.ts). */
const elsewhere = new WeakMap<FrameCtx, Context>();
const lookedAt = (ctx: FrameCtx): Place | null => { const at = elsewhere.get(ctx); return at ? placeAt(at, ctx.appId) : placeFor(ctx); };

// ---------------------------------------------------------------- which apps share what
interface Shares { at: number; found: Promise<Shared[] | null> }
export interface Shared extends Declared { key: string; people: readonly string[]; /** Everybody who ever used them, also those who left. */ who: readonly { id: string; name: string }[]; /** How far each of them goes, where somebody said that. */ roles: TeamRoles | null }
const shares = new Map<string, Shares>();
/** The key of an app that does not say it, by app and version: found once. */
const keys = new Map<string, string>();

async function lookUpKey(app: string, version: string, { context }: Place): Promise<string | undefined> {
  const id = `${app}@${version}`, have = keys.get(id);
  if (have) return have;
  const { token } = await api.appToken(app, { id: "records", instance: "records", context }), expectedWorkspace = context.workspace;
  const [inUse, all] = await Promise.all([
    api.capAs<{ value?: unknown }>(token, "storage.kv", "get", { key: "team/v1/in-use", expectedWorkspace }), api.capAs<{ keys?: unknown }>(token, "storage.kv", "list", { prefix: "team/v1/", expectedWorkspace }),
  ]);
  const key = rememberedKey(inUse?.value, Array.isArray(all?.keys) ? all.keys.filter((k): k is string => typeof k === "string") : []);
  if (key) keys.set(id, key);
  return key;
}

type Declares = { app: string; version: string; all: Declared[] };
const declares = (a: { id: string; manifest: { name: string; version: string; actions?: unknown } }): Declares[] => {
  const all = declaredKinds(a.id, a.manifest.name, a.manifest.actions);
  return all.length ? [{ app: a.id, version: a.manifest.version, all }] : [];
};
/** What one app shares there. Throws where nobody could be asked. */
async function sharesOf(place: Place, { app, version, all }: Declares): Promise<Shared[]> {
  const key = all.find((d) => d.key)?.key ?? (await lookUpKey(app, version, place));
  const said = key ? await readTeamRoom(place.scope, app, `${key}.sharing`) : [], sharing = readSharing(said), roles = readRoles(Object.fromEntries(said.map((e) => [e.id, e])));
  return key && sharing.on ? all.map((d) => ({ ...d, key, people: sharing.people, who: sharing.who, roles })) : [];
}

async function look(place: Place): Promise<Shared[]> {
  const queue = (await appsIn(place.context)).filter((a) => a.enabled && !a.id.startsWith("dev.mini.")).flatMap(declares);
  const out: Shared[] = [];
  let asked = 0, failed = 0;
  const lane = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      asked++;
      try { out.push(...(await sharesOf(place, next))); } catch (e) { if (!roomClosed(e)) failed++; }
    }
  };
  await Promise.all(Array.from({ length: LANES }, lane));
  // Every one of them out of reach is a Portal that does not answer, not a team that shares nothing.
  if (asked && failed === asked) throw new Error("The workspace could not be reached.");
  return out.sort((a, b) => a.kind.appName.localeCompare(b.kind.appName) || a.kind.many.localeCompare(b.kind.many)).slice(0, APP_RECORDS.kinds);
}
/** What the apps here share. Null when nobody could be asked. */
export function sharedHere(place: Place, fresh = false): Promise<Shared[] | null> {
  const id = place.scope.key, have = shares.get(id);
  if (have && !fresh && Date.now() - have.at < SHARES_MS) return have.found;
  const found = look(place).catch(() => { if (shares.get(id)?.found === found) shares.delete(id); return null; });
  shares.set(id, { at: Date.now(), found });
  return found;
}

// ---------------------------------------------------------------- the lists
export interface List { id: string; scope: CollabScope; app: string; table: string; room: string; head: number; entries: ReadonlyMap<string, CoreEntry>; state: "new" | "ready" | "offline" | "unshared"; reading?: Promise<void>; again?: boolean; /** How far this person goes with the records of that app, where its people chose that and the Portal says it. */ can?: TeamLevel; /** When the Portal said that this person may only look. */ lookOnly?: number; retry?: ReturnType<typeof setTimeout> }
const lists = new Map<string, List>();
/** Which views look at which lists, by list, the one asked for last at the end. */
const askers = new Map<FrameCtx, Set<string>>();
const itself = (e: CoreEntry): CoreEntry => e;

const news = new Map<string, ReturnType<typeof setTimeout>>();
/** Tell the views that look at a list. Many changes at once are one message. */
export function tell(list: List): void {
  if (news.has(list.id)) return;
  news.set(list.id, setTimeout(() => {
    news.delete(list.id);
    for (const [ctx, ids] of askers) if (ids.has(list.id)) post(ctx, { type: "appRecords.changed", app: list.app, table: list.table });
  }, TELL_MS));
}
/** Tell the views of a workspace, or all, that the apps may share other things now. */
function tellKinds(scope?: CollabScope): void {
  if (scope) shares.delete(scope.key); else shares.clear();
  for (const ctx of askers.keys()) if (!scope || lookedAt(ctx)?.scope.key === scope.key) post(ctx, { type: "appRecords.changed" });
}

/** Read what is new in a list. One read at a time: a change that comes while it is under way is read after it. */
export function read(list: List): Promise<void> {
  if (list.reading) { list.again = true; return list.reading; }
  const go = async () => {
    do {
      list.again = false;
      const since = list.state === "ready" || list.state === "offline" ? list.head : 0, path = teamRoomPath(list.scope, list.app, list.room, "", since ? { since: String(since) } : {});
      try {
        const raw = path ? await req<{ made?: { can?: unknown } } | null>("GET", path) : null, doc: CoreDoc = parseCoreDoc(raw), can = raw?.made?.can;
        // A level nobody knows gives a look, as in the Portal. One that says nothing knows no levels.
        Object.assign(list, afterRead(list, since, doc, itself), { state: "ready", can: raw?.made ? (isLevel(can) ? can : "view") : undefined });
      } catch (e) {
        if (roomClosed(e)) Object.assign(list, { state: "unshared", head: 0, entries: new Map() });
        else {
          list.state = "offline";
          clearTimeout(list.retry);
          list.retry = setTimeout(() => { if (lists.get(list.id) === list) void read(list).then(() => { if (list.state !== "offline") tell(list); }); }, RETRY_MS);
        }
      }
    } while (list.again);
  };
  list.reading = go().finally(() => { list.reading = undefined; });
  return list.reading;
}
export const listOf = (scope: CollabScope, { kind, key }: Pick<Shared, "kind" | "key">): List => roomOf(scope, kind.app, `${key}.t-${kind.table}`, kind.table);
/** One of an app's own rooms, kept in step like a list of its records. */
export function roomOf(scope: CollabScope, app: string, room: string, table: string): List {
  const id = `${scope.key}|${app}|${room}`, have = lists.get(id);
  if (have) { have.scope = scope; return have; }
  const list: List = { id, scope, app, table, room, head: 0, entries: new Map(), state: "new" };
  lists.set(id, list);
  return list;
}
/** This view looks at a list: it is told when there is news. */
function follow(ctx: FrameCtx, list: List): void {
  const mine = askers.get(ctx) ?? new Set<string>();
  mine.delete(list.id); mine.add(list.id);
  for (const id of [...mine].slice(0, Math.max(0, mine.size - MOST_LISTS))) mine.delete(id);
  askers.set(ctx, mine);
}
/** This view looks at this place, and there at these lists and no others. Without lists: at the ones it had. */
export function lookOnlyAt(ctx: FrameCtx, at: Context, these?: readonly List[]): void { elsewhere.set(ctx, at); if (these || !askers.has(ctx)) askers.set(ctx, new Set((these ?? []).map((l) => l.id))); }

/** Whether this person may change records here at all, and this one. The Portal decides; this is so nobody is offered what it would refuse. */
export const mayWriteIn = (list: List): boolean => list.scope.capabilities.canWrite && atLeast(list.can ?? "edit", "add") && !(Date.now() - (list.lookOnly ?? 0) < LOOK_ONLY_MS);
const isLocked = (list: List, e: CoreEntry): boolean => list.can === "add" && !isOwn((e.value ?? {}) as Record<string, unknown>, e.by, list.scope.self?.id ?? "");

/** Who can be named on a record: everyone in the workspace, and those who use the app. */
const members = signal<ReadonlyMap<string, readonly string[]>>(new Map());
async function namesIn(scope: CollabScope): Promise<readonly string[]> {
  const have = members.peek().get(scope.key);
  if (have) return have;
  const all = await peopleOf(scope, scope.self?.id ?? "").then((m) => m.map((x) => x.name), () => null);
  if (all) members.value = new Map(members.peek()).set(scope.key, all);
  return all ?? [];
}

/** Known to be out of reach: the view says so at once, not when a change fails. */
export const isAway = (scope: CollabScope): boolean => connection.peek() !== "online" || contexts.peek()?.accounts.find((a) => a.id === scope.account)?.status === "offline";
const findShared = async (place: Place, of: { app: string; table: string }, fresh = false): Promise<Shared | null | undefined> => {
  const all = await sharedHere(place, fresh);
  return all?.find((s) => s.kind.app === of.app && s.kind.table === of.table);
};

export async function readRecords(ctx: FrameCtx, of: { app: string; table: string }): Promise<AppRecordsRead> {
  const place = placeFor(ctx);
  if (!place) return { ...NO_APP_RECORDS, state: "none" };
  const { scope } = place, shared = await findShared(place, of);
  if (!shared) return { ...NO_APP_RECORDS, state: shared === null ? "failed" : "unshared" };
  const list = listOf(scope, shared);
  follow(ctx, list);
  if (list.state !== "ready") await read(list);
  if (list.state === "unshared") return { ...NO_APP_RECORDS, state: "unshared" };
  if (list.state === "offline" && !list.head) return NO_APP_RECORDS;
  const records = [...list.entries.values()].filter((e) => !isArchived(e.value)).sort((a, b) => a.seq - b.seq).flatMap((e) => { const r = toRecord(shared.kind, settled(e, shared)); return r ? [isLocked(list, e) ? { ...r, locked: true as const } : r] : []; }).slice(-APP_RECORDS.records);
  return { state: list.state === "ready" && !isAway(scope) ? "ready" : "offline", records, mayWrite: mayWriteIn(list), people: [...new Set([...(await namesIn(scope)), ...shared.people])].slice(0, APP_RECORDS.people) };
}

/** How long the launcher waits to hear whether an app's records are shared, before it goes on as if they were not. */
const ADD_WAIT_MS = 4_000;
/** The records an app's "Add" command (`<stem>.add.v1`) would add to, where they are shared with the workspace the person is in, and whether they may add one. Null where they are not, or nobody could be asked. */
export async function sharedToAdd(appId: string, stem: string): Promise<{ many: string; may: boolean } | null> {
  const at = contexts.peek()?.active, place = at ? placeAt(at, appId) : null;
  if (!place) return null;
  const find = async () => {
    const app = (await appsIn(place.context)).find((a) => a.id === appId);
    if (!app) return null;
    const { id, manifest } = app, actions = (manifest.actions as { id?: unknown }[] | undefined)?.filter((a) => String(a?.id).startsWith(`${stem}.`));
    const of = declares({ id, manifest: { ...manifest, actions } })[0], shared = of && (await sharesOf(place, of))[0];
    if (!shared) return null;
    const list = listOf(place.scope, shared);
    await read(list);
    return list.state === "unshared" ? null : { many: shared.kind.many, may: mayWriteIn(list) };
  };
  return Promise.race([find().catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ADD_WAIT_MS))]);
}

// ---------------------------------------------------------------- changing one
export const session = `records-${selfWindowId()}`.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 100);
export interface Change { app: string; table: string; record: string; fields: Record<string, AppFieldValue>; expect?: Record<string, AppFieldValue> }

export async function changeRecord(from: Asker, c: Change): Promise<AppRecordChanged> {
  const no = (says: string): AppRecordChanged => ({ ok: false, says }), place = placeFor(from), shared = place && (await findShared(place, c));
  if (!place || shared === null) return no("The workspace could not be reached. Nothing was changed.");
  if (!shared) return no("These records are not shared here any more.");
  const { kind } = shared, only = `You can look at the ${kind.many} of ${kind.appName}, not change them.`, own = `In ${kind.appName} you can change the ${kind.many} you added, not other people’s.`, unreached = `${kind.appName} could not be reached. Nothing was changed.`;
  if (!place.scope.capabilities.canWrite) return no(only);
  const checked = checkedFields(kind, c.fields);
  if (!checked.ok) return checked;
  const list = listOf(place.scope, shared), path = teamRoomPath(place.scope, kind.app, list.room, "/ops");
  // A teammate may write between the read and this one: look again then, a few times.
  for (let turn = 0; turn < 3; turn++) {
    await read(list);
    if (list.state === "unshared") return no(`${kind.appName} does not share its ${kind.many} with you any more.`);
    const kept = list.entries.get(c.record), now = kept && settled(kept, shared), is = now && toRecord(kind, now);
    if (list.state !== "ready" || !path) return no(unreached);
    if (!now || !is) return no(`That ${kind.one} is not in ${kind.appName} any more.`);
    if (!atLeast(list.can ?? "edit", "add")) { tell(list); return no(only); }
    if (isLocked(list, now)) return no(own);
    const moved = movedOn(kind, now, c.expect);
    if (moved) { tell(list); return no(`Somebody changed “${moved.words.charAt(0).toUpperCase()}${moved.words.slice(1)}” of “${String(is.fields[kind.title] ?? kind.one).slice(0, 80)}” first. It is here now.`); }
    const times = recordTimes();
    times.here(c.record, kept?.value as Record<string, unknown>);
    const from = now.value as Record<string, unknown>, to = { ...from, ...checked.fields, ...alongside(checked.fields, shared.moved) };
    const why = refused(place.scope, kind.app, kind.table, c.record, { fields: kind.fields, ...(shared.says ? { says: shared.says } : {}) }, to, from);
    if (why) return no(why);
    try {
      // Finished here is finished: what comes back comes back (state/madeRecords.ts).
      const table = (await sharedTables().catch(() => [])).find((t) => t.appId === kind.app && t.table === kind.table), comes = table ? await comesBack(place.scope, table, c.record, from, to) : { value: to };
      const r = await keepComing(comes, c.record, now.seq, times, (ops) => req<CoreAnswer | null>("POST", path, { session, ops })), took = Array.isArray(r?.applied) ? r.applied.find((a) => a.i === 0) : undefined, value = times.sent(c.record, comes.value);
      // Who may change what was chosen anew a moment ago: what is known here is not it any more.
      if (!took && Array.isArray(r?.rejected) && r.rejected[0]?.code === "not_yours") { await read(list); tell(list); return no(atLeast(list.can ?? "view", "add") ? own : only); }
      if (!took) continue;
      if ((list.entries.get(c.record)?.seq ?? 0) < took.seq) list.entries = new Map(list.entries).set(c.record, { id: c.record, value, seq: took.seq, by: place.scope.self?.id ?? "", at: Date.now() });
      changed(place.scope, kind.app, kind.table, c.record, from);
      if (comes.value !== to) await read(list);
      tell(list);
      return { ok: true };
    } catch (e) {
      if (!roomClosed(e)) return no(unreached);
      list.lookOnly = Date.now();
      tell(list);
      return no(only);
    }
  }
  return no(`Somebody else is changing that ${kind.one} right now. Try again.`);
}

// ---------------------------------------------------------------- keeping step
export function onRecordsEvent(ev: MiniEvent): void {
  if (ev.type === "portal.resync" || ev.type === "events.lagged") {
    const mine = [...lists.values()].filter((l) => ev.type === "events.lagged" || !ev.account || ev.account === l.scope.account);
    for (const l of mine) void read(l).then(() => tell(l));
    if (mine.length) tellKinds();
    return;
  }
  if (ev.type !== "portal.collab.ops" || !askers.size) return;
  const target = ev.target && typeof ev.target === "object" ? (ev.target as { id?: unknown }).id : undefined;
  if (typeof target !== "string") return;
  for (const l of lists.values()) {
    if (target !== `${l.app}/${l.room}` || !eventIn(ev, l.scope)) continue;
    const data = ev.data && typeof ev.data === "object" ? (ev.data as { ops?: unknown }) : {}, doc = parseCoreDoc(data);
    // A large change comes without its content, and one we have no start for cannot be put in its place: read them.
    if (!Array.isArray(data.ops) || l.reading || l.state !== "ready" || missedOps(l.head, doc, data.ops.length)) void read(l).then(() => tell(l));
    else { Object.assign(l, afterRead(l, l.head, doc, itself)); tell(l); }
  }
  // An app began to share its records or stopped, or somebody said who can do what with them.
  if (!/\/[a-z0-9]{2,16}\.sharing$/.test(target)) return;
  for (const l of lists.values()) if (target.startsWith(`${l.app}/`) && eventIn(ev, l.scope)) void read(l).then(() => tell(l));
  for (const ctx of askers.keys()) { const scope = lookedAt(ctx)?.scope; if (scope && eventIn(ev, scope)) { tellKinds(scope); return; } }
}

let wired = false;
/** Idempotent. */
export function wireAppRecords(): void {
  if (wired) return;
  wired = true;
  handleCentrally("appRecords.kinds", (ctx, msg) => {
    const place = placeFor(ctx);
    if (place && !askers.has(ctx)) askers.set(ctx, new Set());
    void (place ? sharedHere(place) : Promise.resolve([])).then((all): readonly AppRecordKind[] | null => all?.map((s) => s.kind) ?? null).then((kinds) => post(ctx, { type: "appRecords.kinds.result", re: msg.id, kinds }));
  });
  handleCentrally("appRecords.read", (ctx, msg) => { void readRecords(ctx, msg).catch(() => NO_APP_RECORDS).then((read) => post(ctx, { type: "appRecords.read.result", re: msg.id, read })); });
  handleCentrally("appRecords.change", (ctx, { id, type: _type, ...c }) => {
    void changeRecord(ctx, c).catch((): AppRecordChanged => ({ ok: false, says: "It could not be changed. Try again." })).then((answer) => post(ctx, { type: "appRecords.change.result", re: id, answer }));
  });
  eventTaps.add(onRecordsEvent);
  // A view that closed looks at nothing any more, and a list nobody looks at is not kept.
  effect(() => {
    void liveFrames.value;
    const open = new Set(allFrames());
    for (const ctx of askers.keys()) if (!open.has(ctx)) askers.delete(ctx);
    const wanted = new Set([...askers.values()].flatMap((ids) => [...ids]));
    for (const [id, l] of lists) if (!wanted.has(id)) { clearTimeout(l.retry); lists.delete(id); }
  });
  // An account that lost its Portal, or found it again: its lists say so, and are read once more when it is back.
  let lost = "";
  effect(() => {
    const now = (contexts.value?.accounts ?? []).filter((x) => x.status === "offline").map((x) => x.id).join("\n"), before = lost;
    if (now === before) return;
    lost = now;
    const had = before.split("\n"), has = now.split("\n");
    queueMicrotask(() => { for (const l of lists.values()) if (l.scope.account && had.includes(l.scope.account) !== has.includes(l.scope.account)) void (has.includes(l.scope.account) ? Promise.resolve() : read(l)).then(() => tell(l)); });
  });
  // An app that was added, updated or taken away, and the way back online.
  let was = "", online = connection.peek() === "online";
  effect(() => {
    const now = apps.value.filter((a) => !a.id.startsWith("dev.mini.")).map((a) => `${a.id}@${a.manifest.version}${a.enabled ? "" : "-"}`).join(), on = connection.value === "online", back = on && !online;
    if (now === was && !back) { online = on; return; }
    was = now; online = on;
    if (askers.size) queueMicrotask(() => { tellKinds(); if (back) for (const l of lists.values()) void read(l).then(() => tell(l)); });
  });
}

/** For tests: forget everything this window holds. */
export function resetAppRecordsForTests(): void { for (const l of lists.values()) clearTimeout(l.retry); for (const t of news.values()) clearTimeout(t); shares.clear(); keys.clear(); lists.clear(); askers.clear(); news.clear(); members.value = new Map(); }
