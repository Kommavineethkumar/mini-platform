// A practice copy of a page (Labs, the Browser's own switch `labsPractice`, off by default): the live half. The rules are in
// core/practice.ts. The copy is read once, from the engine's page snapshot, and lives in memory until its dialog closes; building
// and trying an action on it calls nothing. Only Save leaves this module, as a recipe the person sees in Recipes.
import { computed, signal } from "@preact/signals";
import { isWebUrl } from "./core/url";
import { practicePage, recipeOf, type PracticePage, type Step } from "./core/practice";
import type { Snapshot } from "./core/automation";
import { mini } from "./mini";
import { pages } from "./pages";
import { settings, tabs } from "./state";
import { wv } from "./webview";

/** The Browser app's own Labs switch (manifest setting `labsPractice`, off by default). */
export const practiceOn = computed(() => settings.value.labsPractice === true);
/** The copy on screen, or none. */
export const practiceCopy = signal<PracticePage | null>(null);
export const closePractice = (): void => { practiceCopy.value = null; };

export interface PracticeDeps {
  tab(id: string): { url: string; private?: boolean; agent?: unknown } | undefined;
  snapshot(id: string): Promise<Snapshot>;
  save(recipe: Record<string, unknown>): Promise<unknown>;
}
const live: PracticeDeps = {
  tab: (id) => tabs.peek().tabs.find((t) => t.id === id),
  snapshot: (id) => {
    const wvId = pages.peek()[id]?.wvId;
    return wvId ? wv.snapshot(wvId, { maxNodes: 2_000 }) : Promise.reject(new Error("no page"));
  },
  save: (recipe) => mini.call("recipes.save.v1", { recipe }),
};

/**
 * Copy the tab's page. "unavailable": the switch is off, the tab is private, an agent's or not a website, or its engine can't
 * outline a page. "empty": the page has no field or button to use. A page that moved on while it was read is not shown.
 */
export async function openPractice(tabId: string, deps: Partial<PracticeDeps> = {}): Promise<"open" | "unavailable" | "empty"> {
  const d = { ...live, ...deps };
  const usable = () => { const t = practiceOn.peek() ? d.tab(tabId) : undefined; return t && !t.private && !t.agent && isWebUrl(t.url) ? t : undefined; };
  const tab = usable();
  if (!tab) return "unavailable";
  let page: PracticePage;
  try { page = practicePage({ ...(await d.snapshot(tabId)), url: tab.url }); } catch { return "unavailable"; }
  if (usable()?.url !== tab.url) return "unavailable";
  if (!page.parts.some((p) => p.kind !== "heading" && !p.blocked)) return "empty";
  practiceCopy.value = page;
  return "open";
}

/** Save the action as a recipe. Rejects with the reason when Recipes did not take it (or the person said no). */
export async function savePractice(title: string, steps: readonly Step[], deps: Partial<PracticeDeps> = {}): Promise<void> {
  const page = practiceCopy.peek();
  if (!page) return;
  await { ...live, ...deps }.save(recipeOf(page, title, steps));
}
