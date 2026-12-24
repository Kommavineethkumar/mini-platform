// "Run a recipe on this page…" in the page menus: opens Recipes with this page as the thing to run on, where the person picks a
// recipe that fits. Only the address and title travel, never the page's text: a recipe reads the page itself when it is run.
// Nothing runs from here. A private tab never gets this far (`sharePageAction` refuses it first).
import { several } from "@mini/sdk/run-on-several";

export const RECIPES_APP = "dev.mini.recipes";
export const THING_TITLE_MAX = 200;

/** What Recipes is told: which page, by address, and what to call it. */
export interface ForPage { kind: "page"; url: string; title: string }
export function forPage(tab: { url: string; title?: string }): ForPage {
  const title = (tab.title ?? "").replace(/\s+/g, " ").trim() || tab.url;
  return { kind: "page", url: tab.url, title: title.slice(0, THING_TITLE_MAX) };
}

/** The view to open. A Recipes from before `forThing` opens on its list of recipes, which is still the right place to pick one. */
export const recipesFor = (tab: { url: string; title?: string }) =>
  ({ app: RECIPES_APP, view: "main", slot: "pane", params: { forThing: forPage(tab) } }) as const;

/**
 * The same for several picked bookmarks, or null when none of them may go: one made in a private tab is never handed to another
 * app, and one that is no web page (a file, one of Mini's own) has nothing a recipe can open.
 */
export function forBookmarks(picked: readonly { url: string; title: string; private?: true }[]) {
  const open = picked.filter((x) => !x.private), pages = open.filter((x) => /^https?:\/\//i.test(x.url));
  const some = several(pages.map(forPage), { private: picked.length - open.length, unsaved: open.length - pages.length });
  return some && { label: some.label, view: { app: RECIPES_APP, view: "main", slot: "pane", params: { forThings: some.data } } as const };
}
