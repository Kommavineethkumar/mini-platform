// Somebody covers for a teammate who is away (cover.ts has the rules): the dialog's state, what it reads and says, and what Home shows
// the two of them. It is about a workspace and all its projects, as a status is.
import { computed, effect, signal, untracked } from "@preact/signals";
import type { CollabScope, Context, MiniEvent } from "@mini/types";
import { dashboard } from "@mini/types/appIds";
import { api } from "../api/client";
import type { Days } from "./awayDays";
import { roomClosed, startersIn, writeCoreRoom, type CoreEntry } from "./coreRooms";
import { BACK_MAX, backId, backValue, cameOfTasks, LEFT_MAX, cleanLines, dueBefore, leftId, leftValue, parseBack, parseLeft, parseYes, standsOf, yesId, yesValue, type Back, type Cover, type DueTask, type Left, type Stands, type Yes } from "./cover";
import type { Came } from "./awayHandedLogic";
import { inOrder, openExtra, placesOf, readExtra, type Extra, type Thing } from "./coverThings";
import { mayTake } from "./firstDay";
import { peopleOf } from "./firstDayStore";
import { NotKept, whyNotKept } from "./firstStepsStore";
import { bare } from "./inboxLogic";
import { eventIn } from "./itemDiscussions";
import { CORE } from "./layout";
import { openTaskItem } from "./sharedItems";
import { randomWord } from "./starterValues";
import { STARTER_APPS } from "./starterApps";
import { apps, connection, contexts, eventTaps, goHome, openView, toast } from "./store";
import { amAway, canSay, clearStatus, coveringFor, myStatus, sayStatus, statusFailed, statusScope, type Away } from "./teamStatus";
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
  const before = awayNow.peek(), why = await sayStatus(words, end, cover);
  if (!why) { await keepLeft(scope, end.day, cover, before && { day: before.day, cover: before.cover.id }); void lookRoom(); }
  return why;
}
/**
 * What is due until then is kept by id, so that any computer can say what came of it. They are away either way, so nobody is stopped when
 * it fails. `before`: the covered absence that was said until now. The same one, changed, keeps what was finished meanwhile in the count;
 * what is still kept of an older one is not this one's.
 */
async function keepLeft(scope: CollabScope, back: string | undefined, cover: Cover | null, before: { day: string | undefined; cover: string } | null): Promise<void> {
  const me = scope.self?.id;
  if (!me || !back) return;
  try {
    const was = (await startersIn(scope)).flatMap((e) => (e.by === me ? parseLeft(e) ?? [] : []))[0];
    const same = !!before && was?.day === before.day && was?.cover?.id === before.cover;
    const due = cover ? await readMyDue(scope, back) : [], tasks = [...(same && was ? was.tasks : []), ...due.map((t) => t.id)];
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
const read = signal<{ place: string; scope: CollabScope; /** They were not away when it was read. */ back: boolean; /** The room `starters`. */ room: readonly CoreEntry[]; /** Written for this person. */ backs: Back[]; /** Written by them, by whom it is for. */ mine: ReadonlyMap<string, Back>; /** By whom it is and until when (`absence`). */ due: ReadonlyMap<string, DueTask[]>; extra: ReadonlyMap<string, readonly Extra[]>; yes: readonly Yes[]; /** Where each task of `came` stands; null for one that cannot be opened any more. */ stands: ReadonlyMap<string, Stands | null>; came: Returned | null } | null>(null);
const absence = (a: Away): string => `${a.id}@${a.status.day}`;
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
  const due = h?.due.get(absence(a)) ?? [];
  return { ...a, due, things: inOrder(due, h?.extra.get(absence(a)) ?? []), said: h?.mine.get(a.id) ?? null, yes: !!h?.yes.some((y) => y.to === a.id && y.by === h.scope.self?.id && y.day === a.status.day) };
}); });

/** What this person keeps for somebody now, also when they do not cover for them any more. */
export const saidFor = (id: string): Back | null => here.peek()?.mine.get(id) ?? null;

/** What changed since it was read, or could not be read. The rest stays as it was read. */
interface Stale { all: boolean; room: boolean; due: boolean; extra: boolean; tasks: ReadonlySet<string> }
const nothing = (): Stale => ({ all: false, room: false, due: false, extra: false, tasks: new Set() });
const both = (a: Stale, b: Partial<Stale>): Stale => ({ all: a.all || !!b.all, room: a.room || !!b.room, due: a.due || !!b.due, extra: a.extra || !!b.extra, tasks: new Set([...a.tasks, ...(b.tasks ?? [])]) });
const anyOf = (s: Stale): boolean => s.all || s.room || s.due || s.extra || s.tasks.size > 0;
/** `heard`: since the last look began. `owed`: what a look set out to read, until one has come through. */
let heard = nothing(), owed = nothing();
let askedAt = 0, wholeAt = 0, turn = 0, askedFor = "", looking = 0;
const AGAIN_MS = 10 * 60_000, AT_ONCE = 6;

/** The tasks of an absence that is over: those that were due, and those the one who covered saw besides. */
const listOf = (left: Left, yes: readonly Yes[], me: string): string[] => (left.cover && left.tasks.length ? [...new Set([...left.tasks, ...(yes.find((y) => y.to === me && y.by === left.cover?.id && y.day === left.day)?.tasks ?? [])])].slice(0, LEFT_MAX) : []);
/** Where the tasks stand: those in `had` as they were read, unless they are `again`. One that could not be read is `missed`, and stays as it was. */
async function readStands(scope: CollabScope, ids: readonly string[], had: ReadonlyMap<string, Stands | null> | undefined, again: (id: string) => boolean, missed: (id: string) => void): Promise<Map<string, Stands | null>> {
  const out = new Map(ids.flatMap((id) => { const was = had?.get(id); return was === undefined ? [] : [[id, was] as const]; })), ask = ids.filter((id) => !out.has(id) || again(id));
  for (let i = 0; i < ask.length; i += AT_ONCE) {
    await Promise.all(ask.slice(i, i + AT_ONCE).map(async (id) => {
      try { out.set(id, standsOf(await api.portal<unknown>(scope.account ?? "", "GET", `tasks/${encodeURIComponent(id)}`))); } catch (e) { if (roomClosed(e)) out.set(id, null); else missed(id); }
    }));
  }
  return out;
}

/** Read it when Home comes up, and what changed since. `again`: all of it. */
export async function lookCover(again = false): Promise<void> {
  if (again) heard = both(heard, { all: true });
  const scope = statusScope.peek(), place = placeOf(scope);
  // Not before it is known whether they are away themselves: what is read goes by that, and then it is read once.
  if (!scope?.self || !place || connection.peek() !== "online" || (amAway.peek() === undefined && !statusFailed.peek())) return;
  const who = coveringFor.peek().filter((a) => a.status.day), back = amAway.peek() === false, what = `${place} ${back} ${who.map(absence).join()}`;
  if (!anyOf(heard) && askedFor === what && Date.now() - askedAt < AGAIN_MS) return;
  const mine = ++turn, me = scope.self.id, had = read.peek(), was = had?.place === place ? had : null, todo = both(owed, heard), whole = !was || todo.all || Date.now() - wholeAt >= AGAIN_MS;
  let missed = nothing();
  owed = todo; heard = nothing(); askedFor = what; askedAt = Date.now(); looking++;
  /** One part of what falls to them, for each they cover for. */
  const each = async <T>(old: ReadonlyMap<string, T> | undefined, anew: boolean, part: "due" | "extra", ask: (a: Away) => Promise<T>): Promise<Map<string, T>> => {
    const out = new Map<string, T>();
    await Promise.all(who.map(async (a) => {
      const id = absence(a), kept = old?.get(id);
      if (kept !== undefined) out.set(id, kept);
      if (kept === undefined || anew) try { out.set(id, await ask(a)); } catch { missed = both(missed, { [part]: true }); }
    }));
    return out;
  };
  try {
    const [room, due, extra] = await Promise.all([was && !whole && !todo.room && was.back === back ? was.room : startersIn(scope),
      each(was?.due, whole || todo.due, "due", (a) => readDue(scope, a.id, a.status.day ?? "")),
      each(was?.extra, whole || todo.extra, "extra", (a) => readExtra(scope, a.id, a.status.day ?? ""))]);
    const all = room.flatMap((e) => parseBack(e) ?? []), yes = room.flatMap((e) => parseYes(e) ?? []), left = back ? room.flatMap((e) => (e.by === me ? parseLeft(e) ?? [] : []))[0] : undefined;
    const ids = left ? listOf(left, yes, me) : [], stands = await readStands(scope, ids, was?.stands, (id) => whole || todo.tasks.has(id), (id) => { missed = both(missed, { tasks: new Set([id]) }); });
    if (mine !== turn) return;
    // A task that cannot be opened any more is left out.
    const cover = left?.cover, now = ids.flatMap((id) => stands.get(id) ?? []), came = !left || !cover ? null : ids.some((id) => !stands.has(id)) ? was?.came ?? null : now.length ? { left, cover, came: cameOfTasks(now, me, cover, STARTER_APPS.task.id) } : null;
    read.value = { place, scope, back, room, yes, stands, came, extra, due, backs: all.filter((b) => b.to === me).sort((a, b) => b.at - a.at), mine: new Map(all.filter((b) => b.by.id === me).map((b) => [b.to, b])) };
    if (whole) wholeAt = Date.now();
    owed = missed;
    if (anyOf(missed)) askedFor = "";
  } catch { if (mine === turn) askedFor = ""; /* asked again the next time Home comes up */ } finally { looking--; }
}
/** Something was written in the room, by this window. */
const lookRoom = (): Promise<void> => { heard = both(heard, { room: true }); return lookCover(); };

/** A task that is on none of the lists: whether it can be on somebody's now. A list is read again only for that. */
function mayJoin(action: string, detail: unknown): boolean {
  if (/^task\.(delet|forget|review|approval|dependency|work|dispatch)/.test(action)) return false;
  const d = isObj(detail) ? detail : {};
  if ("assignee" in d) return coveringFor.peek().some((a) => d.assignee === `user:${a.id}`);
  return !Array.isArray(d.fields) || d.fields.some((f) => f === "due" || f === "assignee" || f === "column");
}
/** What the Portal says has changed, also while Home is away: only what is about something read here is read again. */
function hear(ev: MiniEvent): void {
  const scope = statusScope.peek(), e = ev as unknown as Record<string, unknown>;
  if (!scope) return;
  if (ev.type === "events.lagged" || ev.type === "portal.resync") { if (!e.account || e.account === scope.account) heard = both(heard, { all: true }); return; }
  if (ev.type === "portal.collab.ops") {
    const id = isObj(ev.target) ? ev.target.id : "";
    if (id === `${CORE}/starters`) { if (eventIn(ev, scope)) heard = both(heard, { room: true }); return; }
    if (coveringFor.peek().length && (id === `${dashboard}/duties` ? eventIn(ev, scope) : id === `${STARTER_APPS.event.id}/schedule` && placesOf(scope).some((p) => eventIn(ev, p.scope)))) heard = both(heard, { extra: true });
    return;
  }
  if (ev.type !== "portal.event" || e.account !== scope.account || typeof e.action !== "string" || !e.action.startsWith("task.") || /^task\.(comment|react)/.test(e.action)) return;
  const id = typeof e.targetId === "string" ? bare(e.targetId) : "", h = read.peek();
  // While they are being read it is not known yet which they are.
  if (looking || h?.stands.has(id)) heard = both(heard, { tasks: new Set([id]) });
  if (!coveringFor.peek().length) return;
  const listed = !!h && [...h.due.values()].some((l) => l.some((t) => t.id === id)), inIt = typeof e.workspaceId !== "string" || bare(e.workspaceId) === bare(scope.workspaceId ?? "");
  if (listed || (inIt && mayJoin(e.action, e.detail))) heard = both(heard, { due: true });
}
eventTaps.add(hear);

/** Something that is shown changed while Home is up. A board that is being tidied sends many of these at once. */
export function coverCame(): void {
  if (heard.all || heard.room) void lookCover();
  else if (anyOf(heard)) soon ??= setTimeout(() => { soon = undefined; void lookCover(); }, 1500);
}
let soon: ReturnType<typeof setTimeout> | undefined;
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
  } catch (e) { throw whyNotKept(e, scope); } finally { await lookRoom(); }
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
    await lookRoom();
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
    toast(`${a.name} sees that you cover`, { icon: "check", action: "Undo", undo: true, onAction: () => { void writeCoreRoom(scope, "starters", session, [{ op: "del", id }]).then(lookRoom, (e: unknown) => { toast(whyNotKept(e, scope).message, { icon: "warn" }); }); } });
    await lookRoom();
    return true;
  } catch (e) { toast(whyNotKept(e, scope).message, { icon: "warn" }); return false; }
}
/** They have read what came of it, and with it what the one who covered wrote. True when it went. */
export async function gotCame(scope: CollabScope, r: Returned, note: Back | null): Promise<boolean> {
  if (note && !(await gotBack(scope, note))) return false;
  try {
    await writeCoreRoom(scope, "starters", session, [{ op: "set", id: r.left.id, value: leftValue(r.left.day, r.cover, []), ifSeq: r.left.seq }, { op: "del", id: yesId(scope.self?.id ?? "", r.cover.id) }]);
    await lookRoom();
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
      void lookCover();
    });
  });
}
/** "You cover for Asha until Monday". */
export const coverTitle = (a: Away, now: number): string => ["You cover for", a.name, untilWords({ ...a.status, text: "" }, now)].filter(Boolean).join(" ");

/** For tests: forget everything this window holds. */
export function resetCoverForTests(): void { awaySheet.value = null; read.value = null; held = []; readHere.value = []; heard = nothing(); owed = nothing(); askedAt = 0; wholeAt = 0; askedFor = ""; turn++; clearTimeout(soon); soon = undefined; }
