// The welcome for someone new to a team's workspace or project: what is read, what is remembered on this computer, and when the card
// shows. The rules are newHere.ts. Everything here only reads, and nothing is told to the team: a teammate cannot see that a
// person has or has not been welcomed. A read that fails shows no card, and it is tried again the next time Home comes up.
import { computed, signal } from "@preact/signals";
import type { CollabScope, ContextsTree, MiniEvent } from "@mini/types";
import { collabScopeKey } from "@mini/types/collab";
import { HostError, api } from "../api/client";
import { bringItem as bring, canBring } from "./bringItem";
import { loadBundledApps } from "./bundledApps";
import { COMING_MS } from "./coming";
import { readTeamRoom } from "./coreRooms";
import { HELLO_MS, type Hello } from "./firstDay";
import { crewChanged, peopleOf, readHellos } from "./firstDayStore";
import { activeTeamScope, eventIn } from "./itemDiscussions";
import { CORE } from "./layout";
import { BOOK_KEY, begin, faces, greeted, heard, helloKey, isNews, known, parseBoard, parseBook, thingsFirst, type Book, type Face, type Member, type Mine, type OnBoard, type Thing } from "./newHere";
import { madeThing, meetingsToday, moreThings, type Meeting } from "./newHereMore";
import { workLine } from "./onNow";
import { lookOnNow, placeOnNow } from "./onNowStore";
import { goToPerson, peopleHere } from "./peopleHere";
import { openShared } from "./sharedItems";
import { STARTER_APPS } from "./starterApps";
import { placePath, readStarted, type Started } from "./starters";
import { appById, connection, contexts, toast } from "./store";
import { changesIn, liveChangesIn, loadActivity } from "./teamActivity";
import { lookMade, madeToAdd, openMade, usedFirst } from "./teamMade";
import { loadShelf, rowsOf, shelfOf } from "./teamShelf";

const ls = typeof localStorage === "undefined" ? undefined : localStorage;
let held: Book = {};
function book(): Book {
  try { const raw = ls?.getItem(BOOK_KEY); if (raw) return parseBook(JSON.parse(raw)); } catch { /* what this window holds */ }
  return held;
}
function save(who: string, mine: Mine): void {
  held = { ...book(), [who]: mine };
  try { ls?.setItem(BOOK_KEY, JSON.stringify(held)); } catch { /* kept for this window */ }
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown, key: string): Record<string, unknown>[] => { const l = isObj(v) ? v[key] : null; return Array.isArray(l) ? l.filter(isObj) : []; };

/** Every workspace and project this account has today, by scope key. */
function placesOf(tree: ContextsTree | null, account: string): string[] {
  return (tree?.accounts.find((a) => a.id === account)?.orgs ?? []).flatMap((o) => o.workspaces.flatMap((w) => [
    collabScopeKey("workspace", { account, orgId: o.id, workspaceId: w.id }),
    ...w.projects.map((p) => collabScopeKey("project", { account, orgId: o.id, workspaceId: w.id, projectId: p.id })),
  ]));
}

interface Found { key: string; place: { description: string; lead: string | null; /** Work was done here before today: there is a story to read. */ past: boolean }; members: Member[]; board: OnBoard; started: Started | null; hellos: Hello[]; /** Their events as Schedule has them now. */ meets: Meet[]; /** The team's meetings for the rest of today. */ today: Meeting[] }
interface Meet { id: string; title: string; start: number; end: number; by: string }
const found = signal<Found | null>(null);
/** Things that were opened from the card, so the next one leads. */
const opened = signal<ReadonlySet<string>>(new Set());

/** The meetings teammates set for a hello, as they are in Schedule now: one may have been moved, or be gone. */
async function meetsOf(scope: CollabScope, hellos: readonly Hello[]): Promise<Meet[]> {
  const by = new Map(hellos.flatMap((h) => (h.event ? [[h.event, h.by.name] as const] : [])));
  if (!by.size) return [];
  return (await readTeamRoom(scope, STARTER_APPS.event.id, "schedule")).flatMap(({ id, value: v }) => {
    const name = by.get(id);
    return name && isObj(v) && typeof v.title === "string" && typeof v.start === "number" && typeof v.end === "number" ? [{ id, title: v.title.trim() || `Hello with ${name}`, start: v.start, end: v.end, by: name }] : [];
  });
}

/** The team's meetings today. In a project Home says them itself ("Coming up"). Schedule's own rules are fetched only when there is an event. */
async function todayOf(scope: CollabScope): Promise<Meeting[]> {
  if (scope.kind !== "workspace") return [];
  const events = await readTeamRoom(scope, STARTER_APPS.event.id, "schedule").catch(() => []);
  if (!events.length) return [];
  const { eventProblem, expandEvents } = await import("../../../../apps/schedule/src/model");
  return meetingsToday(events, Date.now(), (v) => eventProblem(v) === null, expandEvents);
}

async function joinedAt(scope: CollabScope, me: string): Promise<number | null> {
  const q = new URLSearchParams({ q: scope.self?.name ?? "" });
  const it = list(await api.portal(scope.account as string, "GET", `orgs/${encodeURIComponent(scope.orgId as string)}/members?${q}`), "members").find((m) => m.userId === me);
  return typeof it?.joinedAt === "number" ? it.joinedAt : null;
}

let looking = "", looks = 0;
/** When a place that is no news was last asked for a hello. */
const askedHello = new Map<string, number>();
const HELLO_AGAIN_MS = 10 * 60_000;
/** A place younger than this has nothing to catch up on. */
const PAST_MS = 864e5;
/** Work out whether the person is new in the place in front, and read what to say. Asked when Home comes up there. `again`: something changed. */
export async function lookIfNew(again = false): Promise<void> {
  const scope = activeTeamScope.peek(), me = scope?.self?.id, tree = contexts.peek();
  if (!scope?.account || !me || !scope.orgId || connection.peek() !== "online" || (!again && found.peek()?.key === scope.key) || looking === scope.key) return;
  if (tree?.accounts.find((a) => a.id === scope.account)?.status === "offline") return;
  const who = `${scope.account}|${me}`, account = scope.account;
  looking = scope.key;
  try {
    let mine = book()[who];
    if (!mine) { mine = begin(placesOf(tree, account), await joinedAt(scope, me), Date.now()); save(who, mine); }
    const news = isNews(mine, scope.key, Date.now());
    if (!news && !again && Date.now() - (askedHello.get(scope.key) ?? 0) < HELLO_AGAIN_MS) return;
    askedHello.set(scope.key, Date.now());
    // What a teammate left for them shows also when the welcome itself is over: it was left for a first day, whenever that is.
    const seen = new Set(mine.heard), mail = tree?.accounts.find((a) => a.id === account)?.user.email?.toLowerCase();
    const hellos = (await readHellos(scope, [{ userId: me, ...(mail ? { mail } : {}) }])).filter((h) => h.to === me && Date.now() - h.at < (h.ahead ? COMING_MS : HELLO_MS) && !seen.has(helloKey(h))).sort((a, b) => b.at - a.at);
    if (!news && !hellos.length) { if (again && found.peek()?.key === scope.key) found.value = null; return; }
    const path = placePath(scope), get = (p: string) => api.portal<unknown>(account, "GET", p);
    const [about, members, board, started, meets, today] = await Promise.all([get(path), peopleOf(scope, me), get(`${path}/board`), readStarted(scope), meetsOf(scope, hellos), todayOf(scope), loadShelf(scope)]);
    const raw = isObj(about) ? about[scope.kind] : null, it = isObj(raw) ? raw : {};
    // Whoever made the place knows it, and where there is nobody else there is nobody to welcome them.
    if (!hellos.length && (it.createdBy === me || !members.some((m) => m.userId !== me))) { save(who, known(book()[who] ?? mine, scope.key)); return; }
    if (news) save(who, greeted(book()[who] ?? mine, scope.key, Date.now()));
    if (activeTeamScope.peek()?.key !== scope.key) return;
    // What the team worked on, and the apps that could be added for it: rows of their own once they are read.
    void loadActivity(scope); void loadBundledApps(); void lookOnNow(again); void lookMade();
    if (found.peek()?.key !== scope.key) opened.value = new Set();
    found.value = { key: scope.key, place: { description: typeof it.description === "string" ? it.description.trim() : "", lead: typeof it.leadUserId === "string" ? it.leadUserId : null, past: typeof it.createdAt === "number" && Date.now() - it.createdAt > PAST_MS }, members, board: parseBoard(board), started, hellos, meets, today };
  } catch { /* asked again the next time Home comes up */ }
  finally { if (looking === scope.key) looking = ""; }
}

/** A teammate left them something while Home is up. */
export function helloCame(ev: MiniEvent): void {
  const scope = activeTeamScope.peek();
  if (scope && ev.type === "portal.collab.ops" && isObj(ev.target) && ev.target.id === `${CORE}/starters` && eventIn(ev, scope)) void lookIfNew(true);
}

/** Somebody joined or left while the welcome is up: it names who is here now. */
export function crewCameHere(ev: MiniEvent): void {
  const scope = activeTeamScope.peek(), me = scope?.self?.id;
  if (!scope || !me || found.peek()?.key !== scope.key || !crewChanged(ev, scope)) return;
  const mine = ++looks;
  void peopleOf(scope, me).then((members) => {
    const f = found.peek();
    if (mine !== looks || f?.key !== scope.key) return;
    // The last teammate left: there is nobody to welcome them any more, as when Home comes up.
    if (f.hellos.length || members.some((m) => m.userId !== me)) found.value = { ...f, members }; else gotIt();
  }, () => { /* asked again with the next change */ });
}

export interface NewHere { scope: CollabScope; /** A guest of the organisation, who is told what that means. */ guest: boolean; description: string; past: boolean; started: Started | null; people: { shown: (Face & { /** What they are on, from their work. */ on: string })[]; more: number }; /** What teammates wrote to them. */ words: { key: string; by: string; words: string }[]; things: Thing[]; /** The one thing to do first, of those not opened yet. */ first: Thing | null; /** Somebody to join, when there is nothing to open. */ join: { id: string; name: string } | null }
const day = (key: string): string => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }); };

const clock = (ts: number): string => new Date(ts).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
/** "Tomorrow at 10:00 AM". */
export function whenMeet(start: number, now: number): string {
  const at = new Date(start), from = new Date(now), days = Math.round((Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) - Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) / 864e5);
  return `${days <= 0 ? "Today" : days === 1 ? "Tomorrow" : at.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })} at ${clock(start)}`;
}

/** What the card says; null when the person is not new here. */
export const newHere = computed<NewHere | null>(() => {
  const f = found.value, scope = activeTeamScope.value, me = scope?.self?.id;
  if (!f || !scope || !me || scope.key !== f.key) return null;
  const here = peopleHere.value, boardHere = canBring(STARTER_APPS.task.id);
  const from = new Map(f.hellos.flatMap((h) => (h.task ? [[h.task.id, h.by.name] as const] : []))), now = Date.now();
  const work = thingsFirst(boardHere ? f.board : { tasks: [], done: null }, rowsOf(scope).filter((r) => !r.blocked), me, scope.capabilities.canWrite, day, from);
  const meets = appById.value.get(STARTER_APPS.event.id)?.enabled !== true ? [] : f.meets.filter((m) => m.end > now).sort((a, b) => a.start - b.start).slice(0, 2)
    .map((m): Thing => ({ kind: "hello", key: `hello:${m.id}`, eventId: m.id, title: m.title, sub: `${whenMeet(m.start, now)}, set by ${m.by}` }));
  const shelf = new Set([...(shelfOf(scope)?.entries.values() ?? [])].map((e) => `${e.app} ${e.key}`));
  const more = moreThings([...work, ...meets], f.today, changesIn(scope, 0), shelf, canBring, now, (at) => whenMeet(at, now));
  const live = liveChangesIn(scope), apps = madeThing(usedFirst(madeToAdd.value, live), (id) => { const e = live.filter((x) => x.app === id && x.by.id !== me).sort((a, b) => b.seq - a.seq)[0]; return e ? { name: e.by.name, did: e.did.join(" and ") || "changed something in it" } : null; });
  const things = [...work, ...meets, ...more, ...apps], first = [...work, ...more.filter((t) => t.kind === "item"), ...apps].find((t) => !opened.value.has(t.key)) ?? null, shows = here.find((p) => p.id !== me && p.item);
  const guest = contexts.value?.accounts.find((a) => a.id === scope.account)?.orgs.find((o) => o.id === scope.orgId)?.role === "guest";
  // What stands in the rows is not said a second time beside a name.
  const people = faces(f.members, me, f.place.lead, new Set(here.map((p) => p.id))), on = placeOnNow.value, told = new Set(things.map((t) => (t.kind === "item" ? `item:${t.app} ${t.itemKey}` : t.key)));
  return { scope, guest, description: f.place.description, past: f.place.past, started: f.started, people: { shown: people.shown.map((p) => ({ ...p, on: workLine(on.get(p.id), now, told) })), more: people.more }, words: f.hellos.filter((h) => h.words).slice(0, 2).map((h) => ({ key: helloKey(h), by: h.by.name, words: h.words })), things, first, join: things.length || !shows ? null : { id: shows.id, name: shows.name } };
});

/** Open one of the things. True when it opened. */
export function openThing(t: Thing): boolean {
  const scope = activeTeamScope.peek();
  if (!scope) return false;
  const ok = t.kind === "task" ? bring(STARTER_APPS.task.id, `task:${t.taskId}`) : t.kind === "hello" ? openShared(STARTER_APPS.event.id, t.eventId) !== null : t.kind === "meeting" ? bring(STARTER_APPS.event.id, t.eventId) : t.kind === "item" ? bring(t.app, t.itemKey, t.view) : t.kind === "app" ? openMade(t.app) : rowsOf(scope).find((r) => r.id === t.entryId)?.open() === true;
  // Looking at when a hello is leaves the card: it is not something to be done with. An app's row goes by itself once the app is added.
  if (ok && t.kind !== "hello" && t.kind !== "meeting" && t.kind !== "app") { opened.value = new Set([...opened.peek(), t.key]); if (!newHere.peek()?.first) gotIt(); }
  return ok;
}
/** Open a task that was kept for them, and make it theirs. Nobody else is told to do it. */
export function takeThing(t: Thing): boolean {
  const scope = activeTeamScope.peek(), me = scope?.self?.id;
  if (t.kind !== "task" || !scope || !me || !openThing(t)) return false;
  void api.portal(scope.account ?? "", "PATCH", `tasks/${encodeURIComponent(t.taskId)}`, { assignee: `user:${me}`, base: { assignee: null, assigneeLabel: null } })
    .then(() => toast(`“${t.title}” is yours`), (e) => toast(e instanceof HostError && e.status === 409 ? `Somebody else took “${t.title}” a moment ago` : `Mini could not make “${t.title}” yours. Take it on the board.`, { icon: "warn" }));
  return true;
}
/** Go to what a teammate has open. */
export function joinThem(id: string): boolean { const p = peopleHere.peek().find((x) => x.id === id); return !!p && goToPerson(p); }
/** Not new any more. */
export function gotIt(): void {
  const scope = activeTeamScope.peek(), me = scope?.self?.id, seen = found.peek()?.hellos.map(helloKey) ?? [];
  found.value = null;
  if (!scope || !me) return;
  const who = `${scope.account}|${me}`, mine = book()[who];
  if (mine) save(who, heard(known(mine, scope.key), seen));
}

/** For tests: forget everything this window holds. */
export function resetNewHereForTests(): void { held = {}; looking = ""; found.value = null; opened.value = new Set(); askedHello.clear(); }
