// The apps a team works in here that are not on this computer (teamApps.ts has the rules). It goes by the shelf, the changes and the
// first steps that Home reads anyway. Nothing is told to the team, and nothing is added before a press.
import { computed, signal } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import { announce } from "./announce";
import { bundledApps, loadBundledApps } from "./bundledApps";
import { stepsHere } from "./firstStepsStore";
import { activeTeamScope } from "./itemDiscussions";
import { addApp } from "./startGoals";
import { appById, apps, openView, refreshApps, toast } from "./store";
import { activityOf, loadActivity } from "./teamActivity";
import { appsWords, missingApps, usedApps, type TeamApp, type Used } from "./teamApps";
import { loadShelf, openShelf, shelfOf } from "./teamShelf";

const placeOf = (s: CollabScope | null): string | null => (s?.self && s.account ? JSON.stringify([s.account, s.self.id, s.key]) : null);

const used = computed<ReadonlyMap<string, readonly Used[]>>(() => {
  const s = activeTeamScope.value, me = s?.self?.id;
  if (!s || !me) return new Map();
  const steps = (stepsHere.value?.list?.steps ?? []).flatMap((x) => (x.item ? [{ app: x.item.app, key: x.item.key, title: x.item.title }] : []));
  const changed = [...(activityOf(s)?.slots.values() ?? [])].flatMap((x) => (x.entry ? [x.entry] : []));
  return usedApps({ kept: [...(shelfOf(s)?.entries.values() ?? []), ...steps], changed, me, now: Date.now() });
});
/** In the place in front, in the order of how much is in them. */
export const appsMissing = computed<TeamApp[]>(() => missingApps(used.value, new Set(apps.value.map((a) => a.id)), bundledApps.value));

/** What comes with Mini is only asked for when the team uses something that is not here. */
export function lookTeamApps(): void {
  const s = activeTeamScope.peek();
  if (!s?.self) return;
  if (!shelfOf(s)) void loadShelf(s);
  if (!activityOf(s)) void loadActivity(s);
  // Before the list of apps is read, every app would look missing.
  if (apps.peek().length && [...used.peek().keys()].some((id) => !appById.peek().has(id))) void loadBundledApps();
}
/** Changes when there may be something to look for. */
export const usedKey = computed(() => `${activeTeamScope.value?.key ?? ""} ${apps.value.length} ${[...used.value.keys()].sort().join(" ")}`);

// ------------------------------------------------------------------ not now, on this computer

const KEY = "mini.teamapps.v1", KEPT = 200;
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
const readNo = (): string[] | null => { try { const v: unknown = JSON.parse(ls?.getItem(KEY) ?? "null"); return Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : null; } catch { return null; } };
const no = signal<string[]>(readNo() ?? []);
/** What Home offers: not those the person said no to in this place. The command bar still has them. */
export const appsOffered = computed<TeamApp[]>(() => { const place = placeOf(activeTeamScope.value); return appsMissing.value.filter((a) => !no.value.includes(`${place} ${a.id}`)); });
export function notThese(): void {
  const place = placeOf(activeTeamScope.peek());
  if (!place) return;
  no.value = [...new Set([...(readNo() ?? no.peek()), ...appsOffered.peek().map((a) => `${place} ${a.id}`)])].slice(-KEPT);
  try { ls?.setItem(KEY, JSON.stringify(no.value)); } catch { /* kept for this window */ }
}

// ------------------------------------------------------------------ adding them

export const addingApps = signal(false);
/** Add them all. What could not be added is said, and the rest is in all the same. */
export async function addTeamApps(which: readonly TeamApp[] = appsMissing.peek()): Promise<void> {
  if (addingApps.peek() || !which.length) return;
  const scope = activeTeamScope.peek();
  addingApps.value = true;
  announce(`Adding ${appsWords(which)}.`);
  try {
    const why = await Promise.all(which.map((a) => addApp(a.id)));
    await refreshApps().catch(() => {});
    const inNow = which.filter((_, i) => !why[i]), problem = why.find((w) => w);
    const kept = scope && inNow.some((a) => [...(shelfOf(scope)?.entries.values() ?? [])].some((e) => e.app === a.id));
    if (inNow.length) toast(`Added ${appsWords(inNow)}`, { icon: "check", ...(kept ? { action: "See what the team keeps", onAction: () => openShelf(scope) } : {}) });
    if (problem) toast(problem, { icon: "warn", action: "Open the Library", onAction: () => openView({ appId: "core", viewId: "library" }) });
  } finally { addingApps.value = false; }
}

/** For tests: forget what this window holds. */
export function resetTeamAppsForTests(): void { no.value = readNo() ?? []; addingApps.value = false; }
