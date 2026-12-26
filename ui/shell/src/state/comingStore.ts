// Getting a first day ready for somebody who is not here yet (coming.ts has the rules): the dialog, what it reads and writes, and the
// line on Home for a person who has just been invited. Nothing is sent to them, and no task changes hands until they are here and
// take it: the Portal gives a task only to somebody who is in the place.
import { computed, signal, untracked } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import { api } from "../api/client";
import { COMING_MS, comingId, comingValue, invitedTo, mailKey, parseComing, waiting, type Coming, type Invited } from "./coming";
import { readCoreRoom, startersIn, writeCoreRoom } from "./coreRooms";
import { cleanWords, freeTasks } from "./firstDay";
import { NotDone, dropTask, peopleOf, putTask, type Put } from "./firstDayStore";
import { NotKept, whyNotKept } from "./firstStepsStore";
import { bare } from "./inboxLogic";
import { activeTeamScope } from "./itemDiscussions";
import { parseBoard, type BoardTask, type Member } from "./newHere";
import { randomWord } from "./starterValues";
import { placePath } from "./starters";
import { connection, contexts, toast } from "./store";

// ------------------------------------------------------------------ the dialog

export const comingSheet = signal<{ scope: CollabScope; mail?: string } | null>(null);
const mayGetReady = (s: CollabScope | null): boolean => !!s?.self && s.capabilities.canWrite && (s.kind === "workspace" || s.kind === "project");
export const canGetReady = computed(() => mayGetReady(activeTeamScope.value));
export function openComing(mail?: string, scope = activeTeamScope.peek()): void { if (scope && mayGetReady(scope)) comingSheet.value = { scope, ...(mail ? { mail } : {}) }; }
export const closeComing = (): void => { comingSheet.value = null; };

const orgOf = (s: CollabScope): string => bare(s.orgId ?? "");
/** Only who may invite people is told by the Portal whom they invited. */
export const mayInvite = (s: CollabScope): boolean => ["owner", "admin"].includes(contexts.value?.accounts.find((a) => a.id === s.account)?.orgs.find((o) => bare(o.id) === orgOf(s))?.role ?? "");
export async function readInvited(scope: CollabScope): Promise<Invited[]> {
  if (!untracked(() => mayInvite(scope))) return [];
  const raw = await api.portal<unknown>(scope.account ?? "", "GET", `orgs/${encodeURIComponent(orgOf(scope))}/invites`);
  return invitedTo(raw, scope.self?.id ?? "", { kind: scope.kind, id: bare((scope.kind === "project" ? scope.projectId : scope.workspaceId) ?? "") }, Date.now());
}
const readAll = async (scope: CollabScope): Promise<Coming[]> => (await startersIn(scope)).flatMap((e) => parseComing(e) ?? []);
const keysOf = async (scope: CollabScope, people: readonly Member[]): Promise<Map<string, Member>> => new Map(await Promise.all(people.flatMap((m) => (m.mail ? [mailKey(orgOf(scope), m.mail).then((k) => [k, m] as const)] : []))));

export interface ComingRead { waiting: Coming[]; tasks: { shown: BoardTask[]; more: number }; invited: Invited[]; /** Who is here already, by the key of their address. */ here: Map<string, Member> }
export async function readComing(scope: CollabScope): Promise<ComingRead> {
  const [all, people, board, invited] = await Promise.all([
    readAll(scope), peopleOf(scope, scope.self?.id ?? ""), api.portal<unknown>(scope.account ?? "", "GET", `${placePath(scope)}/board`), readInvited(scope).catch(() => []),
  ]);
  const here = await keysOf(scope, people), left = waiting(all, new Set(here.keys()), Date.now()), b = parseBoard(board), tasks = freeTasks(b);
  // One that is kept already is offered too, however far down the board it is.
  const kept = b.tasks.filter((t) => !t.assignee && t.column !== b.done && left.some((c) => c.by.id === scope.self?.id && c.task?.id === t.id) && !tasks.shown.includes(t));
  return { waiting: left, tasks: { shown: [...kept, ...tasks.shown], more: Math.max(0, tasks.more - kept.length) }, invited, here };
}
export const keyFor = (scope: CollabScope, mail: string): Promise<string> => mailKey(orgOf(scope), mail);

const session = `coming-${randomWord(12)}`;
export interface Kept { id: string; seq: number; was: unknown; /** The task that was written with it. */ made?: Put }
/** Keep it for them. Throws the reason in words. */
export async function keepComing(scope: CollabScope, who: { key: string; name: string }, pick: { words: string; task: { id: string; title: string } | null; /** The name of a task to put on the board for them, with nobody on it yet. */ write?: string }): Promise<Kept> {
  let made: Put | undefined;
  try {
    if (!pick.task && pick.write) made = await putTask(scope, pick.write);
    const task = pick.task ?? (made ? { id: made.id, title: made.title } : null);
    const doc = (await readCoreRoom(scope, "starters"))?.entries ?? [], id = comingId(who.key, scope.self?.id ?? ""), was = doc.find((e) => e.id === id), now = Date.now();
    const value = comingValue({ ...who, byName: scope.self?.name || "A teammate", words: cleanWords(pick.words), task });
    // Nobody came for these.
    const old = doc.filter((e) => e.id !== id && parseComing(e) && now - e.at > COMING_MS).slice(0, 20);
    const r = await writeCoreRoom(scope, "starters", session, [{ op: "set", id, value, ifSeq: was?.seq ?? 0 }, ...old.map((e) => ({ op: "del" as const, id: e.id, ifSeq: e.seq }))]);
    const mine = r?.applied.find((a) => a.i === 0);
    if (!mine) throw new NotKept("It was changed in another window a moment ago.");
    void lookComing(true);
    return { id, seq: mine.seq, was: was?.value ?? null, ...(made ? { made } : {}) };
  } catch (e) {
    if (e instanceof NotDone) throw new NotKept(e.message);
    if (made && !(await dropTask(scope, made).catch(() => false))) throw new NotKept(`${whyNotKept(e, scope).message} “${made.title}” is on the board.`);
    throw whyNotKept(e, scope);
  }
}
/** Not needed any more: they are not coming, or it was a mistake. */
export async function dropComing(scope: CollabScope, c: Coming): Promise<Kept> {
  const { value: was } = (await readCoreRoom(scope, "starters").catch((e) => { throw whyNotKept(e, scope); }))?.entries.find((e) => e.id === c.id) ?? { value: null };
  const r = await writeCoreRoom(scope, "starters", session, [{ op: "del", id: c.id, ifSeq: c.seq }]).catch((e) => { throw whyNotKept(e, scope); });
  if (!r?.applied.length) throw new NotKept("It was changed in another window a moment ago.");
  void lookComing(true);
  return { id: c.id, seq: 0, was };
}
export async function undoComing(scope: CollabScope, k: Kept): Promise<void> {
  try {
    const r = await writeCoreRoom(scope, "starters", session, [k.was ? { op: "set", id: k.id, value: k.was, ifSeq: k.seq } : { op: "del", id: k.id, ifSeq: k.seq }]);
    const stays = r?.applied.length && k.made && !(await dropTask(scope, k.made).catch(() => false));
    toast(!r?.applied.length ? "It was changed again since, so it stays" : stays ? `It is as it was, except “${k.made?.title}”: it is still on the board` : "It is as it was", r?.applied.length ? {} : { icon: "warn" });
  } catch (e) { toast(whyNotKept(e, scope).message, { icon: "warn" }); }
  void lookComing(true);
}

// ------------------------------------------------------------------ on Home

const KEY = "mini.coming.v1", KEPT = 200;
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
let held: string[] = [];
/** The invites this person said "Not now" to, on this computer. */
function put(): string[] { try { const v: unknown = JSON.parse(ls?.getItem(KEY) ?? "[]"); if (Array.isArray(v)) return v.filter((i): i is string => typeof i === "string"); } catch { /* what this window holds */ } return held; }
export const placeOf = (s: CollabScope | null): string | null => (s?.self && s.account ? JSON.stringify([s.account, s.self.id, s.key]) : null);
const found = signal<{ place: string; scope: CollabScope; who: Invited[] } | null>(null);
/** People this person invited here who have not come yet, and for whom nobody has anything ready. */
export const coming = computed(() => { const f = found.value; return f?.who.length && f.place === placeOf(activeTeamScope.value) ? f : null; });
export function notComingNow(): void {
  const f = found.peek();
  if (!f) return;
  held = [...put(), ...f.who.map((i) => i.id)].slice(-KEPT);
  try { ls?.setItem(KEY, JSON.stringify(held)); } catch { /* kept for this window */ }
  found.value = null;
}

const AGAIN_MS = 10 * 60_000;
const asked = new Map<string, number>();
export async function lookComing(again = false): Promise<void> {
  const scope = activeTeamScope.peek(), place = placeOf(scope);
  if (!scope || !place || !mayGetReady(scope) || connection.peek() !== "online" || (!again && Date.now() - (asked.get(place) ?? 0) < AGAIN_MS)) return;
  asked.set(place, Date.now());
  try {
    const no = new Set(put()), invited = (await readInvited(scope)).filter((i) => !no.has(i.id));
    const ready = new Set(invited.length ? (await readAll(scope)).map((c) => c.key) : []);
    const who = (await Promise.all(invited.map(async (i) => (ready.has(await keyFor(scope, i.mail)) ? null : i)))).filter((i) => i !== null);
    found.value = who.length ? { place, scope, who } : null;
  } catch { asked.delete(place); }
}
/** Somebody was invited, or an invite was taken up, while Home is up. */
export function inviteCame(ev: MiniEvent): void {
  const scope = activeTeamScope.peek(), e = ev as unknown as Record<string, unknown>;
  if (scope && ev.type === "portal.event" && e.account === scope.account && typeof e.action === "string" && e.action.startsWith("invite.")) void lookComing(true);
}

/** For tests: forget everything this window holds. */
export function resetComingForTests(): void { comingSheet.value = null; found.value = null; held = []; asked.clear(); }
