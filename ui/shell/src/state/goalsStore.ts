// The goals of a workspace or project (goals.ts has the rules): reading them with the work they are linked to, and keeping one. Every
// change can be taken back from its notice, and one a teammate has changed since is left as it is, and said.
import { computed, signal } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import type { CoreOp } from "@mini/types/coreRoom";
import { api } from "../api/client";
import { readCoreRoom, writeCoreRoom } from "./coreRooms";
import { NotKept, whyNotKept } from "./firstStepsStore";
import { GOALS_MAX, cleanGoal, farOf, goalId, goalValue, goalsOf, oldGoals, workOf, type Far, type Goal, type GoalWords, type Work } from "./goals";
import { activeTeamScope, eventIn } from "./itemDiscussions";
import { CORE } from "./layout";
import { randomWord } from "./starterValues";
import { placePath } from "./starters";
import { connection, toast } from "./store";
import { recapsOf, type Recap } from "./weekRecap";

const session = `goals-${randomWord(12)}`;

export interface Goals { open: Goal[]; reached: Goal[]; work: Work }
/** The goals and the work of a place. Throws when either does not answer: a goal without its work would say that nothing is done. */
export async function readGoals(scope: CollabScope, now = Date.now()): Promise<Goals> {
  const path = placePath(scope), get = (p: string) => api.portal<unknown>(scope.account ?? "", "GET", `${path}/${p}`);
  const [room, board, milestones] = await Promise.all([readCoreRoom(scope, "goals"), get("board"), get("milestones")]);
  return { ...goalsOf(room?.entries ?? [], now), work: workOf(board, milestones) };
}

// ------------------------------------------------------------------ on Home

const placeOf = (scope: CollabScope | null): string | null => (scope?.self && scope.account ? JSON.stringify([scope.account, scope.self.id, scope.key]) : null);
/** What was read last, for the place it was read in. */
export const goalsRead = signal<(Goals & { place: string; /** The recaps of its weeks, which share the room (weekRecapStore.ts). */ recaps: Recap[] }) | null>(null);
const asked = new Map<string, number>();
const AGAIN_MS = 5 * 60_000;
export async function lookGoals(again = false): Promise<void> {
  const scope = activeTeamScope.peek(), place = placeOf(scope);
  if (!scope || !place || connection.peek() !== "online" || (!again && goalsRead.peek()?.place === place && Date.now() - (asked.get(place) ?? 0) < AGAIN_MS)) return;
  const turn = Date.now();
  asked.set(place, turn);
  try {
    // A place without goals costs one small read.
    const entries = (await readCoreRoom(scope, "goals"))?.entries ?? [], room = goalsOf(entries, turn), none = !room.open.length;
    const got = none ? { ...room, work: workOf(null, null) } : await readGoals(scope);
    if (placeOf(activeTeamScope.peek()) === place) goalsRead.value = { ...got, place, recaps: recapsOf(entries) };
  } catch { asked.delete(place); }
}
/** Goals of a place that were reached lately, when it is the one in front and they were read. */
export const reachedHere = (scope: CollabScope): Goal[] => (goalsRead.value && goalsRead.value.place === placeOf(scope) ? goalsRead.value.reached : []);
let later: ReturnType<typeof setTimeout> | undefined;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** A teammate changed a goal, or work moved on a board: a few moves in a row are read once. */
export function goalsChanged(ev: MiniEvent): void {
  const scope = activeTeamScope.peek(), e = ev as unknown as Record<string, unknown>;
  if (!scope) return;
  const goal = ev.type === "portal.collab.ops" && isObj(ev.target) && ev.target.id === `${CORE}/goals` && eventIn(ev, scope);
  const work = ev.type === "portal.event" && e.account === scope.account && typeof e.action === "string" && /^(task|milestone)\./.test(e.action) && !!goalsRead.peek()?.open.length;
  if (!goal && !work) return;
  clearTimeout(later);
  later = setTimeout(() => { void lookGoals(true); }, goal ? 0 : 1500);
}
export interface Shown { scope: CollabScope; goals: { goal: Goal; far: Far }[] }
/** The goals of the place in front, with how far each is; null when there are none. */
export const shownGoals = computed<Shown | null>(() => {
  const scope = activeTeamScope.value, read = goalsRead.value;
  return scope && read && read.place === placeOf(scope) && read.open.length ? { scope, goals: read.open.map((goal) => ({ goal, far: farOf(goal, read.work) })) } : null;
});

// ------------------------------------------------------------------ the dialog

/** Whose goals the dialog shows, and the one it opens at; null when it is closed. */
export const goalsSheet = signal<{ scope: CollabScope; at?: string } | null>(null);
export function openGoals(scope = activeTeamScope.peek(), at?: string): void { if (scope?.self) goalsSheet.value = { scope, ...(at ? { at } : {}) }; }
export const closeGoals = (): void => { goalsSheet.value = null; };

const CHANGED = "A teammate changed this goal while you had it open. Save again to put yours in its place, or go back to leave theirs.";
export interface Kept { id: string; seq: number; was: unknown }
async function write(scope: CollabScope, id: string, op: CoreOp, was: unknown): Promise<Kept> {
  try {
    const mine = (await writeCoreRoom(scope, "goals", session, [op]))?.applied.find((a) => a.i === 0);
    if (!mine) throw new NotKept(CHANGED);
    void lookGoals(true);
    // Taken out, it counts as not there: Portal puts a goal back over 0.
    return { id, seq: op.op === "set" ? mine.seq : 0, was };
  } catch (e) { throw whyNotKept(e, scope); }
}
/** Keep a goal: a new one, or `was` with other words. Throws `NotKept` with the reason. */
export async function keepGoal(scope: CollabScope, words: GoalWords, was: Goal | null): Promise<Kept> {
  const clean = cleanGoal(words);
  if (!clean.title) throw new NotKept("Say what you want to get done.");
  if (was) return write(scope, was.id, { op: "set", id: goalId(was.id), value: goalValue({ ...clean, reached: was.reached, pos: was.pos }), ifSeq: was.seq }, was.value);
  try {
    // Teammates may have added some since this was opened.
    const entries = (await readCoreRoom(scope, "goals"))?.entries ?? [], now = Date.now(), { open } = goalsOf(entries, now), old = oldGoals(entries, now);
    if (open.length >= GOALS_MAX) throw new NotKept(`${GOALS_MAX} goals are the most at one time. Say that one is reached, or take one out.`);
    if (old.length) await writeCoreRoom(scope, "goals", session, old.map((g) => ({ op: "del", id: goalId(g.id), ifSeq: g.seq })));
    const id = randomWord(12);
    return await write(scope, id, { op: "set", id: goalId(id), value: goalValue({ ...clean, pos: Math.max(0, ...open.map((g) => g.pos)) + 1 }), ifSeq: 0 }, null);
  } catch (e) { throw whyNotKept(e, scope); }
}
/** The team says that a goal is reached, or that it is not after all. */
export const markReached = (scope: CollabScope, g: Goal, reached: boolean): Promise<Kept> =>
  write(scope, g.id, { op: "set", id: goalId(g.id), value: goalValue({ ...g, reached: reached ? Date.now() : undefined }), ifSeq: g.seq }, g.value);
export const dropGoal = (scope: CollabScope, g: Goal): Promise<Kept> => write(scope, g.id, { op: "del", id: goalId(g.id), ifSeq: g.seq }, g.value);
/** Put a goal back as it was, unless somebody has changed it since. */
export async function undoGoal(scope: CollabScope, kept: Kept): Promise<void> {
  try {
    const id = goalId(kept.id), r = await writeCoreRoom(scope, "goals", session, [kept.was ? { op: "set", id, value: kept.was, ifSeq: kept.seq } : { op: "del", id, ifSeq: kept.seq }]);
    toast(r?.applied.length ? "The goals are as they were" : "Somebody has changed this goal since, so it stays as it is");
    void lookGoals(true);
  } catch (e) { toast(whyNotKept(e, scope).message, { icon: "warn" }); }
}

/** For tests: forget everything this window holds. */
export function resetGoalsForTests(): void { goalsRead.value = null; goalsSheet.value = null; asked.clear(); clearTimeout(later); }
