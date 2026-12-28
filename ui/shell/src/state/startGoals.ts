// "Start by goal", the live half (the list and its rules: @mini/types startGoals.ts). Opens a goal's one or two apps ready to
// work, and first adds the ones that are not installed, from the apps that come with Mini. First run, the command bar and the
// choice after "Skip for now" all start a goal here.
import { signal } from "@preact/signals";
import { goalApps, goalMissing, goalsFor, goalsHere, startGoal, type StartGoal } from "@mini/types";
import { api } from "../api/client";
import { announce } from "./announce";
import { bundledApps, loadBundledApps } from "./bundledApps";
import { columns } from "./layout";
import { activeWorkspaceId, apps, focusView, focusedId, launchable, layout, openView, refreshApps, toast } from "./store";
import { mayWriteInFront } from "./teamWrites";
import { canMakeFolder, folderWords, makeFolder } from "./workspaceFolder";

/** The goals started on this device, by workspace, oldest first: the Dashboard's first card moves on from them. */
const STARTED_KEY = "mini.goals.started.v1";
const STARTED_MAX = 20;
export const startedGoals = signal<Record<string, string[]>>(readStarted());
function readStarted(): Record<string, string[]> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(STARTED_KEY) ?? "{}");
    if (!v || typeof v !== "object") return {};
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, string[]] => Array.isArray(e[1])).map(([ws, ids]) => [ws, ids.filter((id) => !!startGoal(id)).slice(-STARTED_MAX)]));
  } catch { return {}; }
}
function noteStarted(id: string): void {
  const ws = activeWorkspaceId.peek(), was = startedGoals.peek()[ws] ?? [];
  if (!ws || was.includes(id)) return;
  startedGoals.value = { ...startedGoals.peek(), [ws]: [...was, id] };
  try { localStorage.setItem(STARTED_KEY, JSON.stringify(startedGoals.peek())); } catch { /* kept for this session */ }
}

const openable = (): string[] => launchable.peek().map((a) => a.id);

/** The goals that can start now: each app can be opened, or comes with Mini and is not here yet. An app the person turned off stays off, and with view only nothing is begun for the team. */
export function goalsNow(): StartGoal[] {
  const here = new Set(apps.value.map((a) => a.id));
  return goalsHere(launchable.value.map((a) => a.id), [...bundledApps.value.keys()].filter((id) => !here.has(id)), goalsFor(mayWriteInFront()));
}

/** The names of the apps a goal still has to add: "Schedule", "Reader and Notes". Empty when it can open now. */
export function goalAdds(g: StartGoal): string {
  return goalMissing(g, launchable.value.map((a) => a.id)).map((id) => bundledApps.value.get(id)?.name ?? id).join(" and ");
}

/** Starting it makes the workspace's folder, so its row has to say so. */
export const goalMakesFolder = (g: StartGoal): boolean => !!g.folder && canMakeFolder();

/** What starting it does, under its title. A workspace with no folder gets one first, for a goal that works on files. */
export const goalSub = (g: StartGoal): string => (goalMakesFolder(g) ? `Makes a folder for your files first. ${g.sub}` : g.sub);

/** Make the folder a goal needs, as its row said, and say where it is. Left undone, its apps ask for one themselves. */
async function goalFolder(g: StartGoal): Promise<void> {
  const id = activeWorkspaceId.peek();
  if (!g.folder || !canMakeFolder(id)) return;
  let at: string | undefined;
  try { at = await makeFolder(id); } catch { return; }
  toast(`Your files go in ${at ? folderWords(at) : "a folder Mini made"}`, { icon: "folder" });
}

/** Open a goal's apps: the first in front with the focus, the second beside it. False when one of them cannot be opened. */
export function openGoal(g: StartGoal): boolean {
  if (goalMissing(g, openable()).length) return false;
  const [a, b] = g.open;
  const first = openView({ appId: a.app, viewId: a.view, params: a.params });
  if (first) noteStarted(g.id);
  if (!first || !b) return !!first;
  // With three panes there is no room for one more, and "beside" would take the place of the pane just opened: it takes a neighbour's.
  const cols = columns(layout.peek());
  const at = cols.findIndex((c) => c.id === first);
  const full = cols.length >= 3 && !cols.some((c) => c.appId === b.app && c.viewId === b.view);
  const neighbour = full ? (cols[at + 1] ?? cols[at - 1]) : undefined;
  if (neighbour) focusedId.value = neighbour.id;
  openView({ appId: b.app, viewId: b.view, params: b.params, ...(neighbour ? {} : { placement: "beside" as const }) });
  focusView(first);
  return true;
}

const adding = new Map<string, Promise<string | null>>();

/** Add one app that comes with Mini. Null when it is in, else why not, in plain words. Two asks at once are one install. */
export function addApp(id: string): Promise<string | null> {
  const running = adding.get(id);
  if (running) return running;
  const run = (async () => {
    const e = bundledApps.peek().get(id);
    if (!e) return "One of the apps does not come with this Mini.";
    try {
      const r = await api.install({ kind: "catalog", from: "local", packageId: e.packageId, version: e.version }, { kind: "user", trustFirstParty: true });
      return r.status === "installed" ? null : `${e.name} needs your review first. Add it from the Library.`;
    } catch (err) {
      // Already here (another window, or setup, was quicker): what counts is that it can be opened.
      await refreshApps().catch(() => {});
      if (openable().includes(id)) return null;
      return `${e.name} could not be added. ${err instanceof Error && err.message ? err.message : "Try again."}`;
    }
  })().finally(() => adding.delete(id));
  adding.set(id, run);
  return run;
}

/** Add one app and wait until it can be opened. Null when it can (also when it was here all along), else why not, in plain words. */
export async function addAppReady(id: string): Promise<string | null> {
  if (openable().includes(id)) return null;
  await loadBundledApps();
  const problem = await addApp(id);
  if (problem) return problem;
  for (let tries = 0; tries < 5; tries++) {
    if (tries) await new Promise((r) => setTimeout(r, 100 * tries));
    await refreshApps().catch(() => {});
    if (openable().includes(id)) return null;
  }
  return `Mini could not open ${bundledApps.peek().get(id)?.name ?? "the app"}. Try again.`;
}

/**
 * Add what a goal needs and open it. Null when it is open, else one plain sentence about what stopped it. `folder` is false where
 * the row pressed did not say that a folder gets made: its apps then ask for one themselves.
 */
export async function startGoalNow(g: StartGoal, folder = true): Promise<string | null> {
  if (folder && !goalMissing(g, openable()).length) await goalFolder(g);
  if (openGoal(g)) return null;
  await loadBundledApps();
  const missing = goalMissing(g, openable());
  announce(`Adding ${goalAdds(g)}.`);
  const problem = (await Promise.all(missing.map(addApp))).find((p) => p);
  if (problem) return problem;
  // The host's own news of an added app starts a newer read of the list, and ours gives way to it: ask again until the app is in.
  for (let tries = 0; tries < 5; tries++) {
    if (tries) await new Promise((r) => setTimeout(r, 100 * tries));
    await refreshApps().catch(() => {});
    if (folder && !goalMissing(g, openable()).length) await goalFolder(g);
    if (openGoal(g)) return null;
  }
  return `Mini could not open ${goalApps(g).length > 1 ? "its apps" : "its app"}. Try again.`;
}

/** Start a goal from a place that is gone by the time it opens (the command bar): what happens is said in toasts. True once it is open. */
export async function startGoalWithToast(g: StartGoal, folder = true): Promise<boolean> {
  const adds = goalAdds(g);
  if (adds) toast(`Adding ${adds}…`, { icon: "download" });
  const problem = await startGoalNow(g, folder);
  if (problem) toast(problem, { icon: "warn", action: "Open the Library", onAction: () => openView({ appId: "core", viewId: "library" }) });
  return !problem;
}
