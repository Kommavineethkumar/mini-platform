// "Everything" of a made app in the inbox: what teammates add to its shared records and say of them, in every workspace of the
// organisation that this person is in. The Portal tells nobody of these, so the rows are made here, from rooms the person can read in the
// app anyway (inboxAppsLogic.ts `rowsMade`). Nothing is read until somebody asks for it, and a room is read again only when it was written.
import { computed, effect, signal, untracked } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import type { CoreEntry } from "@mini/types/coreRoom";
import { commentsRoom, recordsRoom } from "@mini/types/recordLinks";
import { readSharing } from "./appRecordsModel";
import { scopeFor } from "./collabScope";
import { readTeamRoom, roomClosed } from "./coreRooms";
import { membersIn } from "./firstDayStore";
import { choiceKey, rowsMade, type AppChoice, type Followed } from "./inboxAppsLogic";
import { appChoices, followed, keepFollowed, madeRead } from "./inboxApps";
import { bare, madeOf, type InboxItem } from "./inboxLogic";
import { eventIn } from "./itemDiscussions";
import { placePath } from "./starters";
import { contexts, eventTaps } from "./store";

/** The most workspaces looked in for one app: those in the order the person has them. */
const PLACES_MAX = 12;
/** Several people write at once: one look for all of it. */
const SOON_MS = 600;

/** The room that says whether an app's records are shared, and how far each person goes with them (state/appRecords.ts reads the same). */
const SHARING = ".sharing";
export const sharingRoom = (team: string): string => `${team}${SHARING}`;

interface Team { account: string; org: string; orgName: string }
const team = signal<Team | null>(null);
const found = signal<{ team: string; rows: InboxItem[] }>({ team: "", rows: [] });
const keyOf = (t: Team | null): string => (t ? `${t.account}|${bare(t.org)}` : "");

/** What was read of a room: kept while the team cannot be reached, and let go of when the room is closed to this person. */
interface Room { scope: CollabScope; target: string; entries: CoreEntry[]; fresh: boolean; /** This person may not read it. */ closed?: boolean; reading?: Promise<CoreEntry[]> }
const rooms = new Map<string, Room>();
function entriesOf(scope: CollabScope, app: string, room: string): Promise<CoreEntry[]> {
  const target = `${app}/${room}`, key = `${scope.key} ${target}`, have = rooms.get(key);
  // Two looks at once wait for the same answer. One written to while it is read is marked in `onEvent`, and read once more.
  if (have?.fresh && have.reading) return have.reading;
  const mine: Room = { scope, target, entries: have?.entries ?? [], fresh: true };
  mine.reading = readTeamRoom(scope, app, room).then(
    (entries) => { mine.entries = entries; return entries; },
    (e: unknown) => { if (roomClosed(e)) { mine.entries = []; mine.closed = true; } else mine.fresh = false; return mine.entries; },
  );
  rooms.set(key, mine);
  return mine.reading;
}
/** The same for who follows one record (recordFollows.ts), with whether the room is closed to this person, or did not answer just now. */
export async function roomNow(scope: CollabScope, app: string, room: string): Promise<{ entries: CoreEntry[]; is: "open" | "closed" | "away" }> {
  const entries = await entriesOf(scope, app, room), r = rooms.get(`${scope.key} ${app}/${room}`);
  return { entries, is: r?.closed ? "closed" : r?.fresh ? "open" : "away" };
}
/** Who is in a workspace, for the names: asked again now and then, since somebody new may write. */
const NAMES_MS = 10 * 60_000;
const names = new Map<string, { at: number; who: Promise<ReadonlyMap<string, string>> }>();
export function namesIn(scope: CollabScope): Promise<ReadonlyMap<string, string>> {
  const have = names.get(scope.key);
  if (have && Date.now() - have.at < NAMES_MS) return have.who;
  const who = membersIn(scope, placePath(scope)).then((all) => new Map(all.map((m) => [m.userId, m.name])), () => { names.delete(scope.key); return new Map<string, string>(); });
  names.set(scope.key, { at: Date.now(), who });
  return who;
}

const wanted = computed(() => { const t = team.value; return t ? appChoices.value.filter((c) => c.level === "all" && c.account === t.account && bare(c.org) === bare(t.org)) : []; });
const keyOfRow = (it: InboxItem): string => choiceKey({ ...it, app: madeOf(it.note)?.app ?? "" });
/** A row made here, read when it was read here. */
export const asRead = (it: InboxItem, read: Readonly<Record<string, readonly string[]>>): InboxItem => (read[keyOfRow(it)]?.includes(it.note.id) ? { ...it, note: { ...it.note, readAt: it.note.createdAt } } : it);
/** The rows made here for the team in front, newest first in each app, with what was read of them. */
export const madeRows = computed((): InboxItem[] => {
  const t = team.value, { rows } = found.value;
  if (!t || found.value.team !== keyOf(t)) return [];
  const on = new Set(wanted.value.map(choiceKey)), read = madeRead.value;
  return rows.filter((it) => on.has(keyOfRow(it))).map((it) => asRead(it, read));
});

/** The workspaces of the organisation, as this person is in each. */
function placesOf(t: Team): CollabScope[] {
  const tree = contexts.peek(), org = tree?.accounts.find((a) => a.id === t.account)?.orgs.find((o) => bare(o.id) === bare(t.org));
  if (!tree || !org) return [];
  return org.workspaces.slice(0, PLACES_MAX).flatMap((w) => { const s = scopeFor({ ...tree, active: { account: t.account, org: org.id, workspace: w.id } }, "team"); return s?.kind === "workspace" && s.capabilities.canRead ? [s] : []; });
}
async function rowsIn(t: Team, c: AppChoice, from: Followed, scope: CollabScope): Promise<InboxItem[]> {
  // Records stay in the rooms when sharing stops: from then on they are nobody's news.
  if (!readSharing(await entriesOf(scope, c.app, sharingRoom(from.team))).on) return [];
  const comments = await entriesOf(scope, c.app, commentsRoom(from.team));
  const records = new Map(await Promise.all(from.tables.map(async (x) => [x.table, await entriesOf(scope, c.app, recordsRoom(from.team, x.table))] as const)));
  if (!comments.length && ![...records.values()].some((r) => r.length)) return [];
  const people = await namesIn(scope);
  return rowsMade({ account: t.account, org: t.org, orgName: t.orgName, workspace: bare(scope.workspaceId), app: c.app, name: c.name, since: c.at, me: scope.self?.id ?? "", from, comments, records, people }, Date.now());
}

/** The last look begun, and the last one shown: with a team that never pauses, one that is overtaken still shows until the next is done. */
let turn = 0, shown = 0, soonSet = false;
async function look(): Promise<void> {
  const mine = ++turn, t = team.peek(), list = untracked(() => wanted.value);
  if (!t || !list.length) { shown = mine; if (found.peek().rows.length) found.value = { team: keyOf(t), rows: [] }; return; }
  const places = placesOf(t);
  const rows = (await Promise.all(list.map(async (c) => {
    // The app may not be in the workspace in front: then where it keeps things is known from when it was.
    const live = await followed(c.app).catch(() => undefined), from = live ?? c.from;
    if (live) void keepFollowed(c, live);
    return from ? (await Promise.all(places.map((s) => rowsIn(t, c, from, s)))).flat() : [];
  }))).flat();
  if (mine < shown || keyOf(team.peek()) !== keyOf(t)) return;
  shown = mine;
  found.value = { team: keyOf(t), rows };
}
/** Counted from the first of them, so that writing without a pause doesn't put it off. */
const soon = (): void => {
  if (soonSet) return;
  soonSet = true;
  setTimeout(() => { soonSet = false; void look(); }, SOON_MS);
};

function onEvent(ev: MiniEvent): void {
  if (ev.type === "portal.collab.ops") {
    const target = (ev.target as { id?: unknown } | undefined)?.id;
    // Who may see the records is written beside the switch, so all the rooms of that app are asked again after it.
    const near = typeof target === "string" && target.endsWith(SHARING) ? target.slice(0, -SHARING.length + 1) : null;
    for (const [key, r] of rooms) if ((r.target === target || (near && r.target.startsWith(near))) && eventIn(ev, r.scope)) { rooms.set(key, { ...r, fresh: false }); soon(); }
  } else if (ev.type === "contexts.changed") { forget(); soon(); } // what this person can see is not what it was
  else if (ev.type === "portal.resync" || ev.type === "events.lagged" || ev.type === "apps.changed") { for (const r of rooms.values()) r.fresh = false; soon(); }
}
const forget = (): void => { rooms.clear(); names.clear(); };

let wired = false;
/** `front` is the team whose inbox is shown. Safe to call twice. */
export function wireMade(front: () => Team | null): void {
  if (wired) return;
  wired = true;
  eventTaps.add(onEvent);
  effect(() => { const t = front(); if (keyOf(t) !== keyOf(team.peek())) { forget(); team.value = t; } });
  effect(() => { void team.value; void wanted.value; untracked(() => { void look(); }); });
}
