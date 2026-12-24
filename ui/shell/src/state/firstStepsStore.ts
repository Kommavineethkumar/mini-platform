// A team's first steps for everybody new (firstSteps.ts has the rules): reading the list and the ticks, keeping both, and whether the
// list is on this person's Home. It goes there by itself for somebody who is being welcomed to the place (newHereStore.ts), and for
// nobody else. Ticking a step tells the team, and the card says so; putting the list away does not.
import { computed, signal } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import type { CoreOp } from "@mini/types/coreRoom";
import { HostError, explain } from "../api/client";
import { readCoreRoom, writeCoreRoom } from "./coreRooms";
import { LIST_ID, cleanSteps, countDone, doneId, doneValue, isOn, listValue, oldDone, parseDone, parseList, parseStepsBook, putMine, ticked, type Mine, type Progress, type Step, type StepList, type StepsBook } from "./firstSteps";
import { activeTeamScope, eventIn, openItemOf } from "./itemDiscussions";
import { CORE } from "./layout";
import { waitingIn, type Missing } from "./stepsMissing";
import { newHere } from "./newHereStore";
import { randomWord } from "./starterValues";
import { appById, connection, toast } from "./store";

const session = `steps-${randomWord(12)}`;
export const newStepId = (): string => randomWord(12);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const myName = (scope: CollabScope): string => scope.self?.name || "A teammate";

/** Why it was not kept, in words. */
export class NotKept extends Error {}
export function whyNotKept(e: unknown, scope: CollabScope): NotKept {
  if (e instanceof NotKept) return e;
  if (e instanceof HostError && e.status === 403) return new NotKept(`You can look at this ${scope.kind === "project" ? "project" : "workspace"} but not change it.`);
  if (e instanceof HostError && e.code !== "upstream_error") return new NotKept(explain(e));
  return new NotKept("Mini cannot reach your team right now. Try again when you are connected.");
}

// ------------------------------------------------------------------ reading

export interface Steps { list: StepList | null; progress: Progress[]; /** What somebody new missed in it, until it is looked at. */ missing: Missing[] }
export async function readSteps(scope: CollabScope): Promise<Steps> {
  const entries = (await readCoreRoom(scope, "starters"))?.entries ?? [];
  return { list: entries.flatMap((e) => parseList(e) ?? [])[0] ?? null, progress: entries.flatMap((e) => parseDone(e) ?? []), missing: waitingIn(entries) };
}

const KEY = "mini.firststeps.v1";
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
const readBook = (): StepsBook | null => { try { const raw = ls?.getItem(KEY); return raw ? parseStepsBook(JSON.parse(raw)) : null; } catch { return null; } };
const book = signal<StepsBook>(readBook() ?? {});
function save(place: string, mine: Mine): void {
  book.value = putMine(readBook() ?? book.peek(), place, mine);
  try { ls?.setItem(KEY, JSON.stringify(book.peek())); } catch { /* kept for this window */ }
}
/** One place for one person on this computer. */
const placeOf = (scope: CollabScope | null): string | null => (scope?.self && scope.account ? JSON.stringify([scope.account, scope.self.id, scope.key]) : null);

/** What was read last, for the place it was read in. */
export const stepsRead = signal<(Steps & { place: string }) | null>(null);
/** The same, only while that place is in front. */
export const stepsHere = computed(() => { const r = stepsRead.value; return r && r.place === placeOf(activeTeamScope.value) ? r : null; });
/** The place in front is known to have no list yet, and this person could write one. */
export const noStepsYet = computed(() => { const s = activeTeamScope.value, r = stepsRead.value; return !!s?.capabilities.canWrite && !!r && r.place === placeOf(s) && !r.list; });
const asked = new Map<string, number>();
const AGAIN_MS = 10 * 60_000;
/** Read the list of the place in front. Asked when Home comes up there. `again`: something changed. */
export async function lookSteps(again = false): Promise<void> {
  const scope = activeTeamScope.peek(), place = placeOf(scope);
  if (!scope || !place || connection.peek() !== "online" || (!again && stepsRead.peek()?.place === place && Date.now() - (asked.get(place) ?? 0) < AGAIN_MS)) return;
  asked.set(place, Date.now());
  try {
    const got = await readSteps(scope);
    if (writing || placeOf(activeTeamScope.peek()) !== place) return;
    const mine = book.peek()[place], n = got.list?.steps.length ?? 0;
    // Finished some other time or on another computer: nothing is left to show.
    if (n && !mine?.away && stepsRead.peek()?.place !== place && countDone(got.list?.steps ?? [], ticksOf(got, scope, mine)) === n) save(place, { ...(mine ?? { on: Date.now() }), away: true });
    stepsRead.value = { ...got, place };
  } catch { asked.delete(place); }
}
/** A teammate changed the list, or ticked something. */
export function stepsChanged(ev: MiniEvent): void {
  const scope = activeTeamScope.peek();
  if (scope && ev.type === "portal.collab.ops" && isObj(ev.target) && ev.target.id === `${CORE}/starters` && eventIn(ev, scope)) void lookSteps(true);
}

/** Somebody who may only look at the place cannot tell the team, so their ticks stay on this computer. */
export const tellsTeam = (scope: CollabScope): boolean => scope.capabilities.canWrite;
const ticksOf = (s: Steps, scope: CollabScope, mine: Mine | undefined): string[] => (tellsTeam(scope) ? s.progress.find((p) => p.who.id === scope.self?.id)?.done : mine?.done) ?? [];

/** Whoever is being welcomed gets the list too. Whoever wrote it knows it. */
export function welcomeSteps(): void {
  const scope = activeTeamScope.peek(), place = placeOf(scope), read = stepsRead.peek();
  if (!place || read?.place !== place || !read.list || newHere.peek()?.scope.key !== scope?.key || read.list.by.id === scope?.self?.id || book.peek()[place]) return;
  save(place, { on: Date.now() });
}

export interface MySteps { scope: CollabScope; list: StepList; done: string[]; n: number }
/** The list as it is on this person's Home; null when it is not there. */
export const mySteps = computed<MySteps | null>(() => {
  const scope = activeTeamScope.value, place = placeOf(scope), read = stepsRead.value;
  if (!scope || !place || read?.place !== place || !read.list) return null;
  const mine = book.value[place], done = ticksOf(read, scope, mine);
  return isOn(mine, read.progress.find((p) => p.who.id === scope.self?.id), Date.now()) ? { scope, list: read.list, done, n: countDone(read.list.steps, done) } : null;
});
export function putAway(): void { const place = placeOf(activeTeamScope.peek()); if (place) save(place, { ...(book.peek()[place] ?? { on: Date.now() }), away: true }); }
/** Put the list on this person's own Home, also when they had put it away. */
export function showOnHome(scope: CollabScope): void {
  const place = placeOf(scope);
  if (!place) return;
  const done = book.peek()[place]?.done;
  save(place, { on: Date.now(), ...(done ? { done } : {}) });
  void lookSteps(true);
}

// ------------------------------------------------------------------ ticking

let queue: Promise<unknown> = Promise.resolve(), writing = 0;
/** Tick a step, or take the tick off. It shows at once, and goes back when it could not be kept. */
export function tick(id: string, on: boolean): Promise<void> {
  const scope = activeTeamScope.peek(), place = placeOf(scope), read = stepsRead.peek(), me = scope?.self?.id;
  if (!scope || !place || !me || read?.place !== place) return Promise.resolve();
  const mine = book.peek()[place] ?? { on: Date.now() }, done = ticked(ticksOf(read, scope, mine), id, on);
  save(place, tellsTeam(scope) ? mine : { ...mine, done });
  if (!tellsTeam(scope)) return Promise.resolve();
  const put = (d: string[]) => { const now = stepsRead.peek(); if (now?.place === place) stepsRead.value = { ...now, progress: [...now.progress.filter((p) => p.who.id !== me), { who: { id: me, name: myName(scope) }, done: d, at: Date.now() }] }; };
  put(done);
  // One after another, so the last tick is the last one written.
  writing++;
  const next = queue.then(async () => {
    try { if (!(await writeCoreRoom(scope, "starters", session, [{ op: "set", id: doneId(me), value: doneValue(done, myName(scope)) }]))?.applied.length) throw new NotKept("Your tick was not kept. Try again."); }
    catch (e) {
      const now = stepsRead.peek();
      if (now?.place === place) put(ticked(ticksOf(now, scope, undefined), id, !on));
      toast(whyNotKept(e, scope).message, { icon: "warn" });
    } finally { if (!--writing) void lookSteps(true); }
  });
  queue = next;
  return next;
}
/** Bring up what a step is about. */
export function openStep(s: Step, scope: CollabScope): boolean {
  if (!s.item) return false;
  if (openItemOf({ appId: s.item.app, key: s.item.key, viewId: s.item.view }, scope)) return true;
  const app = appById.peek().get(s.item.app);
  toast(`${s.item.title} cannot be opened. ${!app ? "Its app is not installed here." : app.enabled !== true ? `${app.manifest.name} is turned off here.` : "Its app did not open it."}`, { icon: "warn" });
  return false;
}

// ------------------------------------------------------------------ the list

/** Whose list the dialog shows; null when it is closed. */
export const stepsSheet = signal<CollabScope | null>(null);
export function openSteps(scope = activeTeamScope.peek()): void { if (scope?.self) stepsSheet.value = scope; }
export const closeSteps = (): void => { stepsSheet.value = null; };

export interface Kept { seq: number; was: unknown }
/** Keep the list for everybody new; none at all takes it away. `was`: the list this was written from. Throws `NotKept` with the reason. */
export async function keepSteps(scope: CollabScope, steps: readonly Step[], was: StepList | null): Promise<Kept> {
  const clean = cleanSteps(steps), ifSeq = was?.seq ?? 0;
  try {
    const old = oldDone((await readCoreRoom(scope, "starters"))?.entries ?? [], Date.now()).map((e): CoreOp => ({ op: "del", id: e.id, ifSeq: e.seq }));
    const op: CoreOp = clean.length ? { op: "set", id: LIST_ID, value: listValue(clean, myName(scope)), ifSeq } : { op: "del", id: LIST_ID, ifSeq };
    const mine = (await writeCoreRoom(scope, "starters", session, [op, ...old]))?.applied.find((a) => a.i === 0);
    if (!mine) throw new NotKept("A teammate changed this list while you had it open. Save again to put yours in its place, or close to leave theirs.");
    void lookSteps(true);
    // Taken away, it counts as not there: Portal puts a list back over 0.
    return { seq: clean.length ? mine.seq : 0, was: was?.value ?? null };
  } catch (e) { throw whyNotKept(e, scope); }
}
/** Put the list back as it was, unless somebody has changed it since. */
export async function undoSteps(scope: CollabScope, kept: Kept): Promise<void> {
  try {
    const r = await writeCoreRoom(scope, "starters", session, [kept.was ? { op: "set", id: LIST_ID, value: kept.was, ifSeq: kept.seq } : { op: "del", id: LIST_ID, ifSeq: kept.seq }]);
    toast(r?.applied.length ? "The first steps are as they were" : "Somebody has changed the first steps since, so they stay as they are");
    void lookSteps(true);
  } catch (e) { toast(whyNotKept(e, scope).message, { icon: "warn" }); }
}

/** For tests: forget everything this window holds. */
export function resetStepsForTests(): void { book.value = readBook() ?? {}; stepsRead.value = null; stepsSheet.value = null; asked.clear(); queue = Promise.resolve(); writing = 0; }
