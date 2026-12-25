// Labs, "Recipes for the app you're in" (Recipes' `labsRecipesHere`): with the launcher opened over an app, one row steps into
// the recipes that use it. Recipes works out which they are and draws them (apps/recipes/src/launcherScreen.ts), and is asked
// only when the row is pressed: until then nothing is read, and Recipes is not told which app is in front. Starting one is
// Recipes' own open or run. With the switch off there is no row.
import { headOf } from "../../state/headOf";
import { RECIPES_HERE_ID } from "./recipesHereId";
import { effect, signal } from "@preact/signals";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { ActionInfo, MiniEvent } from "@mini/types";
import { api } from "../../api/client";
import { RECIPES_APP, labOn } from "../../state/labs";
import type { PaletteItem } from "../../state/rank";
import { appById, eventTaps } from "../../state/store";
import { ASKED_GROUP_KEY, type LaunchData } from "../picker/rows";
import { OWN_GROUP_KEY, type PaletteGroup } from "./bar";
import { PINNED_GROUP_KEY } from "./pins";

const KEY = "labsRecipesHere";
const SCREEN = "recipes.launcher.recipes.v1";
const NAME_MAX = 30;
export { RECIPES_HERE_ID };
export const RECIPES_HERE_GROUP_KEY = "launcher:recipeshere";

/** The switch in Recipes' settings. Off until read. */
const switchedOn = signal(false);
let stop: (() => void) | null = null;
/** Asks again when the last read failed; null while there is nothing to ask again. */
let retry: (() => void) | null = null;

/** Follow the switch: read once Recipes is here, then on its `app.settings`. Called each time the launcher opens: a read that failed is tried once more then. */
function follow(): void {
  if (stop) { retry?.(); return; }
  let turn = 0;
  const pull = () => {
    const mine = ++turn;
    retry = null;
    // The host is away: it stays as it was.
    api.settings(RECIPES_APP).then((s) => { if (mine === turn) switchedOn.value = labOn(s?.[KEY]); }, () => { if (mine === turn) retry = pull; });
  };
  const tap = (ev: MiniEvent) => {
    if (ev.appId !== RECIPES_APP || ev.type !== "app.settings") return;
    if (ev.settings && typeof ev.settings === "object") { turn++; retry = null; switchedOn.value = labOn((ev.settings as Record<string, unknown>)[KEY]); }
    else pull();
  };
  eventTaps.add(tap);
  let here = false;
  const end = effect(() => {
    const now = appById.value.get(RECIPES_APP)?.enabled === true;
    if (now === here) return;
    here = now;
    if (now) pull();
    else { turn++; retry = null; switchedOn.value = false; }
  });
  stop = () => { end(); eventTaps.delete(tap); turn++; retry = null; };
}

/** Test hook: stop following and turn the switch off. */
export function resetRecipesHereForTest(): void {
  stop?.();
  stop = null;
  switchedOn.value = false;
}

/** The row for the app in front, or null: Recipes itself, or an app with nothing a recipe could use. */
export function recipesHereRow(front: { appId: string; name: string } | null, actions: readonly Pick<ActionInfo, "appId" | "id">[]): PaletteItem | null {
  if (!front || front.appId === RECIPES_APP || !actions.some((a) => a.appId === front.appId) || !actions.some((a) => a.id === SCREEN)) return null;
  const name = front.name.length > NAME_MAX ? `${headOf(front.name, NAME_MAX - 1)}…` : front.name;
  const title = `Recipes for ${name}`;
  return {
    id: RECIPES_HERE_ID, kind: "launch", title, sub: `Recipes · Yours and ready-made ones that use ${name}`, keywords: ["automation", "workflow"], icon: "wand",
    data: { from: "app", appId: RECIPES_APP, appName: "Recipes", command: { id: "here", title, mode: "screen", action: SCREEN, input: { app: front.appId } } } satisfies LaunchData,
  };
}

/** The words the row is found by, and how much of one has to be typed. */
const FOUND_BY = [["recipes", 3], ["automations", 5], ["workflows", 5]] as const;
/** Do the typed words name recipes? By the app's own name alone ("b" over Browser) the row would come before the app, and Return would open it instead. */
export const namesRecipes = (query: string): boolean =>
  query.toLowerCase().split(/\s+/).some((t) => FOUND_BY.some(([word, least]) => t.length >= least && word.startsWith(t)));

/** Where the person put it, or a key of theirs opened the launcher at it. */
const KEEPS: ReadonlySet<string> = new Set([PINNED_GROUP_KEY, ASKED_GROUP_KEY]);
/**
 * With nothing typed, `row` is in sight without taking the place of what Return does: second among the app's own commands where
 * those are listed, else after the first group. Pinned by the person, it stays with the pins.
 */
export function placeRecipesHere(groups: readonly PaletteGroup[], row: PaletteItem | undefined, appName: string): PaletteGroup[] {
  if (!row || groups.some((g) => g.key && KEEPS.has(g.key) && g.items.some((i) => i.id === row.id))) return [...groups];
  const rest = groups.map((g) => ({ ...g, items: g.items.filter((i) => i.id !== row.id) })).filter((g) => g.items.length);
  if (rest.some((g) => g.key === OWN_GROUP_KEY)) return rest.map((g) => (g.key === OWN_GROUP_KEY ? { ...g, items: [...g.items.slice(0, 1), row, ...g.items.slice(1)] } : g));
  return [...rest.slice(0, 1), { kind: row.kind, key: RECIPES_HERE_GROUP_KEY, title: `In ${appName}`, items: [row] }, ...rest.slice(1)];
}

/** The row while the switch is on. `on` is off in the floating launcher, which has no app behind it. `before`: a row is about to come in, so the selected one can be followed. */
export function useRecipesHere({ on, appId, name, actions, before }: { on: boolean; appId: string | undefined; name: string; actions: readonly ActionInfo[]; before: () => void }): PaletteItem | null {
  const [lab, setLab] = useState(() => switchedOn.peek());
  useEffect(() => {
    if (!on) return;
    follow();
    return switchedOn.subscribe((v) => setLab((was) => { if (was !== v) before(); return v; }));
  }, [on]);
  return useMemo(() => (on && lab && appId ? recipesHereRow({ appId, name }, actions) : null), [on, lab, appId, name, actions]);
}
