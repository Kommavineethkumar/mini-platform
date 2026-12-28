// The team's side of somebody's first day: when Home says that someone joined, what the dialog reads, and what a press does. The rules
// are firstDay.ts. Who was in a place is remembered on this computer, so nobody is told about by anybody else, and the new person
// sees only what a teammate left for them. What is written goes where the apps keep it: the task through the Portal, which tells
// the new person as for any task, the event as an entry of Schedule's shared room, and the hello in the core room `starters`.
//
// All of it or none: when a part does not go through, what was done before it is taken back.
import { computed, signal } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import { HostError, api, explain, req } from "../api/client";
import { readCoreRoom, readTeamRoom, startersIn, teamRoomPath, writeCoreRoom, type CoreEntry } from "./coreRooms";
import { asHello, keptFor, mailKey, parseComing, waiting } from "./coming";
import { HELLO_KEPT_MS, CREW_MAX, cleanWords, freeTasks, helloId, helloValue, isTold, lookAt, mayTake, newcomers, noNews, parseCrews, parseHello, putCrew, type Crew, type CrewBook, type Hello } from "./firstDay";
import { bare } from "./inboxLogic";
import { activeTeamScope, eventIn } from "./itemDiscussions";
import { CORE } from "./layout";
import { parseBoard, type BoardTask, type Member, type OnBoard } from "./newHere";
import { STARTER_APPS } from "./starterApps";
import { sameRead } from "./sameRead";
import { placePath, starterAppHere } from "./starters";
import { connection, toast } from "./store";
import { randomWord } from "./starterValues";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown, key: string): Record<string, unknown>[] => { const l = isObj(v) ? v[key] : null; return Array.isArray(l) ? l.filter(isObj) : []; };
const get = (scope: CollabScope, path: string) => api.portal<unknown>(scope.account ?? "", "GET", path);

export const membersOf = (raw: unknown): Member[] => list(raw, "members").flatMap((m) => (typeof m.userId === "string" && typeof m.name === "string" ? [{ userId: m.userId, name: m.name, role: typeof m.role === "string" ? m.role : "", ...(typeof m.email === "string" && m.email ? { mail: m.email.toLowerCase() } : {}) }] : []));
/** Who is listed at `path`, a project or a workspace. Several parts of Home ask for it at once (sameRead.ts). */
export const membersIn = async (scope: CollabScope, path: string): Promise<Member[]> => membersOf(await sameRead(`members ${scope.account} ${path}`, () => get(scope, `${path}/members`)));
/** Who is in a place. A project may be open to its whole workspace without naming anybody but the person: then it is the workspace's. */
export async function peopleOf(scope: CollabScope, me: string): Promise<Member[]> {
  const own = await membersIn(scope, placePath(scope));
  return scope.kind === "project" && !own.some((m) => m.userId !== me) ? membersIn(scope, `workspaces/${encodeURIComponent(bare(scope.workspaceId))}`) : own;
}
/** The guests of the organisation, by user id. A workspace lists them as its members, and they only look all the same. Nobody when it cannot be read. */
const guestsOf = async (scope: CollabScope): Promise<ReadonlySet<string>> => { const path = `orgs/${encodeURIComponent(bare(scope.orgId ?? ""))}/members?role=guest`; return new Set((await sameRead(`guests ${scope.account} ${path}`, () => get(scope, path)).then(membersOf, () => [])).filter((m) => m.role === "guest").map((m) => m.userId)); };
/** The others of `people` who may change things in a place, by name: who can be asked to take something on. */
export async function whoCanTake(scope: CollabScope, me: string, people: readonly Member[]): Promise<{ id: string; name: string }[]> {
  const guests = await guestsOf(scope);
  return people.filter((m) => m.userId !== me && mayTake(m) && !guests.has(m.userId) && !!m.name.trim()).map((m) => ({ id: m.userId, name: m.name.trim() })).sort((a, b) => a.name.localeCompare(b.name));
}
/** Every hello left in a place, and what was kept for `people` before they were here (coming.ts). */
export const readHellos = async (scope: CollabScope, people: readonly Pick<Member, "userId" | "mail">[] = []): Promise<Hello[]> => (await readLeft(scope, people)).hellos;
async function readLeft(scope: CollabScope, people: readonly Pick<Member, "userId" | "mail">[]): Promise<{ hellos: Hello[]; /** The tasks that wait for somebody who is not here yet. */ kept: Map<string, string> }> {
  const all = await startersIn(scope), ahead = all.flatMap((e) => parseComing(e) ?? []), who = new Map<string, string>();
  if (ahead.length) for (const m of people) if (m.mail) who.set(await mailKey(bare(scope.orgId ?? ""), m.mail), m.userId);
  return { hellos: [...all.flatMap((e) => parseHello(e) ?? []), ...ahead.flatMap((c) => { const to = who.get(c.key); return to && to !== c.by.id ? [asHello(c, to)] : []; })], kept: keptFor(waiting(ahead, new Set(who.keys()), Date.now())) };
}

// ------------------------------------------------------------------ who joined

const KEY = "mini.crew.v1";
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
let held: CrewBook = {};
function book(): CrewBook { try { const raw = ls?.getItem(KEY); if (raw) return parseCrews(JSON.parse(raw)); } catch { /* what this window holds */ } return held; }
function save(place: string, crew: Crew): void { held = putCrew(book(), place, crew); try { ls?.setItem(KEY, JSON.stringify(held)); } catch { /* kept for this window */ } }

/** One place for one person on this computer. */
const placeOf = (scope: CollabScope | null): string | null => (scope?.self && scope.account ? JSON.stringify([scope.account, scope.self.id, scope.key]) : null);
const found = signal<{ place: string; scope: CollabScope; who: Member[]; free: number; /** What this person had ready for one of them. */ ahead: Hello[] } | null>(null);
/** When each place was last asked about: Home comes up often, and people join seldom. */
const asked = new Map<string, number>();
const AGAIN_MS = 10 * 60_000;
/** The Portal says that who belongs somewhere in this organisation has changed. */
export const crewChanged = (ev: MiniEvent, scope: CollabScope): boolean => ev.type === "portal.invalidate" && ev.account === scope.account && bare(String(ev.orgId ?? "")) === bare(scope.orgId ?? "") && Array.isArray(ev.scopes) && ev.scopes.includes("members");
/** Which look is the latest: an older one that comes in after it says nothing. */
let look = 0;

const countFree = (b: OnBoard): number => { const f = freeTasks(b); return f.shown.length + f.more; };
/** Look who is here, and whether somebody is new. Asked when Home comes up. `again`: who is here has changed. */
export async function lookWhoJoined(again = false): Promise<void> {
  const scope = activeTeamScope.peek(), place = placeOf(scope), me = scope?.self?.id;
  if (!scope || !place || !me || !scope.capabilities.canWrite || connection.peek() !== "online" || (!again && Date.now() - (asked.get(place) ?? 0) < AGAIN_MS)) return;
  asked.set(place, Date.now());
  const mine = ++look;
  try {
    const members = await membersIn(scope, placePath(scope));
    if (mine !== look || members.length > CREW_MAX) return;
    const was = book()[place], crew = lookAt(was, members.map((m) => m.userId), Date.now());
    if (!was || JSON.stringify(was) !== JSON.stringify(crew)) save(place, crew);
    if (!Object.keys(crew.since).length) { if (found.peek()?.place === place) found.value = null; return; }
    const [about, hellos, board] = await Promise.all([get(scope, placePath(scope)), readHellos(scope, members), get(scope, `${placePath(scope)}/board`)]);
    if (mine !== look) return;
    const it = isObj(about) && isObj(about[scope.kind]) ? (about[scope.kind] as Record<string, unknown>) : {}, str = (v: unknown) => (typeof v === "string" ? v : null);
    const who = isTold(members, me, { lead: str(it.leadUserId), createdBy: str(it.createdBy) }) ? newcomers(crew, members, me, hellos) : [];
    found.value = who.length ? { place, scope, who, free: countFree(parseBoard(board)), ahead: hellos.filter((h) => h.ahead && h.by.id === me && who.some((m) => m.userId === h.to)) } : null;
  } catch { asked.delete(place); }
}
/** Somebody joined or left while Home is up. */
export function crewCame(ev: MiniEvent): void { const scope = activeTeamScope.peek(); if (scope && crewChanged(ev, scope)) void lookWhoJoined(true); }
/** The people Home names, in the place in front. */
export const joined = computed(() => { const f = found.value; return f && f.place === placeOf(activeTeamScope.value) ? f : null; });
/** They are no news any more: helped, or the person said not now. The answer makes them news again, for help that is taken back. */
export function settled(scope: CollabScope, ids: readonly string[]): () => void {
  const place = placeOf(scope), f = found.peek();
  if (!place) return () => { /* nothing was said */ };
  const crew = book()[place], were = Object.entries(crew?.since ?? {}).filter(([id]) => ids.includes(id));
  if (crew) save(place, noNews(crew, ids));
  if (f?.place === place) { const who = f.who.filter((m) => !ids.includes(m.userId)); found.value = who.length ? { ...f, who } : null; }
  return () => {
    const now = book()[place];
    if (!now || !were.length) return;
    save(place, { ...now, since: { ...now.since, ...Object.fromEntries(were) } });
    if (placeOf(activeTeamScope.peek()) === place) void lookWhoJoined(true);
  };
}
/** A teammate helped somebody while the card was up. */
export function helpedElsewhere(ev: MiniEvent): void {
  const f = found.peek();
  if (!f || ev.type !== "portal.collab.ops" || !isObj(ev.target) || ev.target.id !== `${CORE}/starters` || !eventIn(ev, f.scope)) return;
  void readHellos(f.scope).then((h) => { const ids = f.who.filter((m) => h.some((x) => x.to === m.userId)).map((m) => m.userId); if (ids.length) settled(f.scope, ids); }, () => { /* the dialog says it */ });
}

// ------------------------------------------------------------------ the dialog

export const helpSheet = signal<{ scope: CollabScope; to?: string; /** They have started already: it is about what comes next. */ next?: boolean } | null>(null);
export function openHelp(to?: string, scope = activeTeamScope.peek(), next = false): void { if (scope?.self && scope.capabilities.canWrite) helpSheet.value = { scope, ...(to ? { to } : {}), ...(next ? { next } : {}) }; }
export const closeHelp = (): void => { helpSheet.value = null; };

export interface FirstDay { members: Member[]; board: OnBoard; hellos: Hello[]; /** Tasks a teammate keeps for somebody who is not here yet, and for whom. */ kept: Map<string, string>; events: CoreEntry[]; busy: CoreEntry[]; /** The busy times could not be read. */ missing: boolean }
/** What the dialog needs to know. Reads only. */
export async function readFirstDay(scope: CollabScope): Promise<FirstDay> {
  const meets = starterAppHere(STARTER_APPS.event.id);
  const people = peopleOf(scope, scope.self?.id ?? "");
  const [members, board, { hellos, kept }, times] = await Promise.all([
    people, get(scope, `${placePath(scope)}/board`), people.then((p) => readLeft(scope, p)),
    meets ? readTimes(scope) : { events: [], busy: [], missing: false },
  ]);
  return { members, board: parseBoard(board), hellos, kept, ...times };
}

/** Why it was not done, in words. */
export class NotDone extends Error {}
export interface Given { to: Member; task?: { id: string; title: string; updatedAt: number; /** It was written here, so taking it back takes it off the board. */ made?: true }; event?: { id: string; seq: number }; hello?: { seq: number; was: unknown } }
const session = `firstday-${randomWord(12)}`;
const write = async (scope: CollabScope, op: { op: "set"; id: string; value: unknown; ifSeq: number } | { op: "del"; id: string; ifSeq: number }): Promise<number | null> => {
  const path = teamRoomPath(scope, STARTER_APPS.event.id, "schedule", "/ops");
  const r = path ? await req<{ applied?: { seq: number }[] } | null>("POST", path, { session, ops: [op] }) : null;
  return r?.applied?.[0]?.seq ?? null;
};
/** Put one event in the place's Schedule, and take it back while nobody has changed it. Throws `NotDone` with the reason. */
export async function putEvent(scope: CollabScope, value: unknown): Promise<{ id: string; seq: number }> {
  const id = crypto.randomUUID(), seq = await write(scope, { op: "set", id, value, ifSeq: 0 }).catch((e: unknown) => { throw new NotDone(whyNot(e, scope)); });
  if (seq === null) throw new NotDone("Schedule did not take the event.");
  return { id, seq };
}
/** False when somebody has changed it since. */
export const dropEvent = async (scope: CollabScope, event: { id: string; seq: number }): Promise<boolean> =>
  (await write(scope, { op: "del", id: event.id, ifSeq: event.seq })) !== null || !(await readTeamRoom(scope, STARTER_APPS.event.id, "schedule")).some((e) => e.id === event.id);
/** What stands in the way of a time: the place's events and the busy times people share there. `missing`: those could not be read. */
export interface TimesRead { events: CoreEntry[]; busy: CoreEntry[]; missing: boolean }
export const readTimes = async (scope: CollabScope): Promise<TimesRead> => {
  const [events, busy] = await Promise.all([readTeamRoom(scope, STARTER_APPS.event.id, "schedule"), readTeamRoom(scope, STARTER_APPS.event.id, "schedule-busy").catch(() => null)]);
  return { events, busy: busy ?? [], missing: !busy };
};
/** The same once more, right before somebody is invited: busy times that cannot be read now are taken as they were a moment ago. */
export const readTimesAgain = async (scope: CollabScope, was: TimesRead): Promise<TimesRead> => { const now = await readTimes(scope); return now.missing && !was.missing ? { ...was, events: now.events } : now; };
const UNSURE = "Mini lost the connection, so the task may be on the board all the same. Look there before you try again.";
export interface Put { id: string; title: string; updatedAt: number }
/** Put a new task on the place's board, for somebody or for nobody yet. */
export async function putTask(scope: CollabScope, title: string, forWho?: string): Promise<Put> {
  const r = await api.portal<{ task?: { id?: string; updatedAt?: number } }>(scope.account ?? "", "POST", `${placePath(scope)}/tasks`, { title, ...(forWho ? { assignee: `user:${forWho}` } : {}) })
    // The Portal does not know a second try from a second task.
    .catch((e) => { throw e instanceof HostError && e.code !== "upstream_error" && e.code !== "timeout" ? e : new NotDone(UNSURE); });
  if (!r?.task?.id) throw new NotDone(UNSURE);
  return { id: r.task.id, title, updatedAt: r.task.updatedAt ?? 0 };
}
/** Take it off again. False when somebody has worked on it since, or it could not be taken off. */
export async function dropTask(scope: CollabScope, put: Put, now?: Record<string, unknown>): Promise<boolean> {
  const it = now ?? list(await get(scope, `${placePath(scope)}/board`), "tasks").find((t) => t.id === put.id);
  if (!it) return true;
  if (it.updatedAt !== put.updatedAt || Number(it.commentCount ?? 0) > 0) return false;
  return api.portal(scope.account ?? "", "DELETE", `tasks/${encodeURIComponent(put.id)}`).then(() => true, (e: unknown) => e instanceof HostError && e.status === 404);
}
const nobody = { assignee: null, assigneeLabel: null };

/** Give the task, set the event and leave the hello. Throws `NotDone` with the reason, and then nothing is left of it. */
export async function giveFirstDay(scope: CollabScope, to: Member, pick: { task?: BoardTask; /** The name of a task to put on the board for them. */ write?: string; event?: unknown; words?: string }): Promise<Given> {
  const me = { id: scope.self?.id ?? "", name: scope.self?.name || "A teammate" }, given: Given = { to }, at = Date.now();
  try {
    if (pick.task) {
      const { id, title } = pick.task;
      const r = await api.portal<{ task?: { updatedAt?: number } }>(scope.account ?? "", "PATCH", `tasks/${encodeURIComponent(id)}`, { assignee: `user:${to.userId}`, base: nobody })
        .catch((e) => { throw e instanceof HostError && e.status === 409 ? new NotDone(`Somebody took “${title}” a moment ago. Choose another task.`) : e; });
      given.task = { id, title, updatedAt: r?.task?.updatedAt ?? 0 };
    }
    if (!pick.task && pick.write) given.task = { ...(await putTask(scope, pick.write, to.userId)), made: true };
    if (pick.event) given.event = await putEvent(scope, pick.event);
    const doc = (await readCoreRoom(scope, "starters"))?.entries ?? [], id = helloId(to.userId, me.id), was = doc.find((e) => e.id === id);
    const value = helloValue({ to: to.userId, byName: me.name, at, words: cleanWords(pick.words), task: given.task ? { id: given.task.id, title: given.task.title } : null, event: given.event?.id ?? null });
    // What was left long ago goes with it, so the room does not fill up.
    const old = doc.filter((e) => e.id !== id && parseHello(e) && at - e.at > HELLO_KEPT_MS).slice(0, 20);
    const r = await writeCoreRoom(scope, "starters", session, [{ op: "set", id, value, ifSeq: was?.seq ?? 0 }, ...old.map((e) => ({ op: "del" as const, id: e.id, ifSeq: e.seq }))]);
    const mine = r?.applied.find((a) => a.i === 0);
    if (!mine) throw new NotDone(`Your hello to ${to.name} was changed in another window.`);
    given.hello = { seq: mine.seq, was: was?.value ?? null };
    return given;
  } catch (e) {
    const why = e instanceof NotDone ? e.message : whyNot(e, scope), left = await takeBack(scope, given).catch(() => ["something"]);
    throw new NotDone(left.length ? `${why} Part of it was done and could not be taken back. Look at ${left.join(" and ")}.` : why);
  }
}
function whyNot(e: unknown, scope: CollabScope): string {
  if (e instanceof HostError) {
    if (e.status === 403) return `You can look at this ${scope.kind === "project" ? "project" : "workspace"} but not add to it.`;
    if (e.status === 404) return "That task is gone. Choose another one.";
    if (e.status === 413) return "Schedule is full in this place.";
    if (e.code !== "upstream_error") return explain(e);
  }
  return "Mini lost the connection to your team. Try again when you are connected.";
}

/** Take back what nobody has touched since. Names what stays. */
export async function takeBack(scope: CollabScope, given: Given): Promise<string[]> {
  const left: string[] = [], { task, event, hello, to } = given;
  if (task) {
    const now = list(await get(scope, `${placePath(scope)}/board`), "tasks").find((t) => t.id === task.id);
    if (now && task.made) {
      if (!(await dropTask(scope, task, now))) left.push(`the task “${task.title}”`);
    } else if (now && now.assignee === `user:${to.userId}`) {
      if (now.updatedAt !== task.updatedAt) left.push(`the task “${task.title}”`);
      else await api.portal(scope.account ?? "", "PATCH", `tasks/${encodeURIComponent(task.id)}`, { assignee: null, base: { assignee: `user:${to.userId}` } }).catch(() => { left.push(`the task “${task.title}”`); });
    }
  }
  if (event && (await write(scope, { op: "del", id: event.id, ifSeq: event.seq }).catch(() => null)) === null) {
    // Refused because somebody moved it, or because it is gone already.
    const there = await readTeamRoom(scope, STARTER_APPS.event.id, "schedule").then((l) => l.some((e) => e.id === event.id), () => true);
    if (there) left.push("the hello in Schedule");
  }
  if (hello) {
    const id = helloId(to.userId, scope.self?.id ?? "");
    await writeCoreRoom(scope, "starters", session, [hello.was ? { op: "set", id, value: hello.was, ifSeq: hello.seq } : { op: "del", id, ifSeq: hello.seq }]).catch(() => null);
  }
  return left;
}
export async function undoFirstDay(scope: CollabScope, given: Given): Promise<boolean> {
  try {
    const left = await takeBack(scope, given);
    toast(left.length ? `Taken back, except ${left.join(" and ")}: someone has worked on it since` : "Taken back", left.length ? { ttl: 10_000 } : {});
    return true;
  } catch { toast("Mini cannot reach your team right now, so nothing was taken back. Try again when you are connected.", { icon: "warn" }); return false; }
}

/** For tests: forget everything this window holds. */
export function resetFirstDayForTests(): void { held = {}; asked.clear(); found.value = null; helpSheet.value = null; }
