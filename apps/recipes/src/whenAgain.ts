// What a routine that starts when something happens keeps of a run that did not finish, so the person can run it again on the
// same thing, and the one line it keeps when it was not started on purpose (docs/design/recipes-when.md). Pure but for the
// caller check; the worker reads, runs and writes (worker.ts).
import { type Routine, type RunRecord, APP_ID } from "./core";
import { PER_DAY, perDayOf } from "./eventRest";
import { MOST_AT_ONCE } from "./recordStart";
import { type EventFacts, FLOOD_REASON, FLOOD_STARTS, type When, eventOf, shown } from "./when";
import { type Happened, contextOf } from "./whenFire";

export const AGAIN_ACTION = "recipes.routine.again.v1";
export const ONLY_YOU_AGAIN = "Only you can run a routine again on the same thing, from Recipes.";
const fail = (code: string, message: string) => Object.assign(new Error(message), { code });

/** The person, from Mini or Recipes' own view: never an agent, another app, or a call made inside a task. */
export function checkAgainCaller(actor: unknown, task: unknown): void {
  const a = actor as { kind?: unknown; appId?: unknown } | null;
  if (!task && (a?.kind === "user" || (a?.kind === "app" && a.appId === APP_ID))) return;
  throw fail("forbidden", ONLY_YOU_AGAIN);
}

// ---------------------------------------------------------------- the same thing again

/** What the run was for. A listing gives only `name`: the rest is somebody else's words, and stays with the worker. */
export interface RunAgain {
  /** What it was, by name: "invoice-88.pdf". Absent when it had none. */
  name?: string;
  event?: string;
  /** Who said so (`EventContext.from`). */
  from?: string;
  facts?: EventFacts;
}

/** The most a run keeps for this. What does not fit is not kept, and then running it again is not offered. */
export const AGAIN_MAX = 4096;
/** A text's size in storage, never under what it is. */
const bytes = (s: string): number => s.replace(/[\u0080-\uffff]/g, "xxx").length;

/** "invoice-88.pdf and 2 more", "Standup", or nothing for an event without a name. */
export function thingOf(facts: EventFacts): string | undefined {
  const one = shown(facts.name ?? facts.title, ""), more = (facts.count ?? 1) - 1;
  return one ? `${one}${more > 0 ? ` and ${more} more` : ""}` : undefined;
}

/** Is there something left to do: it failed, or was partly done? */
const unfinished = (r: Pick<RunRecord, "status">): boolean => r.status === "error" || r.status === "partial";

export function keepAgain(rec: Pick<RunRecord, "status">, { facts, context }: Happened): RunAgain | undefined {
  if (!unfinished(rec)) return undefined;
  const name = thingOf(facts);
  const again: RunAgain = { ...(name ? { name } : {}), event: context.event, from: context.from, facts };
  return bytes(JSON.stringify(again)) <= AGAIN_MAX ? again : undefined;
}

/** A run as a listing gives it: whether it can run again, and on what, by name. */
export function againName<T extends Pick<RunRecord, "again">>(r: T): T {
  return r.again ? { ...r, again: r.again.name ? { name: r.again.name } : {} } : r;
}

/** The kept event, as a run gets it, if the routine still waits for such a thing. Throws in plain words when it can't run again. */
export function eventAgain(r: Pick<Routine, "when" | "triggerOnEvent">, rec: RunRecord | undefined): Happened {
  const { facts, event, from } = rec?.again ?? {};
  if (!facts || !event || !from) throw fail("not_found", "What this run was for is no longer kept, so it can’t run again on it.");
  if (eventOf(r) !== event) throw fail("conflict", "This routine waits for something else now, so it can’t run again on this.");
  return { facts, context: contextOf(event, facts, from) };
}

export const ranAgain = (facts: EventFacts): string => `You ran it again on ${thingOf(facts) ?? "the same thing"}`;

// ---------------------------------------------------------------- not started, on purpose

/** Why something that fits did not start it: it came too soon after the last or while that one was going, it had run as often as it may in a day, Mini had paused it, it waits for something else, a run of its own had just made it happen (pageChange.ts), or too many came at one look (recordLook.ts). */
export type MissedWhy = "soon" | "busy" | "many" | "paused" | "changed" | "own" | "crowd";
export interface Missed { why: MissedWhy; count: number }

/** Lines of one kind this close are one line with a count, whatever ran between them. */
const TOGETHER_MS = 60 * 60_000;

const seconds = (n: number): string => (n % 60 === 0 && n >= 60 ? `${n / 60} ${n === 60 ? "minute" : "minutes"}` : `${n} ${n === 1 ? "second" : "seconds"}`);
/** `thing` is what came last, by name. */
export function missedWords({ why, count }: Missed, thing: string | undefined, r: { cooldownSec?: number; perDay?: number; triggerOnEvent?: string; pausedReason?: string; when?: When }): string {
  const many = count > 1;
  const because = why === "soon" ? `${many ? "each" : "it"} came less than ${seconds(r.cooldownSec ?? 30)} after the start before it`
    : why === "busy" ? "it was still busy with the one before"
    : why === "many" ? `it had started ${perDayOf(r) ?? PER_DAY} times in 24 hours, the most it may. You can change that in the routine, under More options`
    : why === "crowd" ? `that is more than ${MOST_AT_ONCE} at once, most often an import. It goes on with the next one`
    : why === "changed" ? "it no longer waits for this"
    : why === "own" ? `its own run had just done something on ${many ? "that page each time" : "that page"}`
      : r.pausedReason === FLOOD_REASON ? `it had started ${FLOOD_STARTS} times in 10 minutes, so Mini paused it` : "Mini had paused it";
  return `Not started ${many ? `${count.toLocaleString("en-US")} times` : thing ? `for ${thing}` : "again"}: ${because}.`;
}

/** A routine's history with one more line of this kind, or the last such line counting one more, so that they never fill it. */
export function addMissed(history: readonly RunRecord[], why: MissedWhy, thing: string | undefined, r: { id: string; recipeId: string; cooldownSec?: number; perDay?: number; triggerOnEvent?: string; pausedReason?: string; when?: When }, id: string, now: number, max: number): RunRecord[] {
  const at = history.findIndex((h, i) => h.missed?.why === why && (i === 0 || now - h.at < TOGETHER_MS));
  const missed: Missed = { why, count: (history[at]?.missed?.count ?? 0) + 1 };
  const line: RunRecord = { id: history[at]?.id ?? id, recipeId: r.recipeId, routineId: r.id, at: now, durationMs: 0, via: "manual", status: "skipped", summary: missedWords(missed, thing, r), steps: [], missed };
  return [line, ...history.filter((_, i) => i !== at)].slice(0, max);
}
