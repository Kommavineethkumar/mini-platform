// The welcome for someone new to a team's workspace or project: what is read, what is remembered on this computer, and when the card
// shows. The rules are newHere.ts. Everything here only reads, and nothing is told to the team: a teammate cannot see that a
// person has or has not been welcomed. A read that fails shows no card, and it is tried again the next time Home comes up.
import { computed, signal } from "@preact/signals";
import type { CollabScope, ContextsTree } from "@mini/types";
import { collabScopeKey } from "@mini/types/collab";
import { api } from "../api/client";
import { bare } from "./inboxLogic";
import { activeTeamScope } from "./itemDiscussions";
import { begin, faces, greeted, isNews, known, parseBoard, parseBook, thingsFirst, type Book, type Face, type Member, type Mine, type OnBoard, type Thing } from "./newHere";
import { goToPerson, peopleHere } from "./peopleHere";
import { openShared } from "./sharedItems";
import { STARTER_APPS } from "./starterApps";
import { placePath, readStarted, type Started } from "./starters";
import { appById, connection, contexts } from "./store";
import { loadShelf, rowsOf } from "./teamShelf";

const KEY = "mini.newhere.v1";
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
let held: Book = {};
function book(): Book {
  try { const raw = ls?.getItem(KEY); if (raw) return parseBook(JSON.parse(raw)); } catch { /* what this window holds */ }
  return held;
}
function save(who: string, mine: Mine): void {
  held = { ...book(), [who]: mine };
  try { ls?.setItem(KEY, JSON.stringify(held)); } catch { /* kept for this window */ }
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

interface Found { key: string; place: { description: string; lead: string | null }; members: Member[]; board: OnBoard; started: Started | null }
const found = signal<Found | null>(null);
/** Things that were opened from the card, so the next one leads. */
const opened = signal<ReadonlySet<string>>(new Set());

const membersOf = (raw: unknown): Member[] => list(raw, "members").flatMap((m) => (typeof m.userId === "string" && typeof m.name === "string" ? [{ userId: m.userId, name: m.name, role: typeof m.role === "string" ? m.role : "" }] : []));

async function joinedAt(scope: CollabScope, me: string): Promise<number | null> {
  const q = new URLSearchParams({ q: scope.self?.name ?? "" });
  const it = list(await api.portal(scope.account as string, "GET", `orgs/${encodeURIComponent(scope.orgId as string)}/members?${q}`), "members").find((m) => m.userId === me);
  return typeof it?.joinedAt === "number" ? it.joinedAt : null;
}

let looking = "";
/** Work out whether the person is new in the place in front, and read what to say. Asked when Home comes up there. */
export async function lookIfNew(): Promise<void> {
  const scope = activeTeamScope.peek(), me = scope?.self?.id, tree = contexts.peek();
  if (!scope?.account || !me || !scope.orgId || connection.peek() !== "online" || found.peek()?.key === scope.key || looking === scope.key) return;
  if (tree?.accounts.find((a) => a.id === scope.account)?.status === "offline") return;
  const who = `${scope.account}|${me}`, account = scope.account;
  looking = scope.key;
  try {
    let mine = book()[who];
    if (!mine) { mine = begin(placesOf(tree, account), await joinedAt(scope, me), Date.now()); save(who, mine); }
    if (!isNews(mine, scope.key, Date.now())) return;
    const path = placePath(scope), get = (p: string) => api.portal<unknown>(account, "GET", p);
    const [about, people, board, started] = await Promise.all([get(path), get(`${path}/members`), get(`${path}/board`), readStarted(scope), loadShelf(scope)]);
    const raw = isObj(about) ? about[scope.kind] : null, it = isObj(raw) ? raw : {};
    let members = membersOf(people);
    // A project may be open to its whole workspace without naming anybody.
    if (scope.kind === "project" && !members.some((m) => m.userId !== me)) members = membersOf(await get(`workspaces/${encodeURIComponent(bare(scope.workspaceId))}/members`));
    // Whoever made the place knows it, and where there is nobody else there is nobody to welcome them.
    if (it.createdBy === me || !members.some((m) => m.userId !== me)) { save(who, known(book()[who] ?? mine, scope.key)); return; }
    save(who, greeted(book()[who] ?? mine, scope.key, Date.now()));
    if (activeTeamScope.peek()?.key !== scope.key) return;
    opened.value = new Set();
    found.value = { key: scope.key, place: { description: typeof it.description === "string" ? it.description.trim() : "", lead: typeof it.leadUserId === "string" ? it.leadUserId : null }, members, board: parseBoard(board), started };
  } catch { /* asked again the next time Home comes up */ }
  finally { if (looking === scope.key) looking = ""; }
}

export interface NewHere { scope: CollabScope; description: string; started: Started | null; people: { shown: Face[]; more: number }; things: Thing[]; /** The one thing to do first, of those not opened yet. */ first: Thing | null; /** Somebody to join, when there is nothing to open. */ join: { id: string; name: string } | null }
const day = (key: string): string => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }); };

/** What the card says; null when the person is not new here. */
export const newHere = computed<NewHere | null>(() => {
  const f = found.value, scope = activeTeamScope.value, me = scope?.self?.id;
  if (!f || !scope || !me || scope.key !== f.key) return null;
  const here = peopleHere.value, boardHere = appById.value.get(STARTER_APPS.task.id)?.enabled === true;
  const things = thingsFirst(boardHere ? f.board : { tasks: [], done: null }, rowsOf(scope).filter((r) => !r.blocked), me, scope.capabilities.canWrite, day);
  const first = things.find((t) => !opened.value.has(t.key)) ?? null, shows = here.find((p) => p.id !== me && p.item);
  return { scope, description: f.place.description, started: f.started, people: faces(f.members, me, f.place.lead, new Set(here.map((p) => p.id))), things, first, join: things.length || !shows ? null : { id: shows.id, name: shows.name } };
});

/** Open one of the things. True when it opened. */
export function openThing(t: Thing): boolean {
  const scope = activeTeamScope.peek();
  if (!scope) return false;
  const ok = t.kind === "task" ? openShared(STARTER_APPS.task.id, t.taskId) !== null : rowsOf(scope).find((r) => r.id === t.entryId)?.open() === true;
  if (ok) { opened.value = new Set([...opened.peek(), t.key]); if (!newHere.peek()?.first) gotIt(); }
  return ok;
}
/** Go to what a teammate has open. */
export function joinThem(id: string): boolean { const p = peopleHere.peek().find((x) => x.id === id); return !!p && goToPerson(p); }
/** Not new any more. */
export function gotIt(): void {
  const scope = activeTeamScope.peek(), me = scope?.self?.id;
  found.value = null;
  if (!scope || !me) return;
  const who = `${scope.account}|${me}`, mine = book()[who];
  if (mine) save(who, known(mine, scope.key));
}

/** For tests: forget everything this window holds. */
export function resetNewHereForTests(): void { held = {}; looking = ""; found.value = null; opened.value = new Set(); }
