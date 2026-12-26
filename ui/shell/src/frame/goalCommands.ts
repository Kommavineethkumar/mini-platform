// "Start by goal" in the command bar: "plan week" finds "Plan my week", "read pdf" finds "Read a PDF and keep notes". At most
// two rows, only for words that plainly mean a goal (@mini/types `searchGoals`), and never above something named by the same
// words: an app, a command or a page the person typed the name of, or an everyday word for ("calendar" for Schedule), keeps
// its place, and the goals follow it.
import * as MINI from "@mini/types/appIds";
import { agentIdea, goalMissing, ideaNeeds, searchGoals, startGoal } from "@mini/types";
import { bundledApps, loadBundledApps } from "../state/bundledApps";
import { launchable, openView, refreshApps, toast } from "../state/store";
import { DASHBOARD_APP_ID } from "../state/startPage";
import { OTHER_WORDS } from "../state/otherWords";
import type { PaletteItem } from "../state/rank";
import type { PaletteGroup } from "./palette/bar";
import { focusFrontView } from "./focusReturn";
import { addApp, goalAdds, goalMakesFolder, goalSub, goalsNow, startGoalWithToast } from "../state/startGoals";

export const GOAL_PREFIX = "goal.";
export const GOALS_GROUP_KEY = "goals";

/** The words mean a goal whose app is not installed: find out whether it comes with Mini. Read once per window, and only then. */
export function readForGoals(query: string): void {
  const have = launchable.peek().map((a) => a.id);
  if (searchGoals(query).some((g) => goalMissing(g, have).length > 0)) void loadBundledApps();
}

/** The goals `query` means, as rows (none for an empty bar). */
export function goalPaletteItems(query: string): PaletteItem[] {
  if (!query.trim()) return [];
  return searchGoals(query, goalsNow()).map((g) => {
    const adds = goalAdds(g);
    return { id: `${GOAL_PREFIX}${g.id}`, kind: "view", title: g.title, sub: adds ? `Adds ${adds}${goalMakesFolder(g) ? " and a folder for your files" : ""} first, then opens` : goalSub(g), icon: g.icon, data: { command: `${GOAL_PREFIX}${g.id}` } };
  });
}

/** Run `goal.week`. False for a name that is not a goal. */
export function runGoalCommand(name: string): boolean {
  const g = name.startsWith(GOAL_PREFIX) ? startGoal(name.slice(GOAL_PREFIX.length)) : undefined;
  if (!g) return false;
  void startGoalWithToast(g).then((open) => { if (open) focusFrontView(); });
  return true;
}

/**
 * `openView` of the Library with a `goal`: the Dashboard's first card naming a goal whose app is not installed yet, or one of two apps: asked
 * for one by one those could arrive in either order, and one then took the other's place. Only the Dashboard may ask, and only for a
 * goal of Mini's own list whose apps come with Mini; everything else opens the Library as asked.
 */
export function startGoalFor(from: string, view: string, params: unknown): boolean {
  if (from !== DASHBOARD_APP_ID || view !== "library" || !params || typeof params !== "object") return false;
  const g = startGoal(String((params as { goal?: unknown }).goal));
  if (!g) return false;
  if (!goalMissing(g, launchable.peek().map((a) => a.id)).length) {
    if (g.open.length < 2) return false;
    void startGoalWithToast(g, false).then((open) => { if (open) focusFrontView(); });
    return true;
  }
  void loadBundledApps().then(async () => {
    if (!goalsNow().includes(g)) openView({ appId: "core", viewId: view, params });
    else if (await startGoalWithToast(g, false)) focusFrontView();
  });
  return true;
}

const AGENT_APP_ID = MINI.agent;
/** Opens the Agent at what it can do, or with one idea in its message box. Nothing is sent. */
export const openIdeas = (idea?: string): unknown => openView({ appId: AGENT_APP_ID, params: idea ? { idea } : { ideas: true } });

/**
 * `openView` of the Library with an `idea`: the Agent's list of what it can do (@mini/types agentIdeas.ts), where the person pressed
 * one that said "Adds Trips first". Only the Agent may ask, and only for an app of Mini's own list that comes with Mini; it is added,
 * and the person is back in the Agent with the idea in the message box.
 */
export function startIdeaFor(from: string, view: string, params: unknown): boolean {
  if (from !== AGENT_APP_ID || view !== "library" || !params || typeof params !== "object") return false;
  const idea = agentIdea((params as { idea?: unknown }).idea), here = () => launchable.peek().map((a) => a.id);
  const needs = idea && ideaNeeds(idea, here());
  if (!idea || !needs) return false;
  const library = (action?: string) => { if (action) toast(action, { icon: "warn", action: "Open the Library", onAction: () => openView({ appId: "core", viewId: "library" }) }); else openView({ appId: "core", viewId: "library" }); };
  void loadBundledApps().then(async () => {
    const name = bundledApps.peek().get(needs)?.name;
    if (!name) { library(); return; }
    toast(`Adding ${name}…`, { icon: "download" });
    const problem = await addApp(needs);
    if (problem) { library(problem); return; }
    // As for a goal: the host's own news of an added app may start a newer read of the list.
    for (let tries = 0; tries < 5 && !here().includes(needs); tries++) { if (tries) await new Promise((r) => setTimeout(r, 100 * tries)); await refreshApps().catch(() => {}); }
    openIdeas(idea.id);
    focusFrontView();
  });
  return true;
}

const words = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Every word typed begins a word of the title: the row is named by what was typed. */
const names = (title: string, typed: readonly string[]): boolean => { const t = words(title); return typed.every((w) => t.some((x) => x.startsWith(w))); };

/** The groups with the goals placed: first after a calculation or a quicklink, or below a first row that was typed by name. */
export function withGoals(groups: PaletteGroup[], goals: readonly PaletteItem[], query: string): PaletteGroup[] {
  if (!goals.length) return groups;
  const mine: PaletteGroup = { kind: "view", key: GOALS_GROUP_KEY, title: "Get something done", items: [...goals] };
  const at = groups.findIndex((g) => g.kind !== "calc" && g.kind !== "quicklink");
  if (at < 0) return [...groups, mine];
  const typed = words(query), said = query.trim().toLowerCase();
  // A whole sentence that found an installed app by what it is for: the goal opens that same app, so the app keeps its place.
  const itsApp = (i: PaletteItem | undefined) => typed.length > 3 && i?.kind === "app" && goals.every((x) => startGoal(x.id.slice(GOAL_PREFIX.length))?.open.every((o) => i.id === o.app || i.id === `app:${o.app}`));
  const own = (i: PaletteItem | undefined) => itsApp(i) || !!i && i.kind !== "agent" && i.kind !== "verb" && i.kind !== "web" && (names(i.title, typed) || !!OTHER_WORDS[i.id]?.includes(said));
  let to = at;
  // Two groups at most, so a common word ("focus") does not bury them.
  while (to < Math.min(groups.length, at + 2) && own(groups[to]?.items[0])) to++;
  return [...groups.slice(0, to), mine, ...groups.slice(to)];
}
