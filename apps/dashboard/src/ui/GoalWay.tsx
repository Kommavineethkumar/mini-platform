// How far one of the team's goals is: the numbers in words, and under them a bar that says the same again. The card (Goals.tsx) and
// the goal's own sheet (GoalPanel.tsx) draw it.
import { Icon, RollingNumber } from "@mini/kit";
import { shown } from "../core/amounts";
import { byWords, leftToGo, ofWords, reachedWords, type Goal } from "../core/goals";

/** `id`: what the words are called, for the controls that go with them. */
export function GoalWords({ g, now, id, long }: { g: Goal; now: number; id: string; long?: boolean }) {
  const by = byWords(g, now), left = long ? leftToGo(g) : "", reached = reachedWords(g);
  return (
    <p id={id} class="gl-where">
      {g.target !== null && <span class="gl-n"><RollingNumber class="num" value={shown(g.total)} /> <span class="gl-of num" dir="auto">{ofWords(g)}</span></span>}{" "}
      {reached ? <span class="gl-ok"><Icon name="check" size={13} />{reached}</span> : g.target === null && <span class="gl-of">Not done yet</span>}{" "}
      {left && <span class="gl-by num">{left}</span>}{" "}
      {by && <span class="gl-by num">{by}</span>}
    </p>
  );
}

export function GoalBar({ g }: { g: Goal }) {
  return g.target === null ? null : <span class="gl-bar" aria-hidden="true" data-reached={g.reached ? "" : undefined}><i style={{ inlineSize: `${Math.round(g.share * 1000) / 10}%` }} /></span>;
}
