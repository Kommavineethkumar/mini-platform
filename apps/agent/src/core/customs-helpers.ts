// Customs (labs, moonshots.html#customs), round sixty-seven: helpers carry the wall's record back to their run.
//
// The hub's "What it needs" asks that helpers inherit the carried set (core/subagents.ts). The wall itself already reached
// them: a sub-agent, a run of `delegate_parallel` or a hand-off to a bot starts with its parent's options, so it runs in the
// parent's Room and every wall from rounds one to sixty-five holds it in. What did not reach the person was the record. A
// run in Client Atlas that handed the reading to two helpers said "Carrying Client Atlas and no room: 3 tool results",
// though its helpers read twelve more, and a helper stopped at the border showed its "Kept at the border" chip only in its
// own trace, so the run's chip, its line beside the composer and its "It carries" panel said nothing stayed out.
//
// Now, as each helper ends, its run folds into the parent's record (`helperCarry`): how many helpers ran in the run's Room
// and what their tools returned, counted like the run's own reads (kept where the run writes). Its stops come back as the
// parent's own "Kept at the border" steps (`helperStops`), so the chip, with its one press "Ask in <room> instead", sits in
// the chat the person is looking at. Only the stops that never offer a bring are lifted (Notes notes, workspace files,
// panes, terminal sessions, other apps' items, a bot's working memory), since a helper keeps no memory and no history of
// its own to bring from. A helper's helpers fold into it first, so the count reaches the top.
//
// Counts and Room names only, never content. It changes nothing any run reads or may do; it only says more about what the
// wall already held. A run with no Room (the lab off) has no record, so nothing here fires. Pure; no I/O.
import { carriedWords, cleanHelpers, keptOut, MAX_CARRIED_READ, MAX_HELPERS, type CarriedCounts, type Carrying } from "./customs-carried";
import { cleanStop, type CustomsStop } from "./memory/customs";
import { cleanRoom } from "./memory/rooms";

/** The stops a helper's run made that the parent may show as its own: the kinds that only ever offer "Ask in <room> instead". */
const LIFTED = new Set<NonNullable<CustomsStop["kind"]>>(["notes", "files", "panes", "terminal", "stores", "botmem"]);

const NONE = (): CarriedCounts => ({ notes: 0, results: 0, replies: 0, messages: 0 });
const add = (a: number, b: number): number => Math.min(a + b, MAX_CARRIED_READ);

/** A helper's run, as the parent sees it once it ended. */
export interface HelperRun {
  carrying?: unknown;
  steps?: readonly { customs?: unknown }[];
}

/**
 * The parent's record with one more helper folded in: the helper's own reads, and what its helpers carried. Returns the
 * record unchanged when the helper ran in another Room than the parent, or with none (it cannot say where its reads are
 * kept, so it says nothing). The record given is not changed.
 */
export function helperCarry(parent: Carrying, child: HelperRun): Carrying {
  const raw = child.carrying && typeof child.carrying === "object" ? (child.carrying as { room?: unknown; roomName?: unknown; read?: unknown; helpers?: unknown }) : undefined;
  const room = raw ? cleanRoom({ id: raw.room, name: raw.roomName }) : undefined;
  if (!raw || !room || room.id !== parent.room) return parent;
  const own = countsOf(raw.read);
  const theirs = cleanHelpers(raw.helpers);
  const was = parent.helpers ?? { runs: 0, read: NONE() };
  const read = { ...was.read };
  for (const k of ["notes", "results", "replies", "messages"] as const) read[k] = add(add(read[k], own[k]), theirs?.read[k] ?? 0);
  return { ...parent, helpers: { runs: Math.min(was.runs + 1 + (theirs?.runs ?? 0), MAX_HELPERS), read } };
}

/** The stops on a helper's steps that the parent shows as its own, cleaned, in the order the helper met them. */
export function helperStops(child: HelperRun): CustomsStop[] {
  const out: CustomsStop[] = [];
  for (const s of child.steps ?? []) {
    const stop = cleanStop(s?.customs);
    if (stop?.kind && LIFTED.has(stop.kind)) out.push(stop);
  }
  return out;
}

/** The summary under a lifted stop's step: what stayed out and where, and that a helper reached for it. */
export function helperBorderWords(stop: CustomsStop): string {
  const k = keptOut([stop])[0];
  const what = k ? carriedWords(k) : "";
  return `A helper reached for ${what || "something"} kept in ${stop.roomName ?? "another room"}`;
}

const count = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) && v > 0 ? Math.min(v, MAX_CARRIED_READ) : 0);
function countsOf(raw: unknown): CarriedCounts {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { notes: count(r.notes), results: count(r.results), replies: count(r.replies), messages: count(r.messages) };
}
