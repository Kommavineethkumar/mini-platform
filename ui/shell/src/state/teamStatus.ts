// "How things are with you", the shell's side (docs/design/collaboration-framework.md, "Status"): what the people of the workspace in
// front say of themselves, kept live from its core room `status`, and saying or clearing one's own. The rules are teamStatusLogic.ts.
//
// The room is the workspace's, also while a project is open: whoever is in a project in Mini is in its workspace. A person's status
// goes to the workspace in front first, and what that answers is what they are told. Their other workspaces in the same
// organisation follow; one that cannot be reached is kept in a list on this computer and tried again when it can.
import { batch, computed, effect, signal, untracked } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import { parseZone, type TeamZone } from "@mini/types/teamZone";
import { HostError, api, explain } from "../api/client";
import { scopeFor } from "./collabScope";
import type { Cover } from "./cover";
import { parseCoreDoc, readCoreRoom, writeCoreRoom, type CoreOp } from "./coreRooms";
import { bareId, eventIn } from "./itemDiscussions";
import { missedOps, patchEntries, startedOver } from "./itemDiscussionsLogic";
import { CORE } from "./layout";
import { PREVIEW } from "./packPreview";
import { peopleHere } from "./peopleHere";
import { selfWindowId } from "./runtimeBus";
import { contexts, eventTaps, toast } from "./store";
import { reachable } from "./teamShelf";
import { cleanStatus, isAway, isOver, othersWords, parseStatus, statusEntryId, statusSays, statusValue, whoSees, type End, type TeamStatus } from "./teamStatusLogic";
import { visibleInterval } from "./visibleInterval";

const enc = encodeURIComponent;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The form in "Here now" is open. */
export const statusForm = signal(false);
/** "Before you go" (frame/BeforeYouGo.tsx) is offered under the person's own row: for the place in front when they said that they are away. `up`: it has something to show. */
export const beforeGo = signal<{ scope: CollabScope; up: boolean } | null>(null);

// ---------------------------------------------------------------- where

const workspaceScope = (workspace: string | undefined): CollabScope | null => {
  const tree = contexts.value, a = tree?.active;
  if (!tree || !a?.account || !a.org || !workspace) return null;
  const s = scopeFor({ ...tree, active: { account: a.account, org: a.org, workspace } }, "team");
  return s && s.kind !== "personal" ? s : null;
};
/** The team workspace in front, or the one the project in front is in. Null in a personal workspace. */
export const statusScope = computed<CollabScope | null>(() => workspaceScope(contexts.value?.active?.workspace));
export const canSay = computed(() => !!statusScope.value?.self && statusScope.value.capabilities.canWrite);

/** Workspaces a status goes to at most, the one in front among them. */
export const PLACES_MAX = 12;
/** The person's other workspaces in this organisation. Someone who runs it can open every workspace, and tells only the ones they are a member of. */
const others = computed<CollabScope[]>(() => {
  const a = contexts.value?.active, org = contexts.value?.accounts.find((x) => x.id === a?.account)?.orgs.find((o) => o.id === a?.org);
  return (org?.workspaces ?? []).filter((w) => w.id !== a?.workspace && !!w.role).map((w) => workspaceScope(w.id))
    .filter((s): s is CollabScope => !!s?.capabilities.canWrite).slice(0, PLACES_MAX - 1);
});
/** Where else than in the workspace in front it is told: "" for nowhere. */
export const toldAlso = computed(() => othersWords(others.value.map((o) => o.label.workspace), statusScope.value?.label.org));
export const toldWho = computed(() => { const s = statusScope.value; return s ? whoSees(s.label.workspace, others.value.map((o) => o.label.workspace), s.label.org) : ""; });

// ---------------------------------------------------------------- the room, live

interface Room { scope: CollabScope; head: number; status: "loading" | "ready" | "failed"; entries: ReadonlyMap<string, TeamStatus>; /** Whose time zone it is (teamZone.ts), by entry. */ zones: ReadonlyMap<string, TeamZone> }
const room = signal<Room | null>(null);
const clock = signal(Date.now());
export const statusClock = computed(() => clock.value);
/** The Portal did not answer: what is shown was read before, or nothing was. */
export const statusFailed = computed(() => room.value?.status === "failed");

/** By person, those that still count. */
const current = computed<ReadonlyMap<string, TeamStatus>>(() => new Map([...(room.value?.entries.values() ?? [])].filter((s) => !isOver(s, clock.value)).map((s) => [s.who, s])));
/** What a teammate in the workspace in front says of themselves now. */
export const statusOf = (userId: string): TeamStatus | undefined => current.value.get(userId);
export const myStatus = computed<TeamStatus | undefined>(() => { const me = statusScope.value?.self?.id; return me ? current.value.get(me) : undefined; });
/** The person says that they are away. Undefined while nobody can tell. */
export const amAway = computed<boolean | undefined>(() => (room.value?.status !== "ready" ? undefined : !!myStatus.value && isAway(myStatus.value)));
/** `scope` is in the workspace whose statuses these are. None given: it is about who is here. */
export const sameStatusPlace = (scope: CollabScope | undefined): boolean => { const at = room.value?.scope; return !scope || (scope.account === at?.account && bareId(scope.workspaceId) === bareId(at?.workspaceId)); };
const statusIn = (scope: CollabScope | undefined, id: string): TeamStatus | undefined => (sameStatusPlace(scope) ? statusOf(id) : undefined);
/** "Leo says: Back on Monday", for a choice about a person in `scope`; "" when they say nothing, or it is another workspace's. */
export function statusHint(scope: CollabScope | undefined, person: { id: string; name: string }): string {
  const s = statusIn(scope, person.id);
  return s ? statusSays(person.name, s, clock.value) : "";
}
/** Who looks after their work now, for a choice about them; nobody when that is the person who chooses. */
export const coverFor = (scope: CollabScope, id: string): Cover | undefined => { const c = statusIn(scope, id)?.cover; return c && c.id !== scope.self?.id ? c : undefined; };

const NO_ZONES: ReadonlyMap<string, TeamZone> = new Map();
export const statusZones = computed(() => room.value?.zones ?? NO_ZONES);
/** The workspace whose room was read; "" while it was not. */
export const statusRoomKey = computed(() => (room.value?.status === "ready" ? room.value.scope.key : ""));
/** What this computer just wrote about its zone, or took away. Something newer that came meanwhile stays. */
export function heardZone(scope: CollabScope, id: string, zone: TeamZone | null, seq: number): void {
  const zones = new Map(room.peek()?.zones);
  if ((zones.get(id)?.seq ?? 0) >= seq) return;
  if (zone) zones.set(id, zone); else zones.delete(id);
  put(scope, { zones });
}

const parse = (e: Parameters<typeof parseStatus>[0]) => parseStatus(e, Date.now());
function put(scope: CollabScope, change: Partial<Room>): void {
  const cur = room.peek();
  if (cur?.scope.key !== scope.key) return;
  batch(() => { clock.value = Date.now(); room.value = { ...cur, ...change }; });
}

const reads = new Map<string, Promise<void>>();
function load(scope: CollabScope): Promise<void> {
  const under = reads.get(scope.key);
  if (under) return under;
  const read = (async () => {
    const have = room.peek(), whole = have?.status !== "ready", since = whole ? 0 : have.head;
    const lost = () => { const now = room.peek(); return now?.scope.key === scope.key && startedOver(since, now); };
    let again = false;
    try {
      const doc = await readCoreRoom(scope, "status", since), cur = room.peek();
      again = lost();
      if (again || !doc || cur?.scope.key !== scope.key) return;
      put(scope, { status: "ready", head: whole ? doc.head : Math.max(cur.head, doc.head), entries: patchEntries(whole ? new Map() : cur.entries, doc, parse), zones: patchEntries(whole ? new Map() : cur.zones, doc, parseZone) });
    } catch (e) {
      again = lost();
      if (again) return;
      const closed = e instanceof HostError && (e.status === 403 || e.status === 404);
      put(scope, { status: "failed", ...(closed ? { entries: new Map(), zones: new Map() } : {}) });
    } finally { reads.delete(scope.key); if (again) await load(scope); }
  })();
  reads.set(scope.key, read);
  return read;
}
/** Something changed that a read under way may have missed: read once more after it. */
const readAgain = (scope: CollabScope): Promise<void> => reads.get(scope.key)?.then(() => load(scope)) ?? load(scope);

// ---------------------------------------------------------------- people who are not here

export interface Away { id: string; name: string; status: TeamStatus }
/** The Portal's names of this workspace's people. Someone who is not among them has left, and is not shown. */
const names = signal<{ key: string; of: ReadonlyMap<string, string> }>({ key: "", of: new Map() });
let asked = new Set<string>();

/** Teammates with a status who are not here now, by name. */
export const awayWithStatus = computed<Away[]>(() => {
  const me = statusScope.value?.self?.id, here = new Set(peopleHere.value.map((p) => p.id)), of = names.value.key === room.value?.scope.key ? names.value.of : null;
  return [...current.value.values()].flatMap((status) => { const name = of?.get(status.who); return name && status.who !== me && !here.has(status.who) ? [{ id: status.who, name, status }] : []; })
    .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
});

/** Teammates this person covers for now, whether they are online or not, whoever is back first at the top. */
export const coveringFor = computed<Away[]>(() => {
  const me = statusScope.value?.self?.id, of = names.value.key === room.value?.scope.key ? names.value.of : null;
  return [...current.value.values()].flatMap((status) => { const name = of?.get(status.who); return name && me && status.cover?.id === me ? [{ id: status.who, name, status }] : []; })
    .sort((a, b) => (a.status.until ?? Infinity) - (b.status.until ?? Infinity) || a.name.localeCompare(b.name));
});

const members = (raw: unknown): [string, string][] => (isObj(raw) && Array.isArray(raw.members) ? raw.members : []).flatMap((m): [string, string][] =>
  (isObj(m) && typeof m.userId === "string" && typeof m.name === "string" && m.name.trim() ? [[m.userId, m.name.trim()]] : []));

/** Read who these people are. Whoever runs the organisation may be in no workspace's list, so they are looked for among its owners and admins. */
async function learnNames(scope: CollabScope, ids: string[]): Promise<void> {
  for (const id of ids) asked.add(id);
  const get = async (path: string) => members(await api.portal<unknown>(scope.account as string, "GET", path));
  try {
    const of = new Map(await get(`workspaces/${enc(bareId(scope.workspaceId))}/members`));
    if (ids.some((id) => !of.has(id))) for (const role of ["owner", "admin"]) for (const [id, name] of await get(`orgs/${enc(scope.orgId as string)}/members?role=${role}`)) of.set(id, name);
    if (room.peek()?.scope.key === scope.key) names.value = { key: scope.key, of };
  } catch { /* asked again when the Portal is back in reach */ }
}

// ---------------------------------------------------------------- saying it

const session = `status-${selfWindowId()}`.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 100);
type Said = { text: string; at: number; cover?: Cover } & End;
const opFor = (me: string, s: Said | null): CoreOp => (s && !isOver(s, Date.now()) ? { op: "set", id: statusEntryId(me), value: statusValue(s) } : { op: "del", id: statusEntryId(me) });

function whyNot(e: unknown): string {
  if (e instanceof HostError) {
    if (e.status === 403) return "You can look at this workspace but not write in it.";
    if (e.status === 413) return "This workspace cannot hold more statuses.";
    if (e.code !== "upstream_error") return explain(e);
  }
  return "Mini cannot reach your team right now. Try again when you are connected.";
}

/** Tell the workspace in front, then the others. Null when it went through; else why not, and nothing has changed. */
async function tell(said: Said | null, at: number): Promise<string | null> {
  const scope = statusScope.peek(), me = scope?.self?.id;
  if (!scope || !me || !scope.capabilities.canWrite) return "You can look at this workspace but not write in it.";
  const rest = others.peek().map((o) => o.workspaceId);
  try {
    const r = await writeCoreRoom(scope, "status", session, [opFor(me, said)]);
    const seq = r?.applied[0]?.seq;
    if (seq === undefined) return "Mini cannot reach your team right now. Try again when you are connected.";
    const entries = new Map(room.peek()?.entries), id = statusEntryId(me);
    if ((entries.get(id)?.seq ?? 0) < seq) {
      if (said) entries.set(id, { ...said, id, who: me, seq }); else entries.delete(id);
      put(scope, { entries });
    }
  } catch (e) { return whyNot(e); }
  // Who covers is about the work in this workspace: `tellOthers` looks at who does in each of the others.
  const { cover: _here, ...everywhere } = said ?? { text: "", at };
  keepTodo(todoKey(scope), rest.length ? { at, said: said && everywhere, places: rest, account: scope.account as string } : null);
  freshAt = at;
  void tellOthers();
  return null;
}
/** `cover`: who looks after their work until then. Left out, whoever covers now does so for as long as the end stays the same; null is nobody. */
export function sayStatus(text: string, end: End, cover?: Cover | null): Promise<string | null> {
  const at = Date.now(), clean = cleanStatus(text), was = myStatus.peek(), who = cover === undefined && was && was.until === end.until ? was.cover : cover;
  return clean ? tell({ text: clean, at, ...end, ...(who ? { cover: who } : {}) }, at) : Promise.resolve("Write a few words first.");
}
export const clearStatus = (): Promise<string | null> => tell(null, Date.now());

// ---------------------------------------------------------------- the other workspaces

const TODO_KEY = "mini.status.todo.v1";
/** After this long nobody expects it any more. */
const TODO_MS = 24 * 3_600_000;
interface Todo { at: number; said: Said | null; places: string[]; account: string }
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
let freshAt = 0;

const todoKey = (s: CollabScope): string => JSON.stringify([s.account, s.orgId, s.self?.id]);
function todos(): Record<string, Todo> {
  try {
    const v: unknown = JSON.parse(ls?.getItem(TODO_KEY) ?? "{}");
    return Object.fromEntries(Object.entries(isObj(v) ? v : {}).filter((e): e is [string, Todo] => {
      const t = e[1];
      return isObj(t) && typeof t.at === "number" && Math.abs(Date.now() - t.at) < TODO_MS && Array.isArray(t.places) && (t.said === null || (isObj(t.said) && typeof t.said.text === "string"));
    }));
  } catch { return {}; }
}
function keepTodo(key: string, todo: Todo | null): void {
  if (PREVIEW) return;
  const { [key]: _old, ...rest } = todos(), next = todo?.places.length ? { ...rest, [key]: todo } : rest;
  try { if (Object.keys(next).length) ls?.setItem(TODO_KEY, JSON.stringify(next)); else ls?.removeItem(TODO_KEY); } catch { /* told to the workspace in front only */ }
}
/** One place has been told, or never will be. A newer status that took this one's place keeps its own list. */
function told(key: string, at: number, place: string): void {
  const now = todos()[key];
  if (now?.at === at) keepTodo(key, { ...now, places: now.places.filter((p) => p !== place) });
}

let telling: Promise<void> | null = null;
/** One write at a time, and always what is to be said now, so a status set twice ends as the second one everywhere. */
function tellOthers(): Promise<void> {
  telling ??= (async () => {
    const tried = new Set<string>();
    for (;;) {
      const front = statusScope.peek(), me = front?.self?.id;
      if (!front || !me) return;
      const key = todoKey(front), todo = todos()[key], place = todo?.places.find((p) => !tried.has(`${todo.at} ${p}`));
      if (!todo || !place) return;
      tried.add(`${todo.at} ${place}`);
      const scope = untracked(() => workspaceScope(place));
      try {
        // Left over from before: the person may have said something newer from another computer since.
        const was = scope?.capabilities.canWrite ? (await readCoreRoom(scope, "status"))?.entries.map(parse).find((s) => s?.who === me) : undefined;
        if (scope?.capabilities.canWrite && (todo.at === freshAt || !was || was.at <= todo.at)) {
          // Somebody may look after their work there, until a day of its own. They do so for as long as that end stays the same.
          const cover = was && !isOver(was, Date.now()) ? was.cover : undefined, stays = !!cover && !!todo.said && was?.until === todo.said.until;
          await writeCoreRoom(scope, "status", session, [opFor(me, todo.said && { ...todo.said, ...(stays && cover ? { cover } : {}) })]);
          if (cover && !stays) toast(`${cover.name} no longer covers for you in ${scope.label.workspace ?? "another workspace"}`);
        }
        told(key, todo.at, place);
      } catch (e) {
        // Refused: asking again changes nothing. Out of reach: it stays in the list.
        if (e instanceof HostError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429) told(key, todo.at, place);
      }
    }
  })().finally(() => { telling = null; });
  return telling;
}

// ---------------------------------------------------------------- wiring

function onEvent(ev: MiniEvent): void {
  const r = room.peek();
  if (!r) return;
  if (ev.type === "portal.resync" || ev.type === "events.lagged") {
    if (ev.type === "events.lagged" || !ev.account || ev.account === r.scope.account) { asked = new Set(); void readAgain(r.scope); }
    return;
  }
  if (ev.type !== "portal.collab.ops" || !isObj(ev.target) || ev.target.id !== `${CORE}/status` || !eventIn(ev, r.scope)) return;
  const ops = isObj(ev.data) && Array.isArray(ev.data.ops) ? ev.data.ops : null, doc = parseCoreDoc(ev.data);
  if (!ops || r.status !== "ready" || missedOps(r.head, doc, ops.length)) { void readAgain(r.scope); return; }
  put(r.scope, { head: Math.max(r.head, doc.head), entries: patchEntries(r.entries, doc, parse), zones: patchEntries(r.zones, doc, parseZone) });
}

let stops: (() => void)[] | null = null;
/** Once per window: the statuses of the workspace in front, live. */
export function wireStatus(): void {
  if (stops || PREVIEW) return;
  eventTaps.add(onEvent);
  let tidied = 0;
  stops = [
    () => eventTaps.delete(onEvent),
    visibleInterval(() => { clock.value = Date.now(); }, 30_000),
    // Another workspace, or a changed role in this one. Also when it comes back in reach: what was missed is read, what was left to say is said.
    (() => {
      let was = "", up = false;
      return effect(() => {
        const scope = statusScope.value, now = !!scope && reachable(scope), key = scope?.key ?? "";
        untracked(() => {
          const r = room.peek();
          if (key !== was) {
            was = key; tidied = 0; asked = new Set(); statusForm.value = false; beforeGo.value = null;
            room.value = scope && { scope, head: 0, status: "loading", entries: new Map(), zones: new Map() };
            if (scope) void load(scope);
            if (now) void tellOthers();
          } else if (scope && r) {
            if (r.scope.role !== scope.role) room.value = { ...r, scope };
            if (now && !up) { asked = new Set(); void readAgain(scope); void tellOthers(); }
          }
          up = now;
        });
      });
    })(),
    // The person's own, once it is over, goes from the room. Everyone else's Mini has stopped showing it by itself.
    effect(() => {
      const r = room.value, me = r?.scope.self?.id, mine = me ? r.entries.get(statusEntryId(me)) : undefined;
      if (r?.status !== "ready" || !mine || !isOver(mine, clock.value) || mine.seq === tidied || !r.scope.capabilities.canWrite) return;
      tidied = mine.seq;
      void writeCoreRoom(r.scope, "status", session, [{ op: "del", id: mine.id, ifSeq: mine.seq }]).catch(() => {});
    }),
    effect(() => {
      const r = room.value, me = r?.scope.self?.id, known = names.value;
      if (!r) return;
      const unknown = [...current.value.keys()].filter((id) => id !== me && !(known.key === r.scope.key && known.of.has(id)) && !asked.has(id));
      if (unknown.length) untracked(() => { void learnNames(r.scope, unknown); });
    }),
  ];
}

/** For tests: stop, and forget everything this window holds. */
export function resetStatusForTests(): void {
  for (const stop of stops ?? []) stop();
  stops = null; asked = new Set(); freshAt = 0; reads.clear();
  batch(() => { room.value = null; names.value = { key: "", of: new Map() }; statusForm.value = false; beforeGo.value = null; clock.value = Date.now(); });
}
