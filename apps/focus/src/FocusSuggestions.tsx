// "What will you focus on?": up to three things the person has already written down elsewhere in Mini, one press from the
// intention. Offered until they have finished a block, and when they come in to focus for an hour (`startWith: "hour"`).
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { actionIds, personalPlace, samePlace, TASKS_ACTION, type TaskPlace } from "./focusTasks";
import { timeOfDay } from "./BarDryRun";
import { here } from "./FocusTasksView";
import { dayOf } from "./blockPlan";
import { boardSuggestions, HOURS_ACTION, MOST_SUGGESTED, planSuggestions, suggestions, type Suggestion } from "./suggest";

/** Read once each time it is drawn, and never while a block runs. Apps that are not here are not asked; one that fails is left out. */
async function read(place: TaskPlace): Promise<Suggestion[]> {
  const ids = await Promise.resolve().then(() => mini.cap("actions.invoke", "list", {})).then(actionIds, () => null);
  if (!ids) return [];
  const now = Date.now(), personal = personalPlace(place);
  const plan = ids.has(HOURS_ACTION) ? planSuggestions(await mini.call<unknown>(HOURS_ACTION, { date: dayOf(now), limit: 50 }).catch(() => null), now, timeOfDay) : [];
  if (plan.length >= MOST_SUGGESTED || !ids.has(TASKS_ACTION) || !samePlace(place, here())) return suggestions(plan);
  return suggestions(plan, boardSuggestions(await mini.call<unknown>(TASKS_ACTION, { ...(personal ? {} : { assignee: "me" }), limit: 200 }).catch(() => null), now, personal));
}

export function FocusSuggestions({ title, disabled, hidden, onPick }: { title: string; disabled: boolean; /** What the card with the day's plan already offers: each thing stands on the screen once. */ hidden: (s: Suggestion) => boolean; onPick: (s: Suggestion, place: TaskPlace) => void }) {
  const [found, setFound] = useState<{ place: TaskPlace; list: Suggestion[] }>();
  // Someone who comes with their words already there is asked nothing, and nothing is read for them.
  const asked = useRef(false), wait = !!title && !asked.current;
  useEffect(() => {
    const place = here();
    if (wait) return;
    asked.current = true;
    let live = true;
    if (place) void read(place).then((list) => { if (live && samePlace(place, here())) setFound({ place, list }); });
    return () => { live = false; };
  }, [wait]);
  // Their own words come first: once they write something else, the list is out of the way.
  const list = found?.list.filter((s) => s.title === title || !hidden(s)) ?? [];
  if (!found || !list.length || (title && !found.list.some((s) => s.title === title))) return null;
  return <section class="lab-tasks suggest" aria-labelledby="suggest-h">
    <h3 id="suggest-h">Pick one, or write your own</h3>
    <ul>{list.map((s) => <li key={s.title}>
      <button type="button" class="lab-task" disabled={disabled} aria-pressed={s.title === title} title={s.title} onClick={() => onPick(s, found.place)}>
        <span class="lab-task-t">{s.title}</span><span class="lab-task-m">{s.why}</span>
      </button>
    </li>)}</ul>
  </section>;
}
