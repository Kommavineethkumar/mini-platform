// Wrapping up a project, the part the dialog needs (wrapUp.ts has the rules): reading what is still open and where it can go on, doing
// it, the way back, and opening a project again. The status goes first: when the Portal refuses that, nothing else has happened. After
// it each thing stands alone, and what did not go is said by name.
//
// The Portal keeps a task on one board, so one that goes on elsewhere is made there with the same words, and the one here is given
// back and says where it went. It stays in this project's story.
import type { CollabScope } from "@mini/types";
import { HostError, api } from "../api/client";
import { peopleOf } from "./firstDayStore";
import { NotKept, whyNotKept } from "./firstStepsStore";
import { bare } from "./inboxLogic";
import { placeName, placePath } from "./starters";
import { contexts, toast } from "./store";
import { closedIn, goesOn, looseOf, placesFor, wentTo, type Facts, type Loose, type Outcome, type Place } from "./wrapUp";
import { lookWrap, readFacts } from "./wrapUpStore";

const ask = <T,>(scope: CollabScope, method: string, path: string, body?: unknown): Promise<T> => api.portal<T>(scope.account ?? "", method, path, body) as Promise<T>;
const task = (id: string): string => `tasks/${encodeURIComponent(id)}`;

export interface Wrap { facts: Facts; loose: Loose[]; places: Place[] }
export async function readWrap(scope: CollabScope, day: (key: string) => string): Promise<Wrap> {
  const me = scope.self?.id ?? "", none = <T,>(v: T) => () => v;
  const [facts, board, people, list] = await Promise.all([
    readFacts(scope), ask<unknown>(scope, "GET", `${placePath(scope)}/board`), peopleOf(scope, me).catch(none([])),
    // Without it a finished project may be offered as a place to go on in. Better than none.
    ask<unknown>(scope, "GET", `workspaces/${encodeURIComponent(bare(scope.workspaceId))}/projects`).catch(none(null)),
  ]);
  if (!facts) throw new Error("The Portal did not say how the project stands.");
  const names = new Map(people.map((p) => [p.userId, p.name] as const));
  if (me && scope.self?.name) names.set(me, scope.self.name);
  return { facts, loose: looseOf(board, names, day), places: placesFor(contexts.peek(), scope, closedIn(list)) };
}

export interface Wrapped extends Outcome { /** The status before, when this changed it. */ was: string | null; said: string | null; went: { old: Loose; id: string; notes: string; updatedAt: number }[] }
const AT_ONCE = 4;

/** Throws `NotKept` with the reason when nothing at all happened. `step`: how many tasks were dealt with so far. */
export async function wrapUp(scope: CollabScope, facts: Facts, words: string, carry: { to: Place; tasks: readonly Loose[] } | null, step: (n: number) => void = () => {}): Promise<Wrapped> {
  const out: Wrapped = { carried: 0, ...(carry ? { to: carry.to } : {}), stayed: [], free: 0, unsaid: "", was: null, said: null, went: [] }, stayed: string[] = [], name = placeName(scope);
  let last: unknown;
  if (!facts.closed) {
    // Two who press: the second one hears of it, so that how it went is not said twice and their Undo does not open what a teammate finished.
    const now = await readFacts(scope).catch((e) => { throw whyNotKept(e, scope); });
    if (now?.closed) throw new NotKept(now.status === "completed" ? "A teammate finished this project a moment ago. Look at it again." : "A teammate archived this project a moment ago. Look at it again.");
    try { await ask(scope, "PATCH", placePath(scope), { status: "completed" }); out.was = facts.status; }
    catch (e) { throw whyNotKept(e, scope); }
  }
  if (words) {
    // The health is about work going on, so the project's own is left alone.
    try { out.said = (await ask<{ update?: { id?: string } }>(scope, "POST", `${placePath(scope)}/updates`, { title: `${name} is finished`, body: words, health: "on_track", syncProjectHealth: false }))?.update?.id ?? null; }
    catch (e) { last = e; out.unsaid = whyNotKept(e, scope).message; }
  }
  if (carry) {
    const next = carry.tasks[Symbol.iterator]();
    let n = 0;
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, carry.tasks.length) }, async () => {
      for (const t of next) {
        try { const r = await goOn(scope, t, carry.to, name); out.went.push(r); if (r.free) out.free++; }
        catch (e) { last = e; stayed.push(t.title); }
        step(++n);
      }
    }));
  }
  Object.assign(out, { stayed, carried: out.went.length });
  if (out.was === null && !out.said && !out.went.length && last) throw whyNotKept(last, scope);
  void lookWrap(true);
  return out;
}

async function goOn(scope: CollabScope, t: Loose, to: Place, name: string): Promise<Wrapped["went"][number] & { free: boolean }> {
  type Made = { task: { id: string; updatedAt: number } };
  const make = (keepWho: boolean) => ask<Made>(scope, "POST", `${to.path}/tasks`, goesOn(t, name, keepWho));
  let free = !t.assignee?.startsWith("user:"), made: Made;
  try { made = await make(!free); }
  catch (e) {
    // They are not in that place: it goes there without a person, and the notice says so.
    if (free || !(e instanceof HostError) || e.status >= 500 || e.status < 400 || e.status === 403) throw e;
    made = await make(false); free = true;
  }
  const notes = wentTo(t, to);
  try { await ask(scope, "PATCH", task(t.id), { assignee: null, notes, base: { assignee: t.assignee, notes: t.notes } }); }
  catch (e) {
    // Somebody changed it a moment ago: it is still going on here, so there are not two of it.
    await ask(scope, "DELETE", task(made.task.id)).catch(() => {});
    throw e;
  }
  return { old: t, id: made.task.id, notes, updatedAt: made.task.updatedAt, free };
}

/** Take it all back, except a task that somebody has worked on since. */
export async function undoWrap(scope: CollabScope, w: Wrapped): Promise<void> {
  const left: string[] = [], name = placeName(scope);
  let lost = false, opened = false;
  if (w.was !== null) try {
    // Archived by somebody since, or open again: that is theirs to say.
    if ((await readFacts(scope))?.status === "completed") { await ask(scope, "PATCH", placePath(scope), { status: w.was }); opened = true; }
  } catch { lost = true; }
  if (w.said) await ask(scope, "DELETE", `project-updates/${encodeURIComponent(w.said)}`).catch(() => { lost = true; });
  for (const t of w.went) {
    try {
      const now = (await ask<{ task: { updatedAt: number; commentCount?: number } }>(scope, "GET", task(t.id))).task;
      if (now.updatedAt !== t.updatedAt || (now.commentCount ?? 0) > 0) { left.push(t.old.title); continue; }
      await ask(scope, "PATCH", task(t.old.id), { assignee: t.old.assignee, notes: t.old.notes, base: { assignee: null, notes: t.notes } });
      await ask(scope, "DELETE", task(t.id));
    } catch { left.push(t.old.title); lost = true; }
  }
  void lookWrap(true);
  const said = lost ? "Mini could not take all of it back" : opened ? `${name} is open again` : w.was === null ? "It is as it was" : `The status of ${name} is left as it is`;
  const stays = left.length ? `. ${left.length === 1 ? `“${left[0]}” stays` : `${left.length} tasks stay`} in ${w.to?.name ?? "the other place"}` : "";
  toast(said + stays, { ...(lost ? { icon: "warn" } : {}), ...(stays ? { ttl: 10_000 } : {}) });
}

/** Go on with a project that was finished. True when it is open again. */
export async function openAgain(scope: CollabScope): Promise<boolean> {
  try { await ask(scope, "PATCH", placePath(scope), { status: "active" }); }
  catch (e) { toast(whyNotKept(e, scope).message, { icon: "warn" }); return false; }
  toast(`${placeName(scope)} is open again`);
  await lookWrap(true);
  return true;
}
