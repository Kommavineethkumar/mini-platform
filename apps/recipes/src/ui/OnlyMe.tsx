// Asked where a routine is set up, when it reads the person's schedule or starts from it: events only they can see stay
// "A private event" until they let recipes and routines read those. The yes is Schedule's own setting, pressed there by the
// person: Recipes can only say so and open it. Schedule tells whether it is on (`onlyMe` in schedule.events.list.v1).
import { Button } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import type { Recipe } from "../core";
import { MEETING_EVENT } from "../events";

const SCHEDULE = "dev.mini.schedule";
export const LIST = "schedule.events.list.v1";
export const READS: ReadonlySet<string> = new Set([LIST, "schedule.event.get.v1", "schedule.launcher.next.v1"]);
export const STARTS = "schedule.event.starting";

/** Would this routine read what is on the schedule, or be started by it? */
export const readsSchedule = (recipe: Pick<Recipe, "steps" | "actions">, event = ""): boolean =>
  event === STARTS || event === MEETING_EVENT || recipe.steps.some((s) => READS.has(s.action)) || recipe.actions.some((a) => READS.has(a));

export function OnlyMe({ recipe, event }: { recipe: Pick<Recipe, "steps" | "actions">; event?: string }) {
  const needs = readsSchedule(recipe, event);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!needs) { setHidden(false); return; }
    let live = true;
    const look = () => { if (!document.hidden) void mini.call<{ onlyMe?: unknown }>(LIST, { limit: 1 }).then((r) => { if (live) setHidden(r?.onlyMe === "hidden"); }, () => { if (live) setHidden(false); }); };
    look();
    // Back from Schedule's settings: the question goes once the answer is yes.
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => { live = false; window.removeEventListener("focus", look); document.removeEventListener("visibilitychange", look); };
  }, [needs]);
  if (!hidden) return null;
  return (
    <div class="rc-group">
      <div class="cap">Events only you can see</div>
      <div class="rc-sub">This routine gets them as “A private event”, with no name. To give all your recipes and routines their names, people and notes, turn on “Let recipes and routines read my Only me events” in Schedule’s settings.</div>
      <div><Button size="sm" onClick={() => mini.ui.openView({ app: "core", view: "library", params: { appId: SCHEDULE, section: "settings", row: "recipesReadPrivate" } })}>Open Schedule’s settings</Button></div>
    </div>
  );
}
