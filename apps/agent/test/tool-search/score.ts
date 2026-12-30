// How often `find_tools` loads the tool a request needs, on requests nobody wrote with the search in mind.
// `asked.json` (30 December 2026): for actions drawn at random, a local model (Muse Glimmer 1.5) wrote an everyday request.
// It then got that request as Mini really sends one, with Mini's own system prompt and tools, and `queries` is what it
// searched for. Even entries were looked at while the search was being worked on; odd ones are held back.
// `asked-second.json` is a second set, made the same way for 120 other actions. It was read once, on 30 December 2026, to
// check that the person's own words belong in the search: 58% got their tool before and 77% after, 7.8 tools a search both
// times. All three sets have now been read, so the next change to the search needs new requests for its last check.
// Through the real loop, on the 20 of those requests where the two searches differ, the model called the right tool in
// 9 and not 6, for 7% less input.
// Tried and left out: naming 20 close matches beside the tools loaded. The right tool was then in view for 81% of requests
// and not 57%, but over 19 of them the model called it in 4 and not 3, for 6% to 12% more input.
import { findAll } from "../../src/core/find-tools";
import { filterActions } from "../../src/core/tools";
import type { ActionInfo } from "../../src/core/types";
import { realActions } from "../harness-eval/cost-eval";
import second from "./asked-second.json";
import asked from "./asked.json";

export interface Asked { id: string; request: string; queries: string[] }
/** Requests the model answered with something other than a search say nothing about the search. */
const searched = (half: number): Asked[] => asked.filter((a, i) => i % 2 === half && a.queries.length > 0);
export const TUNING = searched(0);
export const HELD_BACK = searched(1);
export const SECOND: Asked[] = second.filter((a) => a.queries.length > 0);

export interface Score { of: number; tool: number; app: number; loaded: number; misses: { asked: Asked; found: string[] }[] }
/** Percent of `set` that got its tool, and any tool of its app; and how many tools a search loads. A miss may still have loaded one that does. */
export function score(set: readonly Asked[], find: typeof findAll = findAll, all: readonly ActionInfo[] = filterActions(realActions(), { mode: "full" })): Score {
  const appOf = new Map(all.map((a) => [a.id, a.appId]));
  const there = set.filter((a) => appOf.has(a.id));
  const misses: Score["misses"] = [];
  let app = 0, loaded = 0;
  for (const a of there) {
    const found = find(all, a.queries, undefined, a.request);
    loaded += found.length;
    if (!found.some((f) => f.id === a.id)) misses.push({ asked: a, found: found.map((f) => f.id) });
    if (found.some((f) => f.appId === appOf.get(a.id))) app++;
  }
  const share = (n: number) => Math.round((100 * n) / there.length);
  return { of: there.length, tool: share(there.length - misses.length), app: share(app), loaded: Math.round((10 * loaded) / there.length) / 10, misses };
}
