// "Goals" on the home page: what this workspace or project is working toward, and how far each one is by the work it is linked to
// (docs/design/project-starters.md, "Goals"). Nothing is drawn while there are none. The dialog is GoalsDialog.tsx.
import { useEffect } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { dueWords, farWords, isLate } from "../state/goals";
import { goalsChanged, lookGoals, openGoals, shownGoals } from "../state/goalsStore";
import { goalWordsOf, lookGoalWords } from "../state/goalWords";
import { teamPlace } from "../state/homeTeamStore";
import { now } from "../state/sidebar";
import { connection } from "../state/store";
import { GoalBar } from "./GoalBar";
import { HomeSection } from "./HomeSection";
import { useHomeTaps } from "./useHomeTaps";

const SHOWN = 3;

/** `quiet`: titles are held back, because Mini is locked or the person is presenting. */
export function HomeGoals({ quiet }: { quiet: boolean }) {
  const place = teamPlace(), online = connection.value === "online", it = shownGoals.value;
  useHomeTaps(place, goalsChanged);
  useEffect(() => { void lookGoals(); }, [place, online]);
  useEffect(() => { if (it && !quiet) void lookGoalWords(it.scope); }, [it, quiet]);
  if (!it || quiet) return null;
  const { scope, goals } = it, t = now.value;
  return (
    <HomeSection title="Goals" name="goals" more={<Button size="sm" kind="ghost" label={goals.length > SHOWN ? `See all ${goals.length} goals` : "See the goals"} onClick={() => openGoals(scope)}>{goals.length > SHOWN ? `See all ${goals.length}` : "See the goals"}</Button>}>
      <ul class="home-list">
        {goals.slice(0, SHOWN).map(({ goal, far }) => (
          <li key={goal.id}>
            <button type="button" class="home-row" onClick={() => openGoals(scope, goal.id)}>
              <span class="home-row-icon"><Icon name="flag" size={18} /></span>
              <span class="home-row-text">
                <span class="home-row-title">{goal.title}</span>
                <span class="home-row-sub">{farWords(far)}{goal.day && <>, <span class="goal-due" data-late={isLate(goal, t) ? "" : undefined}>{dueWords(goal, t).replace(/^[DW]/, (c) => c.toLowerCase())}</span></>}</span>
                <GoalBar done={far.done} total={far.total} />
                {goalWordsOf(scope, goal.id) && <span class="home-row-sub goal-words">In check-ins: {goalWordsOf(scope, goal.id)}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </HomeSection>
  );
}
