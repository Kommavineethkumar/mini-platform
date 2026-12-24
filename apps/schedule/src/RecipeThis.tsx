// "Run a recipe on this…" beside "Take notes" in the event dialog: opens Recipes with this event as the thing to run on. Only
// the event's id and title travel, never its people, notes or link; a recipe reads the event itself when the person runs one.
// Nothing runs from here. Nothing is drawn until the host has said Recipes is here.
//
// An event only the person can see is a busy block with no words to every other app (agentEvents.ts) unless they let recipes
// and routines read those. Until then its title does not leave either: a press says what to turn on.
import { mini } from "@mini/sdk";
import { Button } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { recipesReadPrivate } from "./agentEvents";

export const RECIPES_APP = "dev.mini.recipes";
const RUN = "recipes.run.v1";
const TITLE_MAX = 200;
export const WHY_NOT = "Recipes can’t read an event only you can see. To let it, turn on “Let recipes and routines read my Only me events” in Schedule’s settings.";

/** What Recipes is told: which event, by id, and what to call it. `key` is `meetingId`'s: `me:` for an Only me event, `@day` for one time of a series. */
export interface ForEvent { kind: "event"; id: string; title: string }
export const forEvent = (key: string, title: string): ForEvent => ({ kind: "event", id: key, title: title.trim().slice(0, TITLE_MAX) });

const settingsNow = (): unknown => { try { return mini.settings; } catch { return undefined; /* not hosted */ } };

export function RecipeThis({ id, title, onlyMe, alone = false }: { id: string; title: string; onlyMe: boolean; /** Not in the row of "Take notes", so it makes its own. */ alone?: boolean }) {
  const [here, setHere] = useState(false);
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => mini.cap<{ actions?: { id?: string }[] }>("actions.invoke", "list", {}))
      .then((r) => { if (live) setHere(!!r?.actions?.some((a) => a.id === RUN)); }).catch(() => {});
    return () => { live = false; };
  }, []);
  if (!here) return null;
  const press = () => {
    if (onlyMe && !recipesReadPrivate(settingsNow())) { setRefused(true); return; }
    setRefused(false);
    mini.ui.openView({ app: RECIPES_APP, view: "main", params: { forThing: forEvent(id, title) } });
  };
  const all = (
    <>
      <Button type="button" size="sm" kind="ghost" icon="play" onClick={press}>Run a recipe on this…</Button>
      {refused && <p class="mn-said" role="status">{WHY_NOT}</p>}
    </>
  );
  return alone ? <div class="meeting-notes"><div class="mn-row">{all}</div></div> : all;
}
