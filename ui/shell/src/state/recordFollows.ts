// "Tell me what is new" on a shared record of an app made with Mini: the choice, kept in the core settings, and the rows it brings to the
// inbox (recordFollowLogic.ts has the rules). Nothing is read until somebody asks for a record, and a record is read again only when
// something was written to it. It is told only what the person may read in the app: once the team, the app's sharing or the record is
// closed to them, the choice ends by itself, here and in every window. While the team can't be reached, what was read stays.
import { computed, effect, signal, untracked } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import { commentsRoom, recordOfKey, recordsRoom } from "@mini/types/recordLinks";
import { homeIn, joinedFrom } from "@mini/sdk/joinedRecords";
import { HostError, req } from "../api/client";
import { readSharing } from "./appRecordsModel";
import { scopeFor } from "./collabScope";
import { roomClosed, teamRoomPath } from "./coreRooms";
import { asRead, namesIn, roomNow, sharingRoom } from "./inboxAppsAll";
import { levelAt, madeRead } from "./inboxApps";
import { isMadeApp } from "./inboxAppsLogic";
import { keptSetting } from "./inboxKept";
import { bare, type InboxItem } from "./inboxLogic";
import { eventIn, tellMe } from "./itemDiscussions";
import { readRecord, recordAt, recordScope, sharedTables } from "./madeRecords";
import { FOLLOWS_KEY, FOLLOWS_MAX, followKey, followRowsOf, keptTable, nameNow, overFor, parseFollows, parsePast, pastOf, removedIn, saidOfAll, sinceJoined, tableKey, withFollow, withoutFollows, type Follow, type FollowTable, type Past } from "./recordFollowLogic";
import { sharedAsked } from "./sharedItems";
import { appById, contexts, eventTaps, failToast, toast } from "./store";

const kept = keptSetting(FOLLOWS_KEY, parseFollows, "Could not change what you hear about. ");
export const follows = kept.now;
/** For a window without an inbox, such as Settings of its own. Safe to call again. */
export const wireFollowList = (): void => kept.wire();

interface Team { account: string; org: string; orgName: string }
const team = signal<Team | null>(null);
const teamKey = (t: Team | null): string => (t ? `${t.account}|${bare(t.org)}` : "");
const ofTeam = (f: Pick<Follow, "account" | "org">, t: Team): boolean => f.account === t.account && bare(f.org) === bare(t.org);
/** The records the person hears about in the team whose inbox is shown, the last chosen first. */
export const followsHere = computed((): Follow[] => { const t = team.value; return t ? follows.value.list.filter((f) => ofTeam(f, t)) : []; });

// ------------------------------------------------------------------ the choice

/** An item of a view, a discussion or a row. */
export interface Which { scope: CollabScope; appId: string; key: string | null }
const at = (i: Which): Omit<Follow, "appName" | "name" | "at"> | null => {
  const on = isMadeApp(i.appId) ? recordOfKey(i.key) : null, scope = on && recordScope(i.scope);
  return on && scope?.account && scope.orgId && scope.workspaceId ? { account: scope.account, org: bare(scope.orgId), workspace: bare(scope.workspaceId), app: i.appId, table: on.table, id: on.id } : null;
};
/** Is this a record that somebody can hear about, by itself? */
export const followable = (i: Which): boolean => at(i) !== null;
export const followed = (i: Which): boolean => { const f = at(i), k = f && followKey(f); return !!k && follows.value.list.some((x) => followKey(x) === k); };
/** The one a row made here is about, while it is followed. */
export const followOf = (it: Pick<InboxItem, "account" | "org">, workspace: string | null | undefined, app: string, key: string | undefined): Follow | undefined => {
  const on = recordOfKey(key), k = on && workspace ? followKey({ account: it.account, org: it.org, workspace, app, ...on }) : "";
  return follows.value.list.find((x) => followKey(x) === k);
};

export const stopFollowing = async (f: Follow): Promise<boolean> => kept.save(withoutFollows(follows.peek(), new Set([followKey(f)])));
/** Of a record that is followed already, asked for in the app: that it is, and the way out. */
const already = (i: Which & { title?: string }): void => { toast(`You hear what is new in ${i.title?.trim() || "this record"} already`, { icon: "bell", private: true, action: "Stop", onAction: () => { void follow(i, false); } }); };
/** The button on a record: what is new on it comes to the inbox, or no longer does. It says once where to look, and how to end it. */
export async function follow(i: Which & { title?: string }, on: boolean): Promise<boolean> {
  const f = at(i);
  if (!f) return false;
  if (!on) { tellMe(i as Which & { key: string }, false); return !followed(i) || kept.save(withoutFollows(follows.peek(), new Set([followKey(f)]))); }
  try {
    const found = await recordAt(i.appId, i.key ?? "");
    if (!found) throw new Error("This app does not say what its records hold. Update it, and try again.");
    if (follows.peek().list.length >= FOLLOWS_MAX && !followed(i)) throw new Error(`You hear about ${FOLLOWS_MAX} records already. Stop one of them in Settings, under Notifications.`);
    const scope = recordScope(i.scope), now = scope && !followed(i) ? await readRecord(scope, found.table, f.id).catch(() => null) : null;
    const appName = appById.peek().get(i.appId)?.manifest.name ?? found.table.app, name = i.title?.trim() || found.table.one;
    const next: Follow = { ...f, appName: appName.slice(0, 80), name: name.slice(0, 120), at: Date.now(), ...(now ? { seq: now.seq } : {}) };
    if (!await kept.save(withFollow(follows.peek(), next, found.table))) return false;
    tellMe(i as Which & { key: string }, true);
    const quiet = levelAt({ account: f.account, org: f.org, app: f.app }) === "none";
    toast(quiet ? `${name}: what is new waits in your inbox under Muted, because ${appName} sends you nothing` : `What teammates change in ${name} now comes to your inbox`, { icon: "bell", private: true, action: "Stop", onAction: () => { void follow(i, false); } });
    return true;
  } catch (e) { failToast(e); return false; }
}

// ------------------------------------------------------------------ the rows

const found = signal<{ team: string; rows: ReadonlyMap<string, InboxItem[]> }>({ team: "", rows: new Map() });
/** The rows of the records followed in the team in front, with what was read of them. */
export const recordRows = computed((): InboxItem[] => {
  const t = team.value, { rows } = found.value, read = madeRead.value;
  return !t || found.value.team !== teamKey(t) ? [] : followsHere.value.flatMap((f) => rows.get(followKey(f)) ?? []).map((it) => asRead(it, read));
});

/** What was read of a record. Kept while the team cannot be reached. */
const pasts = new Map<string, { past: Past; fresh: boolean }>();
/** Nothing more to hear: the person may not see it any more, or it went for good. */
const OVER = Symbol("over");
type Looked = typeof OVER | { rows: InboxItem[]; name: string } | null;

/** The person's workspace, or `OVER` when their account is connected and it is not among theirs; null while that can't be told. */
function placeOf(f: Follow): CollabScope | typeof OVER | null {
  const tree = contexts.peek(), account = tree?.accounts.find((a) => a.id === f.account);
  if (!tree || !account) return null;
  const org = account.orgs.find((o) => bare(o.id) === bare(f.org)), w = org?.workspaces.find((x) => bare(x.id) === bare(f.workspace));
  const scope = org && w ? scopeFor({ ...tree, active: { account: f.account, org: org.id, workspace: w.id } }, "team") : null;
  if (scope?.kind === "workspace" && scope.capabilities.canRead) return scope;
  return account.status === "online" ? OVER : null;
}
async function readPast(scope: CollabScope, f: Follow, room: string): Promise<Past | typeof OVER | null> {
  const k = followKey(f), have = pasts.get(k);
  if (have?.fresh) return have.past;
  const mine = { past: have?.past ?? { changes: [], names: new Map(), now: null }, fresh: true };
  pasts.set(k, mine); // one written to while it is read is marked again, and read once more
  const get = async (action: string, extra: Record<string, string> = {}): Promise<unknown> => { const path = teamRoomPath(scope, f.app, room, action, extra); if (!path) throw new Error("no room"); return req<unknown>("GET", path); };
  try {
    let raw: unknown = null;
    try { raw = await get("/past", { id: f.id }); } catch (e) { if (!roomClosed(e)) throw e; }
    let past = raw ? parsePast(raw, f.id) : null;
    // A Portal that keeps no changes, or does not say who removed one to somebody who may only look: the room itself still says so.
    if (!past || (!past.now && past.changes[0]?.kind !== "gone")) {
      const { entries, is } = await roomNow(scope, f.app, room);
      if (is === "closed") return OVER;
      if (is === "away") throw new Error("away");
      const here = entries.find((e) => e.id === f.id), gone = here ? undefined : removedIn(await get(""), f.id);
      const seen = pastOf(here, gone);
      past = past ? { ...past, now: seen.now, changes: [...seen.changes.filter((c) => c.kind === "gone"), ...past.changes] } : seen;
    }
    mine.past = past;
    return past;
  } catch (e) {
    if (e instanceof HostError && roomClosed(e)) return OVER;
    mine.fresh = false;
    return have?.past ?? null;
  }
}
/** The record one of those followed was joined into, by `followKey`. */
const homes = new Map<string, Follow>();
async function lookAt(t: Team, f: Follow, table: FollowTable): Promise<Looked> {
  const scope = placeOf(f);
  if (scope === OVER || !scope) return scope;
  const sharing = await roomNow(scope, f.app, sharingRoom(table.team));
  if (sharing.is === "away" && !sharing.entries.length) return null;
  // Records stay in the rooms when sharing stops: from then on they are nobody's news.
  if (sharing.is === "closed" || !readSharing(sharing.entries).on) return OVER;
  const room = recordsRoom(table.team, table.table), own = await readPast(scope, f, room);
  if (own === OVER || !own) return own;
  // Joined into another record: what is new there is the news of this one, under its own name, so that it is itself again once that is undone.
  const home = own.now ? undefined : homeIn((await roomNow(scope, f.app, room)).entries, f.id), into = home && { ...f, id: home.id }, was = own.changes.find((c) => c.before)?.before ?? {};
  if (into) homes.set(followKey(f), into); else homes.delete(followKey(f));
  const read = into ? await readPast(scope, into, room) : own;
  if (read === OVER || !read) return read;
  const past = into ? sinceJoined(read, f.id) : read;
  if (overFor(past, Date.now())) return OVER;
  // Both were asked for: the one that stays tells it.
  if (into && follows.peek().list.some((x) => followKey(x) === followKey(into))) return { rows: [], name: nameNow(f, table, { ...own, now: was }) };
  const all = (await roomNow(scope, f.app, commentsRoom(table.team))).entries, people = await namesIn(scope), comments = into ? saidOfAll(all, f, joinedFrom(home?.value).concat(into.id)) : all;
  return { rows: followRowsOf(f, table, { orgName: t.orgName, me: scope.self?.id ?? "", past, comments, people }, Date.now()), name: nameNow(f, table, past) };
}

/** Several people write at once, and one person types on: one look for all of it. At most so many records are read at a time. */
const SOON_MS = 800, PAUSE_MS = 3_000, AT_ONCE = 4;
/** The last look begun, and the last one shown: with a team that never pauses, one that is overtaken still shows until the next is done. */
let turn = 0, shown = 0, last = 0, soonSet = false;
async function look(): Promise<void> {
  last = Date.now();
  const mine = ++turn, t = team.peek(), all = untracked(() => followsHere.value), was = found.peek();
  if (!t || !all.length) { shown = mine; if (was.rows.size) found.value = { team: teamKey(t), rows: new Map() }; return; }
  // The app may not be in the workspace in front: then what its records hold is known from when it was.
  const live = await sharedTables().catch(() => []), known = follows.peek().tables;
  const tables = new Map(all.map((f): [string, FollowTable | undefined] => { const k = tableKey(f); return [k, live.find((x) => x.appId === f.app && x.table === f.table) ?? known[k]]; }));
  const looked = new Map<string, Looked>(), queue = [...all];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let f = queue.shift(); f; f = queue.shift()) { const table = tables.get(tableKey(f)); looked.set(followKey(f), table ? await lookAt(t, f, table).catch(() => null) : null); }
  }));
  if (mine < shown || teamKey(team.peek()) !== teamKey(t)) return;
  shown = mine;
  const before = was.team === teamKey(t) ? was.rows : new Map<string, InboxItem[]>();
  found.value = { team: teamKey(t), rows: new Map(all.flatMap((f): [string, InboxItem[]][] => { const k = followKey(f), r = looked.get(k); return r === OVER ? [] : [[k, r ? r.rows : before.get(k) ?? []]]; })) };
  await keep(looked, tables);
}
/** What came to an end is let go of, and what is called or built otherwise now is kept as it is. */
async function keep(looked: ReadonlyMap<string, Looked>, tables: ReadonlyMap<string, FollowTable | undefined>): Promise<void> {
  const now = follows.peek(), over = new Set([...looked].flatMap(([k, r]) => (r === OVER ? [k] : [])));
  for (const k of over) pasts.delete(k);
  let next = over.size ? withoutFollows(now, over) : now;
  const list = next.list.map((f) => { const r = looked.get(followKey(f)); return r && r !== OVER && r.name.trim() && r.name.slice(0, 120) !== f.name ? { ...f, name: r.name.slice(0, 120) } : f; });
  const told = Object.fromEntries(Object.entries(next.tables).map(([k, v]) => { const x = tables.get(k); return [k, x ? keptTable(x) : v]; }));
  next = { list, tables: told };
  if (JSON.stringify(next) !== JSON.stringify(now)) await kept.save(next);
}
/** Somebody taken out of the workspace in front finds themselves in their own: its team is not looked at any more, and what they chose there
 * would wait to go on. So the choices of every team are held against where the person is now: each once for what the account holds, so that
 * one that can't be kept is tried again when that changes, and not over and over. */
let heldTo: typeof contexts.value = null;
const letGo = new Set<string>();
function endGone(): void {
  if (contexts.peek() !== heldTo) { heldTo = contexts.peek(); letGo.clear(); }
  const over = new Set(follows.peek().list.filter((f) => !letGo.has(followKey(f)) && placeOf(f) === OVER).map(followKey));
  if (!over.size) return;
  for (const k of over) { letGo.add(k); pasts.delete(k); }
  void kept.save(withoutFollows(follows.peek(), over));
}
const soon = (): void => {
  if (soonSet) return;
  soonSet = true;
  setTimeout(() => { soonSet = false; void look(); }, Math.max(SOON_MS, last + PAUSE_MS - Date.now()));
};

function onEvent(ev: MiniEvent): void {
  const all = untracked(() => followsHere.value);
  if (!all.length) return;
  if (ev.type === "portal.collab.ops") {
    const target = (ev.target as { id?: unknown } | undefined)?.id, data = ev.data as { ops?: unknown } | undefined;
    const ids = Array.isArray(data?.ops) ? new Set((data.ops as { id?: unknown }[]).map((o) => o?.id)) : null;
    for (const f of all) {
      const table = follows.peek().tables[tableKey(f)], scope = table && typeof target === "string" && target.startsWith(`${f.app}/${table.team}.`) ? placeOf(f) : null;
      if (!table || !scope || scope === OVER || !eventIn(ev, scope)) continue;
      const room = String(target).slice(f.app.length + 1), of = [f, ...[homes.get(followKey(f)) ?? []].flat()], mine = of.flatMap((x) => pasts.get(followKey(x)) ?? []), access = room === sharingRoom(table.team);
      if (mine.length && (access || (room === recordsRoom(table.team, table.table) && (!ids || of.some((x) => ids.has(x.id)))))) { for (const p of mine) p.fresh = false; soon(); }
      else if (room === commentsRoom(table.team)) soon();
    }
  } else if (ev.type === "contexts.changed" || ev.type === "portal.resync" || ev.type === "events.lagged" || ev.type === "apps.changed") { for (const p of pasts.values()) p.fresh = false; soon(); }
}

let wired = false;
/** `front` is the team whose inbox is shown. Called after `wireMade`, which hears of a written room first. Safe to call twice. */
export function wireFollows(front: () => Team | null): void {
  if (wired) return;
  wired = true;
  kept.wire();
  eventTaps.add(onEvent);
  effect(() => { const t = front(); if (teamKey(t) !== teamKey(team.peek())) { pasts.clear(); team.value = t; } });
  effect(() => {
    const ask = sharedAsked.value;
    if (ask?.act !== "follow") return;
    sharedAsked.value = null;
    untracked(() => { if (followed(ask.view)) already(ask.view); else void follow(ask.view, true); });
  });
  effect(() => { void contexts.value; void follows.value; untracked(endGone); });
  const chosen = computed(() => followsHere.value.map((f) => `${followKey(f)} ${f.at}`).join("\n"));
  effect(() => { void team.value; void chosen.value; untracked(() => { void look(); }); });
}
