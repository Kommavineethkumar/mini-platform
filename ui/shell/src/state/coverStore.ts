// Somebody covers for a teammate who is away (cover.ts has the rules): the dialog's state, what it reads and says, and what Home shows
// the two of them. It is about a workspace and all its projects, as a status is.
import { computed, effect, signal, untracked } from "@preact/signals";
import type { CollabScope, Context, MiniEvent } from "@mini/types";
import { dashboard } from "@mini/types/appIds";
import { api } from "../api/client";
import type { Days } from "./awayDays";
import { roomClosed, startersIn, writeCoreRoom } from "./coreRooms";
import { BACK_MAX, backId, backValue, cameOfTasks, LEFT_MAX, cleanLines, dueBefore, leftId, leftValue, parseBack, parseLeft, parseYes, standsOf, yesId, yesValue, type Back, type Cover, type DueTask, type Left, type Stands, type Yes } from "./cover";
import type { Came } from "./awayHandedLogic";
import { inOrder, openExtra, readExtra, type Extra, type Thing } from "./coverThings";
import { mayTake } from "./firstDay";
import { peopleOf } from "./firstDayStore";
import { NotKept, whyNotKept } from "./firstStepsStore";
import { bare } from "./inboxLogic";
import { eventIn } from "./itemDiscussions";
import { CORE } from "./layout";
import { openTaskItem } from "./sharedItems";
import { randomWord } from "./starterValues";
import { STARTER_APPS } from "./starterApps";
import { apps, connection, contexts, goHome, openView, toast } from "./store";
import { amAway, canSay, clearStatus, coveringFor, myStatus, sayStatus, statusScope, type Away } from "./teamStatus";
import { untilWords, type End } from "./teamStatusLogic";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// ------------------------------------------------------------------ going away

/** `days`: what they said already in Schedule, to begin with. */
export const awaySheet = signal<{ scope: CollabScope; days?: Days } | null>(null);
export const canGoAway = canSay;
export function openAway(days?: Days): void { const scope = statusScope.peek(); if (scope && canSay.peek()) awaySheet.value = { scope, ...(days ? { days } : {}) }; }
export const closeAway = (): void => { awaySheet.value = null; };

/** What is with somebody in the workspace and has to be done before `back`, wherever in it. */
async function readDue(scope: CollabScope, who: string, back: string): Promise<DueTask[]> {
  return dueBefore(await api.portal<unknown>(scope.account ?? "", "GET", `orgs/${encodeURIComponent(bare(scope.orgId ?? ""))}/tasks?assignee=${encodeURIComponent(`user:${who}`)}`), bare(scope.workspaceId ?? ""), back);
}
export const readMyDue = (scope: CollabScope, back: string): Promise<DueTask[]> => readDue(scope, scope.self?.id ?? "", back);
/** Who can cover: people here who may change things. */
export async function readCoverers(scope: CollabScope): Promise<{ id: string; name: string }[]> {
  const me = scope.self?.id ?? "";
  return (await peopleOf(scope, me)).filter((m) => m.userId !== me && mayTake(m) && !!m.name.trim()).map((m) => ({ id: m.userId, name: m.name.trim() })).sort((a, b) => a.name.localeCompare(b.name));
}
/** Say it to the workspace. Null when it went through, else why not. */
export async function goAway(scope: CollabScope, words: string, end: End, cover: Cover | null): Promise<string | null> {
  if (statusScope.peek()?.key !== scope.key) return "Another workspace is in front now. Close this and open it again there.";
  const already = !!amAway.peek(), why = await sayStatus(words, end, cover);
  if (!why) await keepLeft(scope, end.day, cover, already);
  return why;
}
/** What is due until then is kept by id, so that any computer can say what came of it. They are away either way, so nobody is stopped when it fails. */
async function keepLeft(scope: CollabScope, back: string | undefined, cover: Cover | null, already: boolean): Promise<void> {
  const me = scope.self?.id;
  if (!me || !back) return;
  try {
    const was = (await startersIn(scope)).flatMap((e) => (e.by === me ? parseLeft(e) ?? [] : []))[0];
    // The same absence, changed: what was finished meanwhile stays in the count.
    const due = cover ? await readMyDue(scope, back) : [], tasks = [...(already && was ? was.tasks : []), ...due.map((t) => t.id)];
    await writeCoreRoom(scope, "starters", session, [{ op: "set", id: leftId(me), value: leftValue(back, cover, tasks) }]);
  } catch { /* the list on return is a help, not a promise */ }
}
/** Back, also when it is earlier than was said. */
export async function amBack(): Promise<boolean> {
  const why = await clearStatus();
  toast(why ? `You are still shown as away. ${why}` : "Your team sees that you are back", { icon: why ? "warn" : "check" });
  return !why;
}

// ------------------------------------------------------------------ on Home

const ls = typeof localStorage === "undefined" ? undefined : localStorage, KEPT = 40;
/** A list of words kept on this computer; `held` is what this window has when it cannot be read. */
function stored(key: string, held: string[] = []): string[] { try { const v: unknown = JSON.parse(ls?.getItem(key) ?? "[]"); if (Array.isArray(v)) return v.filter((i): i is string => typeof i === "string"); } catch { /* what this window holds */ } return held; }
const storeList = (key: string, list: readonly string[]): void => { try { ls?.setItem(key, JSON.stringify(list)); } catch { /* kept for this window */ } };

const placeOf = (s: CollabScope | null): string | null => (s?.self && s.account ? JSON.stringify([s.account, s.self.id, s.key]) : null);
const read = signal<{ place: string; scope: CollabScope; /** Written for this person. */ backs: Back[]; /** Written by them, by whom it is for. */ mine: ReadonlyMap<string, Back>; due: ReadonlyMap<string, DueTask[]>; extra: ReadonlyMap<string, readonly Extra[]>; yes: readonly Yes[]; came: Returned | null } | null>(null);
/** What came of the tasks that were due while they were away: read once they are back, until they say "Got it". `yes`: what the one who covered saw besides. */
export interface Returned { left: Left; cover: { id: string; name: string }; came: Came[] }
const here = computed(() => { const r = read.value; return r && r.place === placeOf(statusScope.value) ? r : null; });
/** This person's own absence, while somebody covers it. */
export const awayNow = computed(() => { const s = myStatus.value; return s?.cover ? { ...s, cover: s.cover } : null; });
/** Notes this person has read that the Portal would not let them take out: an older one leaves that to whoever wrote it. They stay away on this computer. */
const HAD = "mini.cover.read.v1", readHere = signal<string[]>(stored(HAD));
const readKey = (b: Back): string => `${b.id} ${b.seq}`;
/** What was written for this person while they were away, the newest first, until they say "Got it". */
export const backs = computed(() => { const h = here.value, all = h?.backs.filter((b) => !readHere.value.includes(readKey(b))) ?? []; return h && all.length ? { scope: h.scope, backs: all } : null; });
export const returned = computed(() => { const h = here.value; return h?.came && amAway.value === false ? { scope: h.scope, ...h.came } : null; });
/** Whether whoever covers for this person said that they do, for this absence. */
export const saidYes = computed(() => { const s = awayNow.value, me = statusScope.value?.self?.id; return !!s && !!here.value?.yes.some((y) => y.to === me && y.by === s.cover.id && y.day === s.day); });
/** `things`: the tasks, the meetings and the duty days that fall to this person, by day. `yes`: they said that they cover, for this absence. */
export interface Covering extends Away { due: DueTask[]; things: Thing[]; said: Back | null; yes: boolean }
/** Whom this person covers for, and what cannot wait. */
export const covering = computed<Covering[]>(() => { const h = here.value; return coveringFor.value.map((a) => {
  const due = h?.due.get(a.id) ?? [];
  return { ...a, due, things: inOrder(due, h?.extra.get(a.id) ?? []), said: h?.mine.get(a.id) ?? null, yes: !!h?.yes.some((y) => y.to === a.id && y.by === h.scope.self?.id && y.day === a.status.day) };
}); });

/** What this person keeps for somebody now, also when they do not cover for them any more. */
export const saidFor = (id: string): Back | null => here.peek()?.mine.get(id) ?? null;

let askedAt = 0, turn = 0, askedFor = "";
const AGAIN_MS = 10 * 60_000;
/** What came of the tasks of an absence that is over. A task that cannot be opened any more is left out. */
async function readCame(scope: CollabScope, left: Left, yes: readonly Yes[]): Promise<Returned | null> {
  const me = scope.self?.id ?? "", { cover } = left;
  if (!cover || !left.tasks.length) return null;
  const seen = yes.find((y) => y.to === me && y.by === cover.id && y.day === left.day), all = [...new Set([...left.tasks, ...(seen?.tasks ?? [])])].slice(0, LEFT_MAX), out: Stands[] = [];
  for (let i = 0; i < all.length; i += AT_ONCE) {
    out.push(...(await Promise.all(all.slice(i, i + AT_ONCE).map((id) => api.portal<unknown>(scope.account ?? "", "GET", `tasks/${encodeURIComponent(id)}`)
      .then(standsOf, (e: unknown) => { if (roomClosed(e)) return null; throw e; })))).flatMap((t) => t ?? []));
  }
  return out.length ? { left, cover, came: cameOfTasks(out, me, cover, STARTER_APPS.task.id) } : null;
}
const AT_ONCE = 6;

/** Read it when Home comes up. `again`: something changed; "tasks" when it was only tasks, which leaves the meetings and duties as they were read. */
export async function lookCover(again: boolean | "tasks" = false): Promise<void> {
  const scope = statusScope.peek(), place = placeOf(scope), who = coveringFor.peek().filter((a) => a.status.day), back = amAway.peek() === false, what = `${back} ${who.map((a) => `${a.id}@${a.status.day}`).join()}`;
  if (!scope?.self || !place || connection.peek() !== "online" || (!again && read.peek()?.place === place && askedFor === what && Date.now() - askedAt < AGAIN_MS)) return;
  const mine = ++turn, me = scope.self.id;
  const had = read.peek(), was = had?.place === place ? had : null, keep = again === "tasks" && askedFor === what;
  askedFor = what;
  try {
    const [room, due, extra] = await Promise.all([startersIn(scope),
      Promise.all(who.map((a) => readDue(scope, a.id, a.status.day ?? "").catch(() => was?.due.get(a.id) ?? []))),
      Promise.all(who.map((a) => { const old = was?.extra.get(a.id); return keep && old ? old : readExtra(scope, a.id, a.status.day ?? "").catch(() => old ?? []); }))]);
    const all = room.flatMap((e) => parseBack(e) ?? []), yes = room.flatMap((e) => parseYes(e) ?? []), left = back ? room.flatMap((e) => (e.by === me ? parseLeft(e) ?? [] : []))[0] : undefined;
    const came = left ? await readCame(scope, left, yes).catch(() => was?.came ?? null) : null;
    if (mine !== turn) return;
    read.value = { place, scope, yes, came, extra: new Map(who.map((a, i) => [a.id, extra[i]])), backs: all.filter((b) => b.to === me).sort((a, b) => b.at - a.at), mine: new Map(all.filter((b) => b.by.id === me).map((b) => [b.to, b])), due: new Map(who.map((a, i) => [a.id, due[i]])) };
    askedAt = Date.now();
  } catch { /* asked again the next time Home comes up */ }
}
/** Somebody wrote something down, or a task changed, while Home is up. */
export function coverCame(ev: MiniEvent): void {
  const scope = statusScope.peek(), e = ev as unknown as Record<string, unknown>;
  if (!scope) return;
  if (ev.type === "portal.collab.ops") {
    if (!isObj(ev.target)) return;
    if (ev.target.id === `${CORE}/starters` && eventIn(ev, scope)) void lookCover(true);
    else if (coveringFor.peek().length && e.account === scope.account && (ev.target.id === `${STARTER_APPS.event.id}/schedule` || ev.target.id === `${dashboard}/duties`)) lookSoon(true);
    return;
  }
  if (ev.type === "portal.event" && e.account === scope.account && typeof e.action === "string" && e.action.startsWith("task.") && (coveringFor.peek().length || here.peek()?.came)) lookSoon(false);
}
/** A board that is being tidied sends many of these at once. `all`: more than tasks changed. */
let soon: ReturnType<typeof setTimeout> | undefined, soonAll = false;
const lookSoon = (all: boolean): void => { soonAll ||= all; soon ??= setTimeout(() => { const whole = soonAll; soon = undefined; soonAll = false; void lookCover(whole || "tasks"); }, 1500); };
/** Bring up one of the things. True when it opened. */
export const openThing = (t: Thing): boolean => (t.kind === "task" ? openDue(t.task) : openExtra(t));
/** Bring up a task, in the project it is in. True when it opened. */
export function openDue(t: DueTask): boolean {
  const at = contexts.peek()?.active;
  if (!at) return false;
  const context: Context = { ...(at.account ? { account: at.account } : {}), ...(at.org ? { org: at.org } : {}), workspace: at.workspace, ...(t.project ? { project: t.project.id } : {}) };
  return openTaskItem(t.id, context) !== null;
}

const session = `cover-${randomWord(12)}`;
/** Keep what somebody should know when they are back; no words takes it away. `was`: the note these words were written over, which a newer one is not. Throws the reason in words. */
export async function keepBack(to: string, words: string, was: Back | null): Promise<void> {
  const scope = statusScope.peek(), me = scope?.self;
  if (!scope || !me) throw new NotKept("Mini does not know who you are here. Sign in again, then try once more.");
  const id = backId(to, me.id), clean = cleanLines(words, BACK_MAX);
  try {
    const r = await writeCoreRoom(scope, "starters", session, [clean ? { op: "set", id, value: backValue(clean, me.name || "A teammate"), ifSeq: was?.seq ?? 0 } : { op: "del", id, ifSeq: was?.seq ?? 0 }]);
    if (!r?.applied.length) throw new NotKept("It was changed in another window a moment ago. Your words are still here, so you can try again.");
  } catch (e) { throw whyNotKept(e, scope); } finally { await lookCover(true); }
}
/** The lines a note got since it stood as `was` that are not among `words`: an agent adds to it while the person writes. */
export const addedSince = (was: Back | null, now: Back | null, words: string): string => {
  const known = new Set([...(was?.words ?? "").split("\n"), ...cleanLines(words, Number.MAX_SAFE_INTEGER).split("\n")]);
  return (now?.words ?? "").split("\n").filter((l) => l && !known.has(l)).join("\n");
};
/** They have read it: it goes, everywhere they are signed in. True when it went. */
export async function gotBack(scope: CollabScope, b: Back): Promise<boolean> {
  try {
    const r = await writeCoreRoom(scope, "starters", session, [{ op: "del", id: b.id, ifSeq: b.seq }]);
    await lookCover(true);
    if (r?.rejected.some((x) => x.code === "not_yours")) { readHere.value = [...readHere.peek(), readKey(b)].slice(-KEPT); storeList(HAD, readHere.peek()); return true; }
    // More was written since this was read: that is shown first.
    return !!r?.applied.length;
  } catch (e) { toast(whyNotKept(e, scope).message, { icon: "warn" }); return false; }
}

/** "I’ll cover": the one who is away reads that they said yes. Told in this window only when it did not get through. */
export async function sayYes(a: Covering): Promise<boolean> {
  const scope = statusScope.peek(), me = scope?.self?.id;
  if (!scope || !me || !a.status.day) return false;
  const id = yesId(a.id, me);
  try {
    await writeCoreRoom(scope, "starters", session, [{ op: "set", id, value: yesValue(a.status.day, a.due.map((t) => t.id)) }]);
    toast(`${a.name} sees that you cover`, { icon: "check", action: "Undo", undo: true, onAction: () => { void writeCoreRoom(scope, "starters", session, [{ op: "del", id }]).then(() => lookCover(true), (e: unknown) => { toast(whyNotKept(e, scope).message, { icon: "warn" }); }); } });
    await lookCover(true);
    return true;
  } catch (e) { toast(whyNotKept(e, scope).message, { icon: "warn" }); return false; }
}
/** They have read what came of it, and with it what the one who covered wrote. True when it went. */
export async function gotCame(scope: CollabScope, r: Returned, note: Back | null): Promise<boolean> {
  if (note && !(await gotBack(scope, note))) return false;
  try {
    await writeCoreRoom(scope, "starters", session, [{ op: "set", id: r.left.id, value: leftValue(r.left.day, r.cover, []), ifSeq: r.left.seq }, { op: "del", id: yesId(scope.self?.id ?? "", r.cover.id) }]);
    await lookCover(true);
    return true;
  } catch (e) { toast(whyNotKept(e, scope).message, { icon: "warn" }); return false; }
}
/** The Board's own page for it (My tasks, "Back to work"), with those that are done or with somebody else now. */
export const openBackToWork = (r: Returned): boolean => openView({ appId: STARTER_APPS.task.id, viewId: "mine", params: { back: { at: r.left.at, tasks: r.came.filter((c) => c.kind !== "still").map((c) => c.gone.key.replace(/^task:/, "")) } } }) !== null;
export const boardHere = (): boolean => apps.value.some((x) => x.id === STARTER_APPS.task.id && x.enabled);

// ------------------------------------------------------------------ being asked

const KEY = "mini.cover.heard.v1";
let held: string[] = [];
/** The one who covers is told once for each absence, wherever they are in Mini; Home has the rest. */
export function wireCover(): () => void {
  return effect(() => {
    const now = coveringFor.value, place = placeOf(statusScope.value);
    if (!place || !now.length) return;
    untracked(() => {
      const known = stored(KEY, held), fresh = now.map((a) => ({ a, key: JSON.stringify([place, a.id, a.status.day ?? ""]) })).filter((f) => !known.includes(f.key));
      if (!fresh.length) return;
      held = [...known, ...fresh.map((f) => f.key)].slice(-KEPT);
      storeList(KEY, held);
      for (const { a } of fresh) toast(coverTitle(a, Date.now()), { icon: "users", action: "Show", onAction: () => { goHome(); }, ttl: 10_000 });
      void lookCover(true);
    });
  });
}
/** "You cover for Asha until Monday". */
export const coverTitle = (a: Away, now: number): string => ["You cover for", a.name, untilWords({ ...a.status, text: "" }, now)].filter(Boolean).join(" ");

/** For tests: forget everything this window holds. */
export function resetCoverForTests(): void { awaySheet.value = null; read.value = null; held = []; readHere.value = []; askedAt = 0; askedFor = ""; turn++; clearTimeout(soon); soon = undefined; soonAll = false; }
