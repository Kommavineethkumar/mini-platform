// A page the person watches changed, told to Recipes for a routine that waits for it (docs/design/recipes-page-change.md): which
// watch, its name and its address, and who set it up. Never what the page said or what changed on it. A watch on a private page is
// never told, and a look that an agent or a recipe asked for tells nothing (`tellRoutines`), so a recipe can't start itself by it.
import { type RoutineEventPayload, tellRoutines } from "@mini/sdk/routineEvents";

export const PAGE_CHANGED = "browser.page.changed";
const BROWSER_ID = "dev.mini.browser";

/** What the watcher knows of a page whose change counts (its own words matched, or anything on it did). */
export interface ChangedPage {
  /** The watch, not the tab: the same for every change of it. */
  id: string;
  title: string;
  url: string;
  private?: boolean;
  /** Who set the watch up. Whoever it does not say is not taken for the person. */
  setBy?: "you" | "agent" | "recipe" | "team";
}

/** What to send for it, or null when there is nothing to tell. */
export function pageChangedEvent(p: ChangedPage): RoutineEventPayload | null {
  if (p.private || !p.id || !/^https?:\/\//i.test(p.url)) return null;
  return { watchId: p.id, title: p.title.replace(/\s+/g, " ").trim().slice(0, 200), url: p.url, setBy: p.setBy ?? "other" };
}

/** From the watcher in the worker, once for each change it found and after that is saved. Awaited, and never the look's failure. */
export async function tellPageChanged(ctx: Parameters<typeof tellRoutines>[0], p: ChangedPage): Promise<void> {
  const payload = pageChangedEvent(p);
  if (payload) await tellRoutines(ctx, BROWSER_ID, PAGE_CHANGED, payload);
}
