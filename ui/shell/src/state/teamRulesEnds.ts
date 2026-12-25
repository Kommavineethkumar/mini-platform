// Rules for a goal that is reached and a poll that closes (docs/design/team-rules.md). Both are the team's, in the rooms every place has, so
// each end is found there and not in what one window saw: a poll closes by itself, and an agent or the Dashboard can say a goal is reached.
// The Mini of whoever ended it looks a moment later. Any other one that may change things here finds what is left, now and again.
import type { CollabScope, MiniEvent } from "@mini/types";
import { CORE_APP, type CoreEntry } from "@mini/types/coreRoom";
import { goalId, goalsOf } from "@mini/types/teamGoals";
import { pollsOf } from "@mini/types/teamPolls";
import { LATE_DAYS, RULE_VIA, isEnding, offFor, runId, runsOf, type Ending } from "@mini/types/teamRules";
import { readCoreRoom } from "./coreRooms";
import { eventIn } from "./itemDiscussions";
import { noteMade, pollSource, taskWords } from "./pollsStore";
import { rulesFor, runRule } from "./teamRulesRun";
import { rulesIn } from "./teamRulesStore";
import { places } from "./teamRulesTime";

/** As for what is late: a team with many has them seen to over a few hours. */
const AT_ONCE = 10;
/** Closed by mistake, a poll is opened again within this, and a goal is "not reached after all". */
export const END_SETTLE_MS = 20_000;
/** What closes by itself before the next look at every place has a look of its own. */
const AHEAD_MS = 5 * 3600_000;

type About = Parameters<typeof runRule>[3];
interface End { on: Ending; /** When it was over. */ at: number; /** The same in every Mini; one that is opened and ends again is over anew. */ what: string; /** Whoever ended it; nobody did when its time came. */ by?: string; about: About }

function goalEnds(entries: readonly CoreEntry[], now: number): End[] {
  return goalsOf(entries, now).reached.flatMap((g): End[] => {
    // A clock that is wrong cannot put it in the days to come: it was over when it was written.
    const at = Math.min(g.reached ?? now, g.at), title = g.title;
    return [{ on: "reached", at, what: `reached\u0000${g.id}\u0000${g.reached}`, by: entries.find((e) => e.id === goalId(g.id))?.by, about: { item: { app: CORE_APP, key: `goal:${g.id}`, title }, words: title, tell: `About the goal “${title}”.`, now: null, day: "reached" } }];
  });
}
function pollEnds(scope: CollabScope, entries: readonly CoreEntry[], now: number): { over: End[]; next: number[] } {
  const all = pollsOf(entries, now);
  // A rule never sets off a rule, so what one asked is left alone; and an answer nobody gave is nothing to act on.
  const over = all.over.filter((c) => c.poll.via !== RULE_VIA && c.tally.people > 0 && !c.tally.lost && c.ended).map((c): End => ({
    on: "closed", at: c.ended ?? 0, what: `closed\u0000${c.poll.key}\u0000${c.ended}`, ...(c.poll.closed ? { by: c.poll.by } : {}),
    about: { item: { app: CORE_APP, key: c.poll.key, title: c.poll.question.text }, words: taskWords(c), tell: pollSource(c), holder: { id: c.poll.by, name: c.poll.byName }, made: (t) => noteMade(scope, c.poll, t), now: null, day: "closed" },
  }));
  return { over, next: all.open.flatMap((c) => (c.poll.via !== RULE_VIA && c.tally.until ? [c.tally.until] : [])) };
}

/** One look at a time, so that a place is not looked at twice at once. */
let turn: Promise<void> = Promise.resolve();
/** See to what is over, in this place or in every one this person may change things in. */
export function lookForEnds(only?: CollabScope): Promise<void> {
  turn = turn.then(async () => {
    const more = { left: AT_ONCE };
    // A place that cannot be reached does not keep the others waiting.
    for (const s of only ? [only] : places()) if (more.left > 0) await inPlace(s, more).catch(() => undefined);
  });
  return turn;
}
async function inPlace(scope: CollabScope, more: { left: number }): Promise<void> {
  const rules = (await rulesFor(scope)).filter((r) => isEnding(r.when.on)), waits = (on: Ending) => rules.some((r) => r.when.on === on);
  if (!rules.length) return;
  const [goals, asked, runs, entries] = await Promise.all([waits("reached") ? readCoreRoom(scope, "goals") : null, waits("closed") ? readCoreRoom(scope, "asked") : null, readCoreRoom(scope, "ruleruns"), rulesIn(scope)]);
  const now = Date.now(), polls = pollEnds(scope, asked?.entries ?? [], now), seen = new Set(runsOf(runs?.entries ?? []).map((r) => r.id));
  const ends = [...goalEnds(goals?.entries ?? [], now), ...polls.over].filter((e) => now - e.at < LATE_DAYS * 864e5);
  const next = [...polls.next, ...ends.map((e) => e.at)].map((t) => t + END_SETTLE_MS).filter((t) => t > now);
  if (next.length) lookAgain(scope, Math.min(...next) - now);
  for (const e of ends) {
    // Whoever has rules off for what they do has them off for this too, in anybody's Mini.
    if (e.at + END_SETTLE_MS > now || (e.by && offFor(entries, e.by))) continue;
    // A rule is for what is over after it was set, or switched on.
    for (const r of rules) if (more.left > 0 && r.when.on === e.on && r.at <= e.at && !seen.has(runId(r.id, e.what)) && (await runRule(scope, r, e.what, { ...e.about }, true))) more.left--;
  }
}

const waiting = new Map<string, ReturnType<typeof setTimeout>>();
/** Look at a place once more in a while. The soonest counts: that look finds the next. */
function lookAgain(scope: CollabScope, ms: number): void {
  if (ms > AHEAD_MS) return;
  clearTimeout(waiting.get(scope.key));
  waiting.set(scope.key, setTimeout(() => { waiting.delete(scope.key); void lookForEnds(scope); }, ms + 500));
}
/** This person ended something here, or it may end in a while. */
export function endHeard(ev: MiniEvent): void {
  for (const s of places()) if (eventIn(ev, s)) lookAgain(s, END_SETTLE_MS);
}
/** For tests: forget what is waited for. */
export function resetEndsForTests(): void { for (const t of waiting.values()) clearTimeout(t); waiting.clear(); turn = Promise.resolve(); }
