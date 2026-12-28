// Who is away, said wherever a task is given to somebody: the same answer of Schedule as Who has room (Labs) reads. What people shared
// with this team is said to whoever gives them work, so it needs no switch. A sheet or a dialog opens far more often than that view, so
// an answer of the last few minutes does for the next one, unless Schedule was not opened on this computer yet and knows nobody's days.
import { useEffect, useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Ctx, Person } from "./core";
import { callInstalled } from "./installed";
import { EVENTS, awayThen, awayWhenDue, coverThen, daysAsked, neverOpened, readAhead } from "./roomAhead";

const KEPT_MS = 5 * 60_000;
let kept: { key: string; at: number; said: Promise<unknown> } | null = null;
const keyOf = (today: string): string => { const c = mini.context as Ctx | undefined; return JSON.stringify([today, c?.account, c?.org, c?.workspace]); };
function ask(today: string): Promise<unknown> {
  const key = keyOf(today);
  if (kept?.key === key && Date.now() - kept.at < KEPT_MS) return kept.said;
  const mine = { key, at: Date.now(), said: Promise.resolve().then(() => callInstalled<unknown>(EVENTS, daysAsked(today))).then((a) => { if (neverOpened(a) && kept === mine) kept = null; return a; }).catch(() => { if (kept === mine) kept = null; return null; }) };
  kept = mine;
  return mine.said;
}
/** Test hook: forget what was said. */
export function forgetAway(): void { kept = null; }

/**
 * `beside` goes under a name in a list of people to choose from; `line` is the fuller line under the one chosen. Both are "" until it is
 * known, and for anyone who shared no time away. `cover`: who of `people` covers for the one chosen then, for AwayInstead.tsx; not the
 * person who chooses.
 */
export interface AwaySaid { beside: (id: string, due: string | null) => string; line: (id: string, due: string | null) => string; cover: (id: string, due: string | null) => Person | null }
export function useAway(people: readonly Person[], meId: string, today: string, on = true): AwaySaid {
  const [said, setSaid] = useState<unknown>(null);
  useEffect(() => {
    if (!on) { setSaid(null); return; }
    let live = true;
    void ask(today).then((answer) => { if (live) setSaid(answer); });
    return () => { live = false; };
  }, [on, today]);
  const ahead = useMemo(() => (said === null ? null : readAhead(said, people, meId, today)), [said, people, meId, today]);
  return { beside: (id, due) => awayWhenDue(id, due, ahead, today), line: (id, due) => awayThen(id, due, ahead, today),
    cover: (id, due) => { const to = coverThen(id, due, ahead, today); return to && to !== meId ? people.find((p) => p.id === to) ?? null : null; } };
}
