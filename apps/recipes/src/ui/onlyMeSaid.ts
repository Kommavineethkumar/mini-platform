// Before a run's result goes to the team: may it hold what only the person can see? A run that read their Schedule does, while
// "Let recipes and routines read my Only me events" is on there (Schedule says so to Recipes: `onlyMe`). Nothing is held back:
// it is said beside the text, and the person decides.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { type Recipe, type RunRecord, allowed } from "../core";
import { MEETING_EVENT } from "../events";
import { LIST, READS, STARTS } from "./OnlyMe";

export const MAY_NAME_ONLY_ME = "This may hold names of events that only you can see. Look through it, and take out what your team should not read.";
/** So long is Schedule waited for. Past it the line shows, as it can't be told. */
const WAIT_MS = 3_000;

/** Did the run read Schedule: a step of it, the event that started it, or, as far as it may, its agent part? */
export const readSchedule = (run: Pick<RunRecord, "steps" | "event" | "text">, recipe: Pick<Recipe, "actions">): boolean =>
  run.event === STARTS || run.event === MEETING_EVENT || run.steps.some((s) => READS.has(s.action) && (s.status === "ok" || !!s.times?.done))
  || (!!run.text?.trim() && [...READS].some((a) => allowed(recipe.actions, a)));

/** "asking" while Schedule is asked: nothing goes to the team before it is known whether there is something to say. */
export function useOnlyMeSaid(run: RunRecord, recipe: Recipe): "asking" | "yes" | "no" {
  const [said, setSaid] = useState<"asking" | "yes" | "no">(() => (readSchedule(run, recipe) ? "asking" : "no"));
  useEffect(() => {
    if (said !== "asking") return;
    let live = true;
    const say = (v: "yes" | "no") => { if (live) { live = false; clearTimeout(timer); setSaid(v); } };
    const timer = setTimeout(() => say("yes"), WAIT_MS);
    // It read them then, though the setting may be off by now.
    if (run.steps.some((s) => (s.output as { onlyMe?: unknown } | null | undefined)?.onlyMe === "shown")) say("yes");
    else void Promise.resolve().then(() => mini.call<{ onlyMe?: unknown }>(LIST, { limit: 1 })).then((r) => say(r?.onlyMe === "shown" ? "yes" : "no"), (e) => say((e as { code?: unknown } | null)?.code === "not_found" ? "no" : "yes"));
    return () => { live = false; clearTimeout(timer); };
  }, []);
  return said;
}
